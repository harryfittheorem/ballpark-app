"""Offline structural tests only: no database, provider, browser or credentials."""
import importlib.util
import hashlib
import json
from pathlib import Path
import re
import unittest

HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("release_builder", HERE / "build_package.py")
builder = importlib.util.module_from_spec(spec)
spec.loader.exec_module(builder)


class PackageTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.outputs = builder.compile_package()
        cls.sql = cls.outputs["candidate.sql"]
        cls.inventory = json.loads(cls.outputs["inventory.json"])

    def test_frozen_artifacts_match_current_sources(self):
        for name, expected in self.outputs.items():
            self.assertEqual((HERE / name).read_text(), expected, name)

    def test_single_transaction_and_cache_notification(self):
        self.assertEqual(len(re.findall(r"^BEGIN;$", self.sql, re.M)), 1)
        self.assertEqual(len(re.findall(r"^COMMIT;$", self.sql, re.M)), 1)
        self.assertTrue(self.sql.rstrip().endswith("COMMIT;"))
        self.assertLess(self.sql.index("NOTIFY pgrst"), self.sql.rindex("COMMIT;"))
        self.assertIn(r"\set ON_ERROR_STOP on", self.sql)
        self.assertIn("SET LOCAL lock_timeout = '5s'", self.sql)

    def test_approval_fingerprint_and_scope_guards_precede_schema(self):
        first_ddl = self.sql.index("CREATE TABLE IF NOT EXISTS crm_contact_workspace_events")
        for text in ("activation_approval", "mapping_approval", "baseline_fingerprint",
                     "cohort_fingerprint", "FULL JOIN approved_crm_locations",
                     "Prior Contacts wrapper", "Non-owner default table/sequence"):
            self.assertLess(self.sql.index(text), first_ddl, text)
        self.assertIn("LOCK TABLE crm_locations,crm_threads", self.sql)

    def test_order_and_no_fixture_loader_or_fixture_identities(self):
        positions = [self.sql.index("CREATE TABLE IF NOT EXISTS " + table) for table in
                     ("crm_contact_workspace_events", "crm_custom_catalog", "crm_sales_pipelines")]
        self.assertEqual(positions, sorted(positions))
        self.assertLess(positions[-1], self.sql.index("DO $mapping$"))
        self.assertNotIn("crm_sales_map_local", self.sql)
        self.assertNotRegex(self.sql, r"\b[129]0000000-0000-0000-0000-0000000000\d\d\b")
        self.assertNotRegex(self.sql, r"(?i)INSERT INTO (?:auth\.users|staff_locations|crm_operators)")
        self.assertNotIn("supabase db push", self.sql)

    def test_stable_sales_leaf_cannot_recapture_public_wrapper(self):
        stable = self.sql.split(
            "CREATE OR REPLACE FUNCTION crm_contacts_snapshot_before_sales(p_location uuid)", 1
        )[1].split("END $$;", 1)[0]
        self.assertIn("crm_contacts_snapshot_before_workspace(p_location)", stable)
        self.assertNotIn("crm_contacts_snapshot_before_custom(", stable)
        self.assertNotRegex(stable, r"\bcrm_contacts_snapshot\(")
        for alias in self.inventory["forbidden_prior_wrapper_names"]:
            self.assertIn("'" + alias + "'", self.sql)

    def test_acl_and_identity_invariants_are_explicit(self):
        self.assertEqual(len(self.inventory["authenticated_execute_allowlist"]), 11)
        self.assertIn("aclexplode(COALESCE(p.proacl", self.sql)
        self.assertIn("p.proowner", self.sql)
        self.assertIn("crm_custom_history_sequence_seq", self.sql)
        mapping = (HERE / "mapping-body.sql").read_text()
        self.assertIn("ON CONFLICT(id) DO NOTHING", mapping)
        self.assertIn("o.thread_id=t.id AND o.legacy", mapping)
        self.assertNotRegex(mapping, r"(?im)^\s*(UPDATE|DELETE|TRUNCATE|DROP)\b")
        self.assertIn("Unknown/null canonical stage", mapping)

    def test_inspection_files_contain_no_mutating_statements(self):
        for name in ("inspect.sql", "fingerprint.sql", "source-fingerprint.sql", "verify.sql"):
            text = re.sub(r"--[^\n]*", "", (HERE / name).read_text())
            self.assertNotRegex(text, r"(?i)\b(INSERT|UPDATE|DELETE|ALTER|DROP|CREATE|TRUNCATE|GRANT|REVOKE|DO|CALL|NOTIFY|SET)\b", name)
            for statement in text.split(";"):
                if statement.strip():
                    self.assertTrue(statement.lstrip().startswith("SELECT"), name)

    def test_source_graph_records_non_crm_auth_dependency(self):
        self.assertIn("custom_access_token_hook", self.inventory["conservative_transitive_crm_call_names"])
        self.assertIn("public.custom_access_token_hook(jsonb)",
                      self.inventory["required_existing_function_signatures"])
        self.assertIn("super_admins", self.inventory["required_existing_tables"])

    def test_outbox_digest_normalizes_only_the_new_nullable_column(self):
        source = (HERE / "source-fingerprint.sql").read_text()
        self.assertIn(
            "md5((jsonb_build_object('destination_snapshot',NULL)||to_jsonb(o))::text)",
            source,
        )
        # Offline model of jsonb_build_object(...) || to_jsonb(row): right-hand
        # keys win, so real historical endpoints remain part of the checksum.
        def digest(row):
            normalized = {"destination_snapshot": None, **row}
            return hashlib.md5(json.dumps(normalized, sort_keys=True).encode()).hexdigest()
        before = {"id": "outbox-a", "body": "Review only", "status": "held",
                  "thread_id": "thread-a", "location_id": "location-a"}
        after = {**before, "destination_snapshot": None}
        self.assertEqual(digest(before), digest(after))
        for field, value in (
                ("destination_snapshot", "+15005550123"), ("body", "Changed wording"),
                ("status", "queued"), ("thread_id", "thread-b"),
                ("location_id", "location-b")):
            self.assertNotEqual(digest(before), digest({**after, field: value}), field)
        real_snapshot = {**after, "destination_snapshot": "+15005550123"}
        self.assertNotEqual(digest(real_snapshot), digest(after))
        self.assertNotEqual(digest(real_snapshot),
                            digest({**real_snapshot, "destination_snapshot": "+15005550124"}))

    def test_package_cannot_execute_sql_or_access_credentials(self):
        source = (HERE / "build_package.py").read_text()
        for forbidden in ("import subprocess", "import psycopg", "import os", "os.environ",
                          "import socket", "import requests"):
            self.assertNotIn(forbidden, source)
        self.assertNotRegex(source, r"(?m)^\s*(?:subprocess|os\.system|psycopg|requests)\.")


if __name__ == "__main__":
    unittest.main()
