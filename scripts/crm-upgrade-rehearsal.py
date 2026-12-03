#!/usr/bin/env python3
"""Upgrade existing synthetic CRM rows, preserving history and uncertain sends."""
import importlib.util
import json
import os
from pathlib import Path
import subprocess

ROOT=Path(__file__).resolve().parents[1]
os.environ['CRM_REHEARSAL_PROFILE']='upgrade-check'
spec=importlib.util.spec_from_file_location('crm_preview',ROOT/'scripts/crm-preview.py')
preview=importlib.util.module_from_spec(spec)
spec.loader.exec_module(preview)
subprocess.run(['python','scripts/crm-preview.py','reset'],cwd=ROOT,env={**os.environ,'CRM_REHEARSAL_BASELINE_ONLY':'1'},check=True,capture_output=True)
L='20000000-0000-0000-0000-000000000001'
claims=json.dumps({'sub':'90000000-0000-0000-0000-000000000001','tenant_id':'10000000-0000-0000-0000-000000000001','app_role':'owner','role':'authenticated'})
prefix=f"SET request.jwt.claims='{claims}';SET ROLE authenticated;"
thread='70000000-0000-0000-0000-000000000001'
commands={}
def action(kind,key,**fields):
    state=json.loads(preview.sql(prefix+f"SELECT crm_snapshot('{L}');").strip())
    row=next(t for t in state['threads'] if t['id']==thread)
    command=commands.setdefault(key,json.dumps(dict(kind=kind,key=key,thread_id=thread,revision=row['revision'],**fields))).replace("'","''")
    return preview.sql(prefix+f"SELECT crm_execute('{L}','{command}');")
state=json.loads(preview.sql(prefix+f"SELECT crm_snapshot('{L}');").strip())
slot=next(s['id'] for s in state['slots'] if s['available'])
action('book','upgrade-legacy-booking',slot_id=slot)
action('send','upgrade-legacy-uncertain',text='Synthetic historical uncertain send')
preview.sql("UPDATE crm_outbox SET status='unknown',reason='Synthetic pre-upgrade uncertain outcome' WHERE logical_key='upgrade-legacy-uncertain';")
evidence_sql=f"""SELECT jsonb_build_object(
 'threads',(SELECT jsonb_agg(jsonb_build_object('id',id,'phone',phone,'data',data) ORDER BY id) FROM crm_threads),
 -- Ignore the additive nullable adapter reference, not any reservation values.
 'bookings',(SELECT jsonb_agg(to_jsonb(b)-'lead_appointment_id' ORDER BY id) FROM bookings b),
 'outbox',(SELECT jsonb_agg(to_jsonb(o)-'scheduled_at' ORDER BY id) FROM crm_outbox o),
 'actions',(SELECT jsonb_agg(to_jsonb(a) ORDER BY key) FROM crm_actions a));"""
before=json.loads(preview.sql(evidence_sql))
subprocess.run(['python','scripts/crm-preview.py'],cwd=ROOT,env={k:v for k,v in os.environ.items() if k!='CRM_REHEARSAL_BASELINE_ONLY'},check=True,capture_output=True)
after=json.loads(preview.sql(evidence_sql))
assert preview.sql("SELECT count(*) FROM bookings WHERE lead_appointment_id IS NOT NULL;").strip()=='0'
assert preview.sql("SELECT count(*) FROM crm_outbox WHERE scheduled_at IS NOT NULL;").strip()=='0'
assert before==after,'Upgrade modified legacy history, native bookings, outbox or idempotency ledger'
action('book','upgrade-legacy-booking',slot_id=slot)  # original identity replays
assert preview.sql('SELECT count(*) FROM bookings;').strip()=='1','Replaying an existing booking duplicated it'
assert preview.sql("SELECT status FROM crm_outbox WHERE logical_key='upgrade-legacy-uncertain';").strip()=='unknown'
print(json.dumps({'result':'passed','target':'isolated upgrade-check Unix-socket PostgreSQL','checks':[
 'existing thread payload/history unchanged','canonical booking unchanged','uncertain send retained',
 'existing action ledger unchanged','post-upgrade native booking replay created no duplicate'],
 'external_services_used':False,'shared_database_touched':False,'cleanup':'Synthetic evidence retained in ignored private profile'}))
