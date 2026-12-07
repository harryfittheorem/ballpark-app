#!/usr/bin/env python3
"""Compile review artifacts offline. No SQL execution or credential access."""
import argparse
import hashlib
import json
from pathlib import Path
import re

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
SOURCES = [
    "scripts/fixtures/crm-contact-workspace.sql",
    "scripts/fixtures/crm-custom-data.sql",
    "scripts/fixtures/crm-sales.sql",
]
REQUIRED_TABLES = [
    "crm_locations", "locations", "tenants", "coaches", "super_admins",
    "families", "kids", "memberships", "bookings",
    "staff_locations", "crm_operators", "crm_threads", "crm_outbox", "crm_actions",
    "crm_activity", "crm_suite_records", "crm_contact_lists", "crm_contact_profiles",
    "crm_google_send_attempts", "crm_messaging_attempts", "crm_evaluation_services",
]
REQUIRED_FUNCTIONS = [
    "auth.uid()", "auth.jwt()", "public.custom_access_token_hook(jsonb)",
    "public.crm_can_access(uuid,uuid)",
    "public.crm_suite_manager(uuid)", "public.crm_pilot_operator_allowed(uuid,uuid,uuid)",
    "public.crm_contacts_snapshot(uuid)", "public.crm_contacts_execute(uuid,jsonb)",
    "public.crm_contacts_validate_filters(jsonb)", "public.crm_contacts_timestamp(text)",
    "public.crm_contacts_tag_target(uuid,jsonb,text,uuid)",
    "public.crm_google_reply_reason(uuid,uuid,text,jsonb)",
    "public.crm_execute_core(uuid,jsonb)", "public.crm_event(text,text,text,text,boolean)",
    "public.crm_suite_record(uuid,text,text,jsonb)",
    "public.crm_suite_emit(uuid,text,uuid,text)",
]


def quoted(values):
    return ",".join("'" + v.replace("'", "''") + "'" for v in values)


def compile_package():
    bodies, sources, declarations = [], [], []
    for name in SOURCES:
        raw = (ROOT / name).read_text()
        sources.append({"path": name, "sha256": hashlib.sha256(raw.encode()).hexdigest()})
        declarations.extend(re.findall(
            r"CREATE OR REPLACE FUNCTION\s+([^(]+\([^)]*\))", raw, re.I))
        body = re.sub(r"^-- Private rehearsal only[^\n]*\n", "", raw)
        assert body.startswith("BEGIN;\n") and body.endswith("COMMIT;\n"), name
        body = body[len("BEGIN;\n"):-len("COMMIT;\n")]
        if name.endswith("crm-sales.sql"):
            start = body.index("-- Explicit local-only mapping:")
            end = body.index("CREATE OR REPLACE FUNCTION crm_sales_thread_sync()", start)
            body = body[:start] + body[end:]
            body = body.replace("crm_sales_map_local(uuid),", "")
        bodies.append("-- Frozen implementation: " + name + "\n" + body)
    combined = "\n".join(bodies)
    new_tables = re.findall(r"CREATE TABLE IF NOT EXISTS\s+(\w+)", combined, re.I)
    # All before_* names must be absent: never capture a mutable prior wrapper.
    aliases = sorted(set(re.findall(r"\b(crm_\w+_before_\w+)\b", combined)))
    prereqs = f"""
DO $preflight$
DECLARE obj text;
BEGIN
 FOREACH obj IN ARRAY ARRAY[{quoted(['public.' + t for t in REQUIRED_TABLES] + ['auth.users'])}] LOOP
  IF to_regclass(obj) IS NULL THEN RAISE EXCEPTION 'Missing prerequisite table: %',obj; END IF;
 END LOOP;
 FOREACH obj IN ARRAY ARRAY[{quoted(REQUIRED_FUNCTIONS)}] LOOP
  IF to_regprocedure(obj) IS NULL THEN RAISE EXCEPTION 'Missing prerequisite function: %',obj; END IF;
 END LOOP;
 FOREACH obj IN ARRAY ARRAY[{quoted(new_tables)}] LOOP
  IF to_regclass('public.'||obj) IS NOT NULL THEN RAISE EXCEPTION 'Prior/partial release table: %; review recovery, do not overwrite',obj; END IF;
 END LOOP;
 IF EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
   WHERE n.nspname='public' AND (p.proname=ANY(ARRAY[{quoted(aliases)}])
    OR p.proname ~ '^crm_(workspace|custom|sales)_')) THEN
  RAISE EXCEPTION 'Prior Contacts wrapper installation; separate compatibility review required';
 END IF;
 IF EXISTS(SELECT 1 FROM pg_default_acl d CROSS JOIN LATERAL aclexplode(d.defaclacl) a
   WHERE d.defaclrole=(SELECT oid FROM pg_roles WHERE rolname=current_user)
    AND d.defaclnamespace IN (0,'public'::regnamespace)
    AND d.defaclobjtype IN ('r','S') AND a.grantee<>d.defaclrole) THEN
  RAISE EXCEPTION 'Non-owner default table/sequence grants; review owner privileges before release';
 END IF;
 IF EXISTS(SELECT 1 FROM crm_locations l FULL JOIN approved_crm_locations a USING(location_id)
   WHERE l.location_id IS NULL OR a.location_id IS NULL OR l.tenant_id IS DISTINCT FROM a.tenant_id) THEN
  RAISE EXCEPTION 'Approval must enumerate ALL affected CRM locations and exact tenants';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM approved_crm_locations) THEN RAISE EXCEPTION 'Empty location approval'; END IF;
 IF EXISTS(SELECT 1 FROM crm_threads t JOIN crm_locations l USING(location_id) WHERE t.tenant_id<>l.tenant_id) THEN
  RAISE EXCEPTION 'Thread tenant/location mismatch';
 END IF;
END $preflight$;
"""
    candidate = r"""\set ON_ERROR_STOP on
-- REVIEW CANDIDATE ONLY. See approval-checklist.md. Never use db push.
-- All variables are mandatory. Missing variables cause a syntax error/rollback.
BEGIN;
SET LOCAL search_path = public, pg_temp;
SET LOCAL request.jwt.claims = '{}';
SET LOCAL request.jwt.claim.sub = '';
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '120s';
SELECT pg_advisory_xact_lock(hashtextextended('crm-coordinated-release',0));
SELECT (:'activation_approval' = 'APPROVED_CRM_DATABASE_ONLY'
 AND :'mapping_approval' = 'APPROVED_EXACT_EVALUATION_MAPPING'
 AND :'project_ref' = 'exjcwvvglthnxerzpukw') AS approved \gset
\if :approved
\else
 \echo 'Missing exact database/mapping approval or wrong project reference'
 ROLLBACK;
 \quit 3
\endif
-- This variable confirms an independently verified connection; it does not
-- discover a Supabase project from a PostgreSQL server address.
\ir fingerprint.sql
\gset
SELECT :'baseline_fingerprint' = :'schema_fingerprint' AS baseline_matches \gset
\if :baseline_matches
\else
 \echo 'Schema changed since reviewed baseline'
 ROLLBACK;
 \quit 3
\endif
CREATE TEMP TABLE approved_crm_locations(
 location_id uuid PRIMARY KEY, tenant_id uuid NOT NULL
) ON COMMIT DROP;
INSERT INTO approved_crm_locations
 SELECT location_id,tenant_id FROM jsonb_to_recordset(:'approved_locations'::jsonb)
 AS x(location_id uuid,tenant_id uuid);
-- Block concurrent source writers for the entire cutover, not just mapping.
-- Operator must also quiesce CRM HTTP writes/workers before starting.
LOCK TABLE crm_locations,crm_threads,crm_suite_records,crm_contact_profiles,
 crm_contact_lists,crm_outbox,crm_google_send_attempts,crm_messaging_attempts
 ,families,kids,staff_locations,crm_operators,tenants,coaches,super_admins,auth.users
 IN SHARE ROW EXCLUSIVE MODE;
\ir source-fingerprint.sql
\gset
SELECT :'cohort_fingerprint' = :'source_fingerprint' AS cohort_matches \gset
\if :cohort_matches
\else
 \echo 'Source cohort changed; re-export, reconcile and reapprove'
 ROLLBACK;
 \quit 3
\endif
"""
    candidate += prereqs + "\n" + combined
    candidate += "\n-- Separately approved, exact-location mapping in the SAME transaction.\n"
    candidate += (HERE / "mapping-body.sql").read_text()
    function_names = sorted(set(
        re.findall(r"CREATE OR REPLACE FUNCTION\s+(\w+)\(", combined, re.I)
    ) | set(aliases))
    authenticated = [
        "crm_workspace_contact_id(uuid,uuid)", "crm_workspace_profile(uuid,text)",
        "crm_workspace_execute(uuid,jsonb)", "crm_workspace_activity(uuid,text,jsonb)",
        "crm_contacts_snapshot(uuid)", "crm_contacts_execute(uuid,jsonb)",
        "crm_custom_snapshot(uuid,text,text)", "crm_custom_execute(uuid,jsonb)",
        "crm_sales_event_feed(uuid,timestamptz,uuid)", "crm_sales_execute(uuid,jsonb)",
        "crm_sales_snapshot(uuid)",
    ]
    candidate += f"""
-- Normalize ALL new/replaced function ACLs, including trigger helpers and
-- captured aliases, so custom default function ACLs cannot leak private RPCs.
DO $acl$
DECLARE f record; a record;
BEGIN
 FOR f IN SELECT p.oid,p.proowner FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
  WHERE n.nspname='public' AND p.proname=ANY(ARRAY[{quoted(function_names)}]) LOOP
  FOR a IN SELECT DISTINCT x.grantee,r.rolname FROM pg_proc p
   CROSS JOIN LATERAL aclexplode(COALESCE(p.proacl,acldefault('f',p.proowner))) x
   LEFT JOIN pg_roles r ON r.oid=x.grantee
   WHERE p.oid=f.oid AND x.grantee<>f.proowner LOOP
   EXECUTE format('REVOKE ALL ON FUNCTION %s FROM %s',f.oid::regprocedure,
    CASE WHEN a.grantee=0 THEN 'PUBLIC' ELSE quote_ident(a.rolname) END);
  END LOOP;
 END LOOP;
END $acl$;
GRANT EXECUTE ON FUNCTION {','.join(authenticated)} TO authenticated;
GRANT EXECUTE ON FUNCTION crm_google_reply_reason(uuid,uuid,text,jsonb) TO service_role;
REVOKE ALL ON SEQUENCE crm_custom_history_sequence_seq FROM PUBLIC,anon,authenticated,service_role;
NOTIFY pgrst, 'reload schema';
COMMIT;
"""
    assert "crm_sales_map_local" not in candidate
    assert candidate.count("\nBEGIN;\n") == 1
    refs = sorted(set(re.findall(r"\b(crm_[a-z0-9_]+)\s*\(", combined)))
    migration_evidence = []
    wanted = set(refs + REQUIRED_TABLES + ["custom_access_token_hook"])
    # Conservative transitive source graph: include every historical body and
    # rename of a referenced CRM function, since actual shared versions are
    # unknown. This is NOT a claim that filename order equals applied history.
    edges, function_evidence = {}, {}
    migrations = sorted((ROOT / "supabase/migrations").glob("*.sql"))
    for path in migrations:
        text = path.read_text()
        pattern = (r"CREATE(?: OR REPLACE)? FUNCTION\s+(?:public\.)?(\w+)\s*\("
                   r"(.*?)\)\s*RETURNS\b.*?\bAS\s+(\$[a-zA-Z_]*\$)(.*?)\3\s*;")
        for match in re.finditer(pattern, text, re.I | re.S):
            edges.setdefault(match[1], set()).update(
                re.findall(r"\b(?:public\.)?([a-z_][a-z0-9_]+)\s*\(", match[4]))
            function_evidence.setdefault(match[1], []).append({
                "source": str(path.relative_to(ROOT)),
                "declaration": match[1] + "(" + match[2] + ")",
            })
        for old, new in re.findall(
                r"ALTER FUNCTION\s+(?:public\.)?(\w+)\([^;]*?\)\s+RENAME TO\s+(\w+)", text, re.I):
            edges.setdefault(new, set()).update(edges.get(old, set()))
            function_evidence.setdefault(new, []).extend({
                "source": str(path.relative_to(ROOT)),
                "declaration": v["declaration"].replace(old + "(", new + "(", 1),
                "renamed_from": old, "body_source": v.get("body_source", v["source"]),
            } for v in list(function_evidence.get(old, [])))
    while True:
        expanded = wanted | {dep for name in wanted for dep in edges.get(name, set())
                             if dep in edges or dep.startswith("crm_")}
        if expanded == wanted:
            break
        wanted = expanded
    for path in migrations:
        text = path.read_text()
        matches = sorted(wanted.intersection(re.findall(r"\b[a-z_][a-z0-9_]+\b", text)))
        if matches:
            migration_evidence.append({
                "path": str(path.relative_to(ROOT)), "names": matches,
                "sha256": hashlib.sha256(text.encode()).hexdigest(),
            })
    table_ddl = []
    # Source declarations only: later ALTERs/triggers remain in hashed migration
    # evidence and MUST be compared with the actual reviewed catalog export.
    for path in sorted((ROOT / "supabase/migrations").glob("*.sql")):
        text = path.read_text()
        for match in re.finditer(
                r"CREATE TABLE(?: IF NOT EXISTS)?\s+(?:public\.)?(\w+)\s*\(", text, re.I):
            if match[1] in REQUIRED_TABLES:
                end = text.find(";", match.end())
                table_ddl.append({"table": match[1], "source": str(path.relative_to(ROOT)),
                                  "declaration": text[match.start():end + 1]})
    inv = {
        "evidence_kind": "repository-only; no database inspected",
        "sources": sources, "required_existing_tables": REQUIRED_TABLES + ["auth.users"],
        "required_existing_function_signatures": REQUIRED_FUNCTIONS,
        "created_tables": new_tables, "source_function_declarations": declarations,
        "candidate_function_declarations": re.findall(
            r"CREATE OR REPLACE FUNCTION\s+([^(]+\([^)]*\))", combined, re.I),
        "crm_call_names_including_dynamic_and_internal": refs,
        "conservative_transitive_crm_call_names": sorted(wanted - set(REQUIRED_TABLES)),
        "historical_source_call_graph_not_verified_runtime": {
            k: sorted(v.intersection(wanted)) for k, v in sorted(edges.items()) if k in wanted},
        "historical_transitive_function_signatures_not_current_catalog": {
            k: v for k, v in sorted(function_evidence.items()) if k in wanted},
        "authenticated_execute_allowlist": authenticated,
        "service_role_execute_allowlist": ["crm_google_reply_reason(uuid,uuid,text,jsonb)"],
        "forbidden_prior_wrapper_names": aliases,
        "prerequisite_migration_evidence_not_an_apply_list": migration_evidence,
        "base_table_declarations_not_current_catalog": table_ddl,
        "candidate_sha256": hashlib.sha256(candidate.encode()).hexdigest(),
        "review_support_sha256": {
            name: hashlib.sha256((HERE / name).read_bytes()).hexdigest()
            for name in ("build_package.py", "mapping-body.sql", "fingerprint.sql",
                         "source-fingerprint.sql", "inspect.sql", "verify.sql",
                         "fingerprint-regression.sql")
        },
    }
    return {"candidate.sql": candidate, "inventory.json": json.dumps(inv, indent=2) + "\n"}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    for name, content in compile_package().items():
        path = HERE / name
        if args.check:
            if not path.exists() or path.read_text() != content:
                raise SystemExit(f"Stale review artifact: {name}")
        else:
            path.write_text(content)
    print("Offline release package " + ("verified" if args.check else "compiled") +
          "; no database connection or SQL execution.")


if __name__ == "__main__":
    main()
