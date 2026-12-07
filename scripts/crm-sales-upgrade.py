#!/usr/bin/env python3
"""Install sales schema and deterministic legacy mapping ONLY on the private socket."""
import importlib.util
from pathlib import Path

spec = importlib.util.spec_from_file_location("crm_preview", Path(__file__).with_name("crm-preview.py"))
preview = importlib.util.module_from_spec(spec)
spec.loader.exec_module(preview)
actual = preview.sql("SELECT current_setting('data_directory');").strip()
if Path(actual).resolve() != preview.DATA.resolve():
    raise RuntimeError("Refusing sales installation outside the private rehearsal")
preview.sql((preview.ROOT / "scripts/fixtures/crm-sales.sql").read_text())
# Use the same exact relational mapping as the authenticated staff projection.
# This controlled fixture setup does not authorize or activate a shared rollout.
preview.sql("""
DO $$ DECLARE l record; BEGIN
 FOR l IN SELECT * FROM crm_locations LOOP
  PERFORM crm_sales_map_local(l.location_id);
 END LOOP;
END $$;
""")
print("Private sales schema and reviewed seven-stage mapping ready. No shared database or provider changes.")
