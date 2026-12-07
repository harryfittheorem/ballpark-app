#!/usr/bin/env python3
"""Rollback-only acceptance on the verified private CRM socket."""
import importlib.util
import subprocess
import json
import uuid
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

root = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("crm_preview", root / "scripts/crm-preview.py")
preview = importlib.util.module_from_spec(spec)
spec.loader.exec_module(preview)
actual = preview.sql("SELECT current_setting('data_directory');").strip()
if Path(actual).resolve() != preview.DATA.resolve():
    raise RuntimeError("Sales acceptance requires the private rehearsal")
try:
    preview.sql((root / "portal/tests/crm-sales-database.sql").read_text())
except subprocess.CalledProcessError as error:
    raise SystemExit(error.stderr or "Private sales acceptance failed") from None

# Real two-session race, not only a sequential stale-version assertion. Fixtures
# are independent contact-only sales rows and are removed in a finally block.
pipeline, stage1, stage2, contact, deal = [str(uuid.uuid4()) for _ in range(5)]
location = "20000000-0000-0000-0000-000000000001"
prefix = f"race:{deal}:"
claims = json.dumps({"sub": "90000000-0000-0000-0000-000000000010", "tenant_id": "10000000-0000-0000-0000-000000000001",
                     "app_role": "coach", "role": "authenticated"})
list_name = f"Private list race {deal}"

def session(statement):
    return preview.sql(f"BEGIN; SET LOCAL ROLE authenticated; SET LOCAL request.jwt.claims='{claims}'; {statement}; COMMIT;")

def command(data):
    return f"SELECT crm_sales_execute('{location}','{json.dumps(data)}'::jsonb)"

def wait_for_sleep(application, pending):
    deadline = time.monotonic() + 8
    while time.monotonic() < deadline:
        if pending.done():
            pending.result()
            raise AssertionError("Concurrency fixture finished without reaching its synchronization point")
        if preview.sql(f"SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE application_name='{application}' AND wait_event='PgSleep');").strip() == "t":
            return
        time.sleep(0.025)
    raise AssertionError("The private concurrency fixture did not reach its synchronization point")

try:
    preview.sql(f"""BEGIN;
    INSERT INTO crm_sales_pipelines(id,location_id,name) VALUES('{pipeline}','{location}','Private race fixture');
    INSERT INTO crm_sales_stages(id,location_id,pipeline_id,name) VALUES
      ('{stage1}','{location}','{pipeline}','Race stage {stage1}'),('{stage2}','{location}','{pipeline}','Race stage {stage2}');
    INSERT INTO crm_sales_contacts(id,location_id,name) VALUES('{contact}','{location}','Private race fixture');
    INSERT INTO crm_sales_opportunities(id,location_id,name,contact_id,pipeline_id,stage_id)
      VALUES('{deal}','{location}','Private race fixture','sales:{contact}','{pipeline}','{stage1}');
    COMMIT;""")

    def move(number):
        command = json.dumps({"kind": "opportunity_move", "key": prefix + str(number), "id": deal, "version": 1, "stage_id": stage2})
        try:
            preview.sql(f"""BEGIN; SET LOCAL ROLE authenticated; SET LOCAL request.jwt.claims='{claims}';
              SELECT crm_sales_execute('{location}','{command}'::jsonb); COMMIT;""")
            return "saved"
        except subprocess.CalledProcessError as error:
            if "Opportunity changed or unavailable" in error.stderr:
                return "conflict"
            raise
    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(move, [1, 2]))
    if sorted(results) != ["conflict", "saved"]:
        raise AssertionError(f"Expected exactly one race winner: {results}")
    if preview.sql(f"SELECT count(*) FROM crm_sales_events WHERE opportunity_id='{deal}' AND kind='opportunity.stage_changed';").strip() != "1":
        raise AssertionError("Concurrent moves emitted duplicate transitions")

    # List first: its uncommitted reference must prevent the archive once the
    # list commits, rather than escaping the dependency preview's snapshot.
    archive = {"entity": "stage", "id": stage1}
    session(command({**archive, "kind": "archive_preview", "key": prefix + "list-preview"}))
    filters = {"segment": "all", "query": "", "owner": "", "stage": stage1, "source": "", "plan": ""}
    list_command = json.dumps({"kind": "list_save", "id": str(uuid.uuid4()), "name": list_name, "scope": "private", "filters": filters})
    list_sql = f"SELECT crm_contacts_execute('{location}','{list_command}'::jsonb)"
    application = f"sales-list-{deal}"
    with ThreadPoolExecutor(max_workers=1) as pool:
        pending = pool.submit(session, f"SET LOCAL application_name='{application}'; {list_sql}; SELECT pg_sleep(1.5)")
        wait_for_sleep(application, pending)
        try:
            session(command({**archive, "kind": "archive_apply", "key": prefix + "list-blocked", "version": 1, "preview_key": prefix + "list-preview"}))
            raise AssertionError("Archive ignored a concurrent committed list reference")
        except subprocess.CalledProcessError as error:
            if not any(message in error.stderr for message in ["Archive blocked", "Review a fresh impact preview"]):
                raise
        pending.result()
    if preview.sql(f"SELECT archived FROM crm_sales_stages WHERE id='{stage1}';").strip() != "f":
        raise AssertionError("Referenced stage was archived")
    preview.sql(f"DELETE FROM crm_contact_lists WHERE location_id='{location}' AND name='{list_name}';")

    # Archive first: a list writer waits for the common lock, then must reject
    # the now-archived stage rather than save an immediately dangling filter.
    session(command({**archive, "kind": "archive_preview", "key": prefix + "archive-preview"}))
    apply = command({**archive, "kind": "archive_apply", "key": prefix + "archive-winner", "version": 1, "preview_key": prefix + "archive-preview"})
    with ThreadPoolExecutor(max_workers=1) as pool:
        pending = pool.submit(session, f"SET LOCAL application_name='{application}'; {apply}; SELECT pg_sleep(1.5)")
        wait_for_sleep(application, pending)
        try:
            session(list_sql)
            raise AssertionError("List save accepted a concurrently archived stage")
        except subprocess.CalledProcessError as error:
            if "Sales filter stage unavailable or archived" not in error.stderr:
                raise
        pending.result()
    if preview.sql(f"SELECT count(*) FROM crm_contact_lists WHERE location_id='{location}' AND name='{list_name}';").strip() != "0":
        raise AssertionError("Invalid list persisted after archive")
finally:
    preview.sql(f"""BEGIN;
      DELETE FROM crm_contact_lists WHERE location_id='{location}' AND name='{list_name}';
      DELETE FROM crm_sales_commands WHERE location_id='{location}' AND key LIKE '{prefix}%';
      DELETE FROM crm_sales_events WHERE opportunity_id='{deal}';
      DELETE FROM crm_sales_opportunities WHERE id='{deal}';
      DELETE FROM crm_sales_contacts WHERE id='{contact}';
      DELETE FROM crm_sales_stages WHERE pipeline_id='{pipeline}';
      DELETE FROM crm_sales_pipelines WHERE id='{pipeline}';
      COMMIT;""")
print("Private sales acceptance, concurrent moves and both list/archive race orders passed. Fixtures removed. No provider calls.")
