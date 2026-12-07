\set ON_ERROR_STOP on
-- NOT RUN. Later separately authorized isolated SQL regression ONLY.
-- No public CRM relations, private identities, credentials or providers.
BEGIN;
CREATE TEMP TABLE crm_release_outbox_fingerprint_probe (
 id uuid PRIMARY KEY,body text,status text,thread_id uuid,location_id uuid
) ON COMMIT DROP;
INSERT INTO crm_release_outbox_fingerprint_probe VALUES(
 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','Review only','held',
 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','cccccccc-cccc-4ccc-8ccc-cccccccccccc');
CREATE TEMP TABLE crm_release_digest_before ON COMMIT DROP AS
 SELECT md5((jsonb_build_object('destination_snapshot',NULL)||to_jsonb(o))::text) AS digest
 FROM crm_release_outbox_fingerprint_probe o;
ALTER TABLE crm_release_outbox_fingerprint_probe ADD COLUMN destination_snapshot text;
DO $test$
DECLARE expected text; actual text; baseline jsonb; changed jsonb; mutation record;
BEGIN
 SELECT digest INTO STRICT expected FROM crm_release_digest_before;
 SELECT to_jsonb(o),md5((jsonb_build_object('destination_snapshot',NULL)||to_jsonb(o))::text)
  INTO STRICT baseline,actual FROM crm_release_outbox_fingerprint_probe o;
 IF actual IS DISTINCT FROM expected THEN
  RAISE EXCEPTION 'Adding a NULL destination_snapshot changed the source digest';
 END IF;
 FOR mutation IN SELECT * FROM (VALUES
  ('destination_snapshot','"+15005550123"'::jsonb),
  ('body','"Changed wording"'::jsonb),('status','"queued"'::jsonb),
  ('thread_id','"dddddddd-dddd-4ddd-8ddd-dddddddddddd"'::jsonb),
  ('location_id','"eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee"'::jsonb)
 ) changes(field,value) LOOP
  changed:=baseline||jsonb_build_object(mutation.field,mutation.value);
  IF md5((jsonb_build_object('destination_snapshot',NULL)||changed)::text)=expected THEN
   RAISE EXCEPTION 'Source change in % did not change digest',mutation.field;
  END IF;
 END LOOP;
 -- A real snapshot must not be erased by null normalization or retargeted.
 changed:=baseline||'{"destination_snapshot":"+15005550123"}'::jsonb;
 actual:=md5((jsonb_build_object('destination_snapshot',NULL)||changed)::text);
 IF actual=expected OR actual=md5((jsonb_build_object('destination_snapshot',NULL)||
  (baseline||'{"destination_snapshot":"+15005550124"}'::jsonb))::text) THEN
  RAISE EXCEPTION 'Actual historical destinations were excluded from the digest';
 END IF;
 RAISE NOTICE 'Outbox schema-addition and meaningful source-change digest checks passed';
END $test$;
ROLLBACK;
