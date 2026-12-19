-- Private rehearsal only. Never place this file in shared migrations without approval.
BEGIN;
CREATE TABLE IF NOT EXISTS crm_custom_catalog (
 location_id uuid NOT NULL REFERENCES crm_locations(location_id), id uuid NOT NULL,
 kind text NOT NULL CHECK(kind IN ('definition','folder')), data jsonb NOT NULL,
 version int NOT NULL DEFAULT 1, PRIMARY KEY(location_id,id)
);
CREATE UNIQUE INDEX IF NOT EXISTS crm_custom_stable_key ON crm_custom_catalog(location_id,(data->>'key')) WHERE kind='definition';
CREATE TABLE IF NOT EXISTS crm_custom_values (
 location_id uuid NOT NULL, definition_id uuid NOT NULL, subject_id text NOT NULL,
 value jsonb NOT NULL, version bigint NOT NULL,
 PRIMARY KEY(location_id,definition_id,subject_id),
 FOREIGN KEY(location_id,definition_id) REFERENCES crm_custom_catalog(location_id,id)
);
CREATE TABLE IF NOT EXISTS crm_custom_history (
 sequence bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, location_id uuid NOT NULL,
 actor uuid NOT NULL, kind text NOT NULL, identity text NOT NULL, before_data jsonb, after_data jsonb,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE SEQUENCE IF NOT EXISTS crm_custom_revision;
ALTER TABLE crm_custom_catalog ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm_custom_values ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm_custom_history ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON crm_custom_catalog,crm_custom_values,crm_custom_history,crm_custom_revision FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION crm_custom_access(p_location uuid) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM crm_locations WHERE location_id=p_location AND crm_can_access(tenant_id,p_location))
 THEN RAISE EXCEPTION 'Location not authorized'; END IF;
END $$;
CREATE OR REPLACE FUNCTION crm_custom_subject(p_location uuid,p_scope text,p_subject text) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
 PERFORM crm_custom_access(p_location);
 IF p_scope='location' AND p_subject=p_location::text THEN RETURN;
 ELSIF p_scope='contact' THEN
  PERFORM crm_workspace_profile(p_location,p_subject); RETURN;
 -- The current SuiteOpportunity.id is the persisted thread UUID, not the
 -- metadata record UUID. Match the existing projection exactly.
 ELSIF p_scope='opportunity' AND EXISTS(SELECT 1 FROM crm_threads WHERE location_id=p_location
  AND id::text=p_subject) THEN RETURN;
 END IF;
 RAISE EXCEPTION 'Subject not available in this location';
END $$;

CREATE OR REPLACE FUNCTION crm_custom_validate(d jsonb,v jsonb) RETURNS void
LANGUAGE plpgsql IMMUTABLE SET search_path=public,pg_temp AS $$
DECLARE t text:=d->>'type'; s text:=v#>>'{}'; item jsonb;
BEGIN
 IF COALESCE((d->>'archived')::boolean,true) THEN RAISE EXCEPTION 'Definition archived'; END IF;
 IF t='number' THEN
  IF jsonb_typeof(v) IS DISTINCT FROM 'number' OR abs(s::numeric)>1.7976931348623157e308 THEN RAISE EXCEPTION 'Finite number required'; END IF;
 ELSIF t='boolean' THEN
  IF jsonb_typeof(v) IS DISTINCT FROM 'boolean' THEN RAISE EXCEPTION 'Boolean required'; END IF;
 ELSIF t='multi_select' THEN
  IF jsonb_typeof(v) IS DISTINCT FROM 'array' OR jsonb_array_length(v)>100 THEN RAISE EXCEPTION 'Selection array required'; END IF;
  IF (SELECT count(DISTINCT x) FROM jsonb_array_elements(v) x)<>jsonb_array_length(v) THEN RAISE EXCEPTION 'Duplicate option'; END IF;
  FOR item IN SELECT * FROM jsonb_array_elements(v) LOOP
   IF jsonb_typeof(item)<>'string' OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(d->'options') o
    WHERE o->>'id'=item#>>'{}' AND o->'archived'='false') THEN RAISE EXCEPTION 'Missing or archived option'; END IF;
  END LOOP;
 ELSE
  IF jsonb_typeof(v) IS DISTINCT FROM 'string' OR length(s)>(CASE WHEN t='long_text' THEN 10000 ELSE 2000 END) THEN RAISE EXCEPTION 'Text required or too long'; END IF;
  IF s='' THEN RETURN; END IF;
  IF t='single_select' AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(d->'options') o WHERE o->>'id'=s AND o->'archived'='false') THEN RAISE EXCEPTION 'Missing or archived option'; END IF;
  IF t='date' AND (s !~ '^\d{4}-\d{2}-\d{2}$' OR to_char(s::date,'YYYY-MM-DD')<>s) THEN RAISE EXCEPTION 'Calendar date required'; END IF;
  IF t='email' AND (length(s)>254 OR s !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$') THEN RAISE EXCEPTION 'Valid email required'; END IF;
  IF t='phone' AND s !~ '^\+[1-9][0-9]{7,14}$' THEN RAISE EXCEPTION 'E.164 phone required'; END IF;
  IF t='url' AND s !~* '^https?://[^[:space:]/?#]+[^[:space:]]*$' THEN RAISE EXCEPTION 'HTTP or HTTPS URL required'; END IF;
 END IF;
 IF v IS NULL OR v='null' THEN RAISE EXCEPTION 'Use unset rather than null'; END IF;
END $$;

CREATE OR REPLACE FUNCTION crm_custom_snapshot(p_location uuid,p_scope text DEFAULT 'location',p_subject text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE subject text:=COALESCE(p_subject,p_location::text);
BEGIN
 PERFORM crm_custom_subject(p_location,p_scope,subject);
 RETURN jsonb_build_object(
  'manage',COALESCE(crm_suite_manager(p_location),false),
  'definitions',COALESCE((SELECT jsonb_agg(data||jsonb_build_object('id',id,'version',version) ORDER BY (data->>'order')::int,data->>'label')
   FROM crm_custom_catalog WHERE location_id=p_location AND kind='definition'),'[]'),
  'folders',COALESCE((SELECT jsonb_agg(data||jsonb_build_object('id',id,'version',version) ORDER BY (data->>'order')::int,data->>'label')
   FROM crm_custom_catalog WHERE location_id=p_location AND kind='folder'),'[]'),
  'values',COALESCE((SELECT jsonb_agg(to_jsonb(v)-'location_id') FROM crm_custom_values v JOIN crm_custom_catalog d
   ON d.location_id=v.location_id AND d.id=v.definition_id WHERE v.location_id=p_location
   AND d.data->>'scope'=p_scope AND v.subject_id=subject),'[]'));
END $$;

CREATE OR REPLACE FUNCTION crm_custom_dependencies(p_location uuid,p_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT jsonb_build_object(
 'stored_values',(SELECT count(*) FROM crm_custom_values WHERE location_id=p_location AND definition_id=p_id),
 'smart_lists',(SELECT count(*) FROM crm_contact_lists WHERE location_id=p_location AND filters::text LIKE '%'||p_id||'%'),
 'templates_workflows_history',(SELECT count(*) FROM crm_suite_records WHERE location_id=p_location
   AND kind IN ('template','workflow','proposal','run') AND data::text LIKE '%'||p_id||'%'));
$$;

CREATE OR REPLACE FUNCTION crm_custom_location_usage(p_location uuid,p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE def crm_custom_catalog%ROWTYPE; v_key text; v_workflows jsonb; v_templates int; v_smart_lists int; v_has_value boolean;
BEGIN
 PERFORM crm_custom_access(p_location);
 SELECT * INTO def FROM crm_custom_catalog WHERE location_id=p_location AND id=p_id AND kind='definition';
 IF def.id IS NULL THEN RAISE EXCEPTION 'Custom field definition not available in this location'; END IF;
 v_key:=COALESCE(def.data->>'key','');
 SELECT EXISTS(SELECT 1 FROM crm_custom_values WHERE location_id=p_location AND definition_id=p_id AND subject_id=p_location::text) INTO v_has_value;
 SELECT COALESCE(jsonb_agg(jsonb_build_object('id',r.id,'name',COALESCE(NULLIF(trim(r.data->>'name'),''),'Untitled workflow'),'status',COALESCE(NULLIF(trim(r.data->>'status'),''),'draft')) ORDER BY COALESCE(r.data->>'name','')),'[]'::jsonb)
  INTO v_workflows FROM crm_suite_records r WHERE r.location_id=p_location AND r.kind='workflow'
  AND (r.data::text LIKE '%'||p_id::text||'%' OR (v_key<>'' AND r.data::text LIKE '%custom.'||v_key||'%'));
 SELECT count(*)::int INTO v_templates FROM crm_suite_records r WHERE r.location_id=p_location AND r.kind='template'
  AND (r.data::text LIKE '%'||p_id::text||'%' OR (v_key<>'' AND r.data::text LIKE '%custom.'||v_key||'%'));
 SELECT count(*)::int INTO v_smart_lists FROM crm_contact_lists l WHERE l.location_id=p_location AND l.filters::text LIKE '%'||p_id::text||'%';
 RETURN jsonb_build_object('definition_id',def.id,'key',v_key,'label',COALESCE(def.data->>'label',v_key),'scope',COALESCE(def.data->>'scope',''),
  'has_stored_value',v_has_value,'workflows',v_workflows,'templates',v_templates,'smart_lists',v_smart_lists);
END $$;

CREATE OR REPLACE FUNCTION crm_custom_execute(p_location uuid,p_command jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE k text:=p_command->>'kind'; d jsonb:=p_command->'data'; old crm_custom_catalog%ROWTYPE;
 prior crm_custom_values%ROWTYPE; def crm_custom_catalog%ROWTYPE; item jsonb; deps jsonb;
 rid uuid; subject text:=p_command->>'subject_id'; sc text; next_version bigint;
BEGIN
 PERFORM crm_custom_access(p_location);
 -- One location lock serializes catalog, archival, options, and value edits.
 PERFORM pg_advisory_xact_lock(hashtextextended('crm-custom:'||p_location,0));
 IF k IN ('definition_save','folder_save') THEN
  IF NOT COALESCE(crm_suite_manager(p_location),false) THEN RAISE EXCEPTION 'Manager permission required'; END IF;
  rid:=(p_command->>'id')::uuid;
  SELECT * INTO old FROM crm_custom_catalog WHERE location_id=p_location AND id=rid;
  IF COALESCE(old.version,0) IS DISTINCT FROM (p_command->>'version')::int THEN RAISE EXCEPTION 'Definition changed; refresh before saving'; END IF;
  IF rid IS NULL OR jsonb_typeof(d) IS DISTINCT FROM 'object' OR COALESCE(length(trim(d->>'label')),0) NOT BETWEEN 1 AND 120
   OR jsonb_typeof(d->'order') IS DISTINCT FROM 'number' OR (d->>'order')::numeric<>trunc((d->>'order')::numeric)
   OR abs((d->>'order')::numeric)>100000 OR jsonb_typeof(d->'archived') IS DISTINCT FROM 'boolean'
   THEN RAISE EXCEPTION 'Invalid definition or folder'; END IF;
  IF old.id IS NOT NULL AND old.kind<>(CASE WHEN k='definition_save' THEN 'definition' ELSE 'folder' END) THEN RAISE EXCEPTION 'Identity already used'; END IF;
  IF k='definition_save' THEN
   IF COALESCE(d->>'key','') !~ '^[a-z][a-z0-9_]{0,63}$' OR COALESCE(d->>'scope','') NOT IN ('contact','opportunity','location')
    OR COALESCE(d->>'type','') NOT IN ('short_text','long_text','number','date','boolean','single_select','multi_select','email','phone','url')
    OR jsonb_typeof(d->'options') IS DISTINCT FROM 'array' OR jsonb_array_length(d->'options')>100
    OR EXISTS(SELECT 1 FROM jsonb_object_keys(d) x WHERE x NOT IN ('key','label','scope','type','folder_id','order','options','archived'))
    THEN RAISE EXCEPTION 'Unsupported field definition'; END IF;
   IF d->>'scope'='location' AND ((d->>'key')||' '||(d->>'label')) ~* 'password|secret|token|api_?key|credential|sender|from_email'
    THEN RAISE EXCEPTION 'Custom values are content, not credentials or sender configuration'; END IF;
   IF old.id IS NOT NULL AND (old.data->>'key' IS DISTINCT FROM d->>'key' OR old.data->>'scope' IS DISTINCT FROM d->>'scope' OR old.data->>'type' IS DISTINCT FROM d->>'type')
    THEN RAISE EXCEPTION 'Key, scope and type are immutable'; END IF;
   IF d->>'folder_id' IS NOT NULL AND NOT EXISTS(SELECT 1 FROM crm_custom_catalog WHERE location_id=p_location
    AND id::text=d->>'folder_id' AND kind='folder' AND data->'archived'='false') THEN RAISE EXCEPTION 'Active location folder required'; END IF;
   IF d->>'type' NOT IN ('single_select','multi_select') AND jsonb_array_length(d->'options')>0 THEN RAISE EXCEPTION 'Options not supported for this type'; END IF;
   IF (SELECT count(DISTINCT x->>'id') FROM jsonb_array_elements(d->'options') x)<>jsonb_array_length(d->'options') THEN RAISE EXCEPTION 'Unique option IDs required'; END IF;
   FOR item IN SELECT * FROM jsonb_array_elements(d->'options') LOOP
    IF COALESCE(item->>'id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     OR COALESCE(length(trim(item->>'label')),0) NOT BETWEEN 1 AND 120 OR jsonb_typeof(item->'archived') IS DISTINCT FROM 'boolean'
     THEN RAISE EXCEPTION 'Invalid option'; END IF;
   END LOOP;
   IF EXISTS(SELECT 1 FROM jsonb_array_elements(COALESCE(old.data->'options','[]')) o
    WHERE NOT EXISTS(SELECT 1 FROM jsonb_array_elements(d->'options') n WHERE n->>'id'=o->>'id')) THEN RAISE EXCEPTION 'Archive options rather than deleting them'; END IF;
   IF d->'archived'='true' AND old.data->'archived'='false' THEN
    deps:=crm_custom_dependencies(p_location,rid);
    IF EXISTS(SELECT 1 FROM jsonb_each(deps) x WHERE (x.value#>>'{}')::int>0) THEN RAISE EXCEPTION 'Archive blocked by dependencies: %',deps; END IF;
   END IF;
  ELSE
   IF EXISTS(SELECT 1 FROM jsonb_object_keys(d) x WHERE x NOT IN ('label','order','archived')) THEN RAISE EXCEPTION 'Invalid folder'; END IF;
   IF d->'archived'='true' AND EXISTS(SELECT 1 FROM crm_custom_catalog WHERE location_id=p_location AND kind='definition'
    AND data->>'folder_id'=rid::text AND data->'archived'='false') THEN RAISE EXCEPTION 'Move active fields before archiving this folder'; END IF;
  END IF;
  INSERT INTO crm_custom_catalog(location_id,id,kind,data) VALUES(p_location,rid,CASE WHEN k='definition_save' THEN 'definition' ELSE 'folder' END,d)
   ON CONFLICT(location_id,id) DO UPDATE SET data=EXCLUDED.data,version=crm_custom_catalog.version+1;
  INSERT INTO crm_custom_history(location_id,actor,kind,identity,before_data,after_data) VALUES(p_location,auth.uid(),k,rid::text,old.data,d);
  RETURN crm_custom_snapshot(p_location);
 ELSIF k='value_save' THEN
  rid:=(p_command->>'definition_id')::uuid;
  SELECT * INTO def FROM crm_custom_catalog WHERE location_id=p_location AND id=rid AND kind='definition';
  IF def.id IS NULL THEN RAISE EXCEPTION 'Definition not available in this location'; END IF;
  sc:=def.data->>'scope';
  PERFORM crm_custom_subject(p_location,sc,subject);
  IF sc='location' AND NOT COALESCE(crm_suite_manager(p_location),false) THEN RAISE EXCEPTION 'Manager permission required'; END IF;
  IF def.data->'archived'='true' THEN RAISE EXCEPTION 'Definition archived'; END IF;
  SELECT * INTO prior FROM crm_custom_values WHERE location_id=p_location AND definition_id=rid AND subject_id=subject;
  IF COALESCE(prior.version,0) IS DISTINCT FROM (p_command->>'version')::bigint THEN RAISE EXCEPTION 'Value changed; refresh before saving'; END IF;
  IF p_command->'unset'='true' THEN
   DELETE FROM crm_custom_values WHERE location_id=p_location AND definition_id=rid AND subject_id=subject;
  ELSE
   PERFORM crm_custom_validate(def.data,p_command->'value');
   next_version:=nextval('crm_custom_revision');
   INSERT INTO crm_custom_values VALUES(p_location,rid,subject,p_command->'value',next_version)
    ON CONFLICT(location_id,definition_id,subject_id) DO UPDATE SET value=EXCLUDED.value,version=EXCLUDED.version;
  END IF;
  INSERT INTO crm_custom_history(location_id,actor,kind,identity,before_data,after_data)
   VALUES(p_location,auth.uid(),k,rid||':'||subject,to_jsonb(prior),CASE WHEN p_command->'unset'='true' THEN NULL ELSE p_command->'value' END);
  RETURN crm_custom_snapshot(p_location,sc,subject);
 ELSIF k='location_value_delete' THEN
  IF NOT COALESCE(crm_suite_manager(p_location),false) THEN RAISE EXCEPTION 'Manager permission required to delete custom values'; END IF;
  IF p_command->'confirm' IS DISTINCT FROM 'true'::jsonb THEN RAISE EXCEPTION 'Explicit confirmation is required before deleting a custom value'; END IF;
  rid:=(p_command->>'definition_id')::uuid;
  SELECT * INTO old FROM crm_custom_catalog WHERE location_id=p_location AND id=rid AND kind='definition';
  IF old.id IS NULL THEN RAISE EXCEPTION 'Custom value not found in this location'; END IF;
  IF old.data->>'scope'<>'location' THEN RAISE EXCEPTION 'Only location custom values can be deleted with this action'; END IF;
  IF old.data->'archived'='true' THEN RAISE EXCEPTION 'Custom value is already deleted'; END IF;
  IF old.version IS DISTINCT FROM (p_command->>'version')::int THEN RAISE EXCEPTION 'Definition changed; refresh before deleting'; END IF;
  SELECT * INTO prior FROM crm_custom_values WHERE location_id=p_location AND definition_id=rid AND subject_id=p_location::text;
  IF prior.definition_id IS NOT NULL THEN
   DELETE FROM crm_custom_values WHERE location_id=p_location AND definition_id=rid AND subject_id=p_location::text;
   INSERT INTO crm_custom_history(location_id,actor,kind,identity,before_data,after_data)
    VALUES(p_location,auth.uid(),'value_clear_for_delete',rid||':'||p_location::text,to_jsonb(prior),NULL);
  END IF;
  UPDATE crm_custom_catalog SET data=old.data||jsonb_build_object('archived',true),version=version+1 WHERE location_id=p_location AND id=rid;
  INSERT INTO crm_custom_history(location_id,actor,kind,identity,before_data,after_data)
   VALUES(p_location,auth.uid(),'location_value_delete',rid::text,old.data,old.data||jsonb_build_object('archived',true));
  RETURN crm_custom_snapshot(p_location);
 END IF;
 RAISE EXCEPTION 'Unsupported custom data action';
END $$;
REVOKE ALL ON FUNCTION crm_custom_access(uuid),crm_custom_subject(uuid,text,text),crm_custom_validate(jsonb,jsonb),
 crm_custom_dependencies(uuid,uuid),crm_custom_location_usage(uuid,uuid),crm_custom_snapshot(uuid,text,text),crm_custom_execute(uuid,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION crm_custom_location_usage(uuid,uuid),crm_custom_snapshot(uuid,text,text),crm_custom_execute(uuid,jsonb) TO authenticated;

-- Additive adapter: preserve the existing Contacts filters and save permissions.
DO $$ BEGIN
 IF to_regprocedure('crm_contacts_snapshot_before_custom(uuid)') IS NULL THEN
  ALTER FUNCTION crm_contacts_snapshot(uuid) RENAME TO crm_contacts_snapshot_before_custom;
  ALTER FUNCTION crm_contacts_execute(uuid,jsonb) RENAME TO crm_contacts_execute_before_custom;
  ALTER FUNCTION crm_contacts_validate_filters(jsonb) RENAME TO crm_contacts_validate_filters_before_custom;
 END IF;
END $$;
CREATE OR REPLACE FUNCTION crm_contacts_validate_filters(f jsonb) RETURNS void
LANGUAGE plpgsql IMMUTABLE SET search_path=public,pg_temp AS $$
DECLARE clean jsonb:=f; g jsonb; r jsonb; gi int:=0; ri int;
BEGIN
 FOR g IN SELECT * FROM jsonb_array_elements(COALESCE(f->'advanced'->'groups','[]')) LOOP
  ri:=0;
  FOR r IN SELECT * FROM jsonb_array_elements(COALESCE(g->'rules','[]')) LOOP
   IF left(r->>'field',7)='custom:' THEN
    IF r->>'field' !~* '^custom:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     OR jsonb_typeof(r->'value') IS DISTINCT FROM 'string' OR length(r->>'value')>200
     OR COALESCE(r->>'op','') NOT IN ('eq','ne','contains','lte','gt','before','after') THEN RAISE EXCEPTION 'Invalid custom condition'; END IF;
    clean:=jsonb_set(clean,ARRAY['advanced','groups',gi::text,'rules',ri::text],
      r||'{"field":"name","op":"eq","value":"custom condition"}');
   END IF;
   ri:=ri+1;
  END LOOP;
  gi:=gi+1;
 END LOOP;
 PERFORM crm_contacts_validate_filters_before_custom(clean);
END $$;

CREATE OR REPLACE FUNCTION crm_contacts_snapshot(p_location uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE s jsonb; defs jsonb;
BEGIN
 PERFORM crm_custom_access(p_location);
 s:=crm_contacts_snapshot_before_custom(p_location);
 SELECT COALESCE(jsonb_agg(data||jsonb_build_object('id',id,'version',version)),'[]') INTO defs
  FROM crm_custom_catalog WHERE location_id=p_location AND kind='definition' AND data->>'scope'='contact';
 RETURN s||jsonb_build_object('custom_definitions',defs,'contacts',COALESCE((
  SELECT jsonb_agg(c||jsonb_build_object('custom_definitions',defs,'custom_values',COALESCE((
   SELECT jsonb_agg(to_jsonb(v)-'location_id') FROM crm_custom_values v JOIN crm_custom_catalog d
    ON d.location_id=v.location_id AND d.id=v.definition_id WHERE v.location_id=p_location AND d.data->>'scope'='contact'
     AND v.subject_id=c->>'id'),'[]'))) FROM jsonb_array_elements(s->'contacts') c),'[]'));
END $$;
CREATE OR REPLACE FUNCTION crm_contacts_execute(p_location uuid,p_command jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE r jsonb; def jsonb; operand jsonb; t text; op text;
BEGIN
 PERFORM crm_custom_access(p_location);
 -- Same ordering as custom writes: dependency checks cannot race list saves.
 PERFORM pg_advisory_xact_lock(hashtextextended('crm-custom:'||p_location,0));
 IF p_command->>'kind' IN ('list_save','filter_preview') THEN
  PERFORM crm_contacts_validate_filters(p_command->'filters');
  FOR r IN SELECT rule FROM jsonb_array_elements(COALESCE(p_command->'filters'->'advanced'->'groups','[]')) g,
   LATERAL jsonb_array_elements(g->'rules') rule WHERE left(rule->>'field',7)='custom:' LOOP
   SELECT data INTO def FROM crm_custom_catalog WHERE location_id=p_location AND kind='definition'
    AND id::text=substr(r->>'field',8) AND data->>'scope'='contact' AND data->'archived'='false';
   IF def IS NULL THEN RAISE EXCEPTION 'Custom filter definition missing or archived in this location'; END IF;
   t:=def->>'type'; op:=r->>'op';
   IF (t='number' AND op NOT IN ('eq','ne','lte','gt')) OR (t='date' AND op NOT IN ('eq','ne','before','after'))
    OR (t IN ('boolean','single_select') AND op NOT IN ('eq','ne'))
    OR (t NOT IN ('number','date','boolean','single_select') AND op NOT IN ('eq','ne','contains')) THEN RAISE EXCEPTION 'Unsupported typed comparison'; END IF;
   operand:=CASE WHEN t='number' THEN to_jsonb((r->>'value')::numeric)
     WHEN t='boolean' THEN CASE WHEN r->>'value' IN ('true','false') THEN (r->>'value')::jsonb ELSE NULL END
     WHEN t='multi_select' THEN jsonb_build_array(r->>'value') ELSE r->'value' END;
   PERFORM crm_custom_validate(def,operand);
  END LOOP;
 END IF;
 PERFORM crm_contacts_execute_before_custom(p_location,p_command);
 RETURN crm_contacts_snapshot(p_location);
END $$;
REVOKE ALL ON FUNCTION crm_contacts_snapshot_before_custom(uuid),crm_contacts_execute_before_custom(uuid,jsonb),
 crm_contacts_validate_filters_before_custom(jsonb),crm_contacts_validate_filters(jsonb) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION crm_contacts_snapshot(uuid),crm_contacts_execute(uuid,jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION crm_contacts_snapshot(uuid),crm_contacts_execute(uuid,jsonb) TO authenticated;

-- Defense in depth for the normal-channel outbox: never let unresolved
-- tokens reach provider dispatch, including callers bypassing the web editor.
CREATE OR REPLACE FUNCTION crm_custom_outbound_wording() RETURNS trigger
LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
BEGIN
 IF NEW.status<>'received' AND (NEW.body||COALESCE(NEW.subject,'')) ~ '\{\{|\}\}'
 THEN RAISE EXCEPTION 'Unresolved merge references block sending'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION crm_custom_outbound_wording() FROM PUBLIC,anon,authenticated;
DO $$ BEGIN
 IF to_regclass('public.crm_messaging_attempts') IS NOT NULL THEN
  DROP TRIGGER IF EXISTS crm_custom_outbound_wording ON crm_messaging_attempts;
  CREATE TRIGGER crm_custom_outbound_wording BEFORE INSERT OR UPDATE ON crm_messaging_attempts
   FOR EACH ROW EXECUTE FUNCTION crm_custom_outbound_wording();
 END IF;
END $$;
COMMIT;
