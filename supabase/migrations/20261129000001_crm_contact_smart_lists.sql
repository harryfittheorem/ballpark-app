-- Staging Contacts extension. Manual labels never emit workflow events or queue outreach.
BEGIN;
ALTER TABLE crm_contact_lists ADD COLUMN scope text NOT NULL DEFAULT 'private'
 CHECK(scope IN ('private','location'));
DROP INDEX crm_contact_list_name;
CREATE UNIQUE INDEX crm_contact_list_private_name ON crm_contact_lists(location_id,user_id,lower(trim(name))) WHERE scope='private';
CREATE UNIQUE INDEX crm_contact_list_shared_name ON crm_contact_lists(location_id,lower(trim(name))) WHERE scope='location';
DROP POLICY crm_contact_list_self ON crm_contact_lists;
CREATE POLICY crm_contact_list_read ON crm_contact_lists FOR SELECT TO authenticated
 USING((user_id=auth.uid() OR scope='location') AND crm_can_access(tenant_id,location_id));

ALTER FUNCTION crm_contacts_snapshot(uuid) RENAME TO crm_contacts_snapshot_base;
ALTER FUNCTION crm_contacts_execute(uuid,jsonb) RENAME TO crm_contacts_execute_base;
REVOKE ALL ON FUNCTION crm_contacts_snapshot_base(uuid),crm_contacts_execute_base(uuid,jsonb) FROM PUBLIC,anon,authenticated;

CREATE FUNCTION crm_contacts_timestamp(value text) RETURNS timestamptz
LANGUAGE plpgsql IMMUTABLE SET search_path=public,pg_temp AS $$
BEGIN
 IF value IS NULL OR value !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T' THEN RETURN NULL; END IF;
 RETURN value::timestamptz;
EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow THEN RETURN NULL;
END; $$;

CREATE FUNCTION crm_contacts_tag_target(p_location uuid,c jsonb,p_scope text,p_kid uuid DEFAULT NULL) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE result uuid;
BEGIN
 IF p_scope='family' THEN result:=(c->>'family_id')::uuid;
 ELSIF p_scope='athlete' THEN
  SELECT (a->>'id')::uuid INTO result FROM jsonb_array_elements(c->'athletes') a WHERE a->>'id'=p_kid::text;
 ELSIF p_scope='adult' THEN
  IF c->>'family_id' IS NOT NULL THEN
   SELECT parent_user_id INTO result FROM families WHERE id=(c->>'family_id')::uuid;
  END IF;
  IF result IS NULL THEN SELECT (o->>'thread_id')::uuid INTO result FROM jsonb_array_elements(c->'opportunities') o ORDER BY o->>'thread_id' LIMIT 1; END IF;
 END IF;
 RETURN result;
END; $$;

CREATE FUNCTION crm_contacts_validate_filters(f jsonb) RETURNS void
LANGUAGE plpgsql IMMUTABLE SET search_path=public,pg_temp AS $$
DECLARE a jsonb:=f->'advanced'; g jsonb; r jsonb; field text; op text; value text; item jsonb;
BEGIN
 IF jsonb_typeof(f) IS DISTINCT FROM 'object' OR EXISTS(
  SELECT 1 FROM jsonb_each(f) e WHERE e.key NOT IN ('segment','owner','source','stage','plan','query','sort','advanced')
  OR (e.key<>'advanced' AND (jsonb_typeof(e.value)<>'string' OR length(e.value#>>'{}')>200)))
  OR COALESCE(f->>'segment','all') NOT IN ('all','lead','paying','autopay','package','former','review')
  OR COALESCE(f->>'sort','recent') NOT IN ('recent','name','owner') THEN RAISE EXCEPTION 'Invalid contact filters'; END IF;
 IF a IS NULL THEN RETURN; END IF;
 IF jsonb_typeof(a) IS DISTINCT FROM 'object' OR a->'version' IS DISTINCT FROM '1'::jsonb
  OR COALESCE(a->>'join','') NOT IN ('AND','OR') OR COALESCE(a->>'tagScope','') NOT IN ('contact','athlete')
  OR COALESCE(a->>'tagMode','') NOT IN ('any','all','none')
  OR jsonb_typeof(a->'groups') IS DISTINCT FROM 'array' OR jsonb_array_length(a->'groups')>4
  OR jsonb_typeof(a->'tagIds') IS DISTINCT FROM 'array' OR jsonb_array_length(a->'tagIds')>20
  OR EXISTS(SELECT 1 FROM jsonb_object_keys(a) k WHERE k NOT IN ('version','join','groups','tagScope','tagMode','tagIds'))
  THEN RAISE EXCEPTION 'Invalid advanced contact filters'; END IF;
 FOR item IN SELECT * FROM jsonb_array_elements(a->'tagIds') LOOP
  IF jsonb_typeof(item)<>'string' OR item#>>'{}' !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN RAISE EXCEPTION 'Invalid tag filter'; END IF;
 END LOOP;
 FOR g IN SELECT * FROM jsonb_array_elements(a->'groups') LOOP
  IF jsonb_typeof(g) IS DISTINCT FROM 'object' OR jsonb_typeof(g->'id') IS DISTINCT FROM 'string' OR COALESCE(length(g->>'id'),0) NOT BETWEEN 1 AND 80
   OR COALESCE(g->>'join','') NOT IN ('AND','OR') OR jsonb_typeof(g->'rules') IS DISTINCT FROM 'array'
   OR jsonb_array_length(g->'rules') NOT BETWEEN 1 AND 8
   OR EXISTS(SELECT 1 FROM jsonb_object_keys(g) k WHERE k NOT IN ('id','join','rules'))
   THEN RAISE EXCEPTION 'A rule group requires 1 to 8 conditions'; END IF;
  FOR r IN SELECT * FROM jsonb_array_elements(g->'rules') LOOP
   field:=r->>'field'; op:=r->>'op'; value:=r->>'value';
   IF jsonb_typeof(r) IS DISTINCT FROM 'object' OR jsonb_typeof(r->'id') IS DISTINCT FROM 'string' OR COALESCE(length(r->>'id'),0) NOT BETWEEN 1 AND 80
    OR COALESCE(field,'') NOT IN ('status','plan','remaining','expiry','stage','source','owner','name','permission','created','updated','activity')
    OR jsonb_typeof(r->'value') IS DISTINCT FROM 'string' OR length(trim(value)) NOT BETWEEN 1 AND 200
    OR EXISTS(SELECT 1 FROM jsonb_object_keys(r) k WHERE k NOT IN ('id','field','op','value'))
    THEN RAISE EXCEPTION 'Complete each advanced filter condition'; END IF;
   IF field IN ('expiry','created','updated','activity') THEN
    IF op IS NULL OR op NOT IN ('eq','before','after') OR value !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
     OR to_char(value::date,'YYYY-MM-DD')<>value THEN RAISE EXCEPTION 'A valid date and date comparison are required'; END IF;
   ELSIF field='remaining' THEN
    IF op IS NULL OR op NOT IN ('eq','ne','lte','gt') OR value !~ '^[0-9]{1,7}(\.[0-9]{1,2})?$'
     THEN RAISE EXCEPTION 'A nonnegative session count is required'; END IF;
   ELSIF op IS NULL OR op NOT IN ('eq','ne','contains') THEN RAISE EXCEPTION 'Invalid text comparison'; END IF;
  END LOOP;
 END LOOP;
END; $$;

CREATE FUNCTION crm_contacts_snapshot(p_location uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE s jsonb:=crm_contacts_snapshot_base(p_location); c jsonb; a jsonb; enriched jsonb:='[]'; athletes jsonb;
 tags jsonb; athlete_tags jsonb; catalog jsonb; family_target uuid; adult_target uuid; kid_target uuid;
 created timestamptz; changed timestamptz; activity timestamptz; manager boolean:=COALESCE(crm_suite_manager(p_location),false);
BEGIN
 SELECT COALESCE(jsonb_agg(jsonb_build_object('id',id,'name',data->>'name','entity',data->>'entity') ORDER BY lower(data->>'name')),'[]')
 INTO catalog FROM crm_suite_records WHERE location_id=p_location AND kind='tag'
  AND data->>'entity' IN ('family','adult','athlete') AND COALESCE(data->>'archived','false')<>'true';
 FOR c IN SELECT * FROM jsonb_array_elements(s->'contacts') LOOP
  family_target:=crm_contacts_tag_target(p_location,c,'family');
  adult_target:=crm_contacts_tag_target(p_location,c,'adult');
  SELECT min(t.created_at),greatest(max(t.created_at),max(crm_contacts_timestamp(e->>'at'))),
   max(crm_contacts_timestamp(e->>'at'))
  INTO created,changed,activity
  FROM crm_threads t LEFT JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(t.data->'events')='array' THEN t.data->'events' ELSE '[]'::jsonb END) e ON true
  WHERE t.location_id=p_location AND EXISTS(SELECT 1 FROM jsonb_array_elements(c->'opportunities') o WHERE o->>'thread_id'=t.id::text);
  -- Native creation timestamps are optional in the isolated schema. Unknown stays unknown.
  IF created IS NULL AND family_target IS NOT NULL THEN SELECT crm_contacts_timestamp(to_jsonb(f)->>'created_at') INTO created FROM families f WHERE id=family_target; END IF;
  changed:=greatest(changed,crm_contacts_timestamp(c->>'updated_at'));
  SELECT greatest(changed,max(log.created_at)) INTO changed FROM crm_actions log
   WHERE log.location_id=p_location AND (log.payload->>'contact_id'=c->>'id' OR EXISTS(
    SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(log.payload->'targets')='array' THEN log.payload->'targets' ELSE '[]'::jsonb END) target WHERE target->>'contact_id'=c->>'id'));
  SELECT greatest(activity,max(COALESCE(crm_contacts_timestamp(mail.data->>'received_at'),mail.created_at)))
   INTO activity FROM crm_suite_records mail WHERE mail.location_id=p_location AND mail.kind='email'
    AND EXISTS(SELECT 1 FROM jsonb_array_elements(c->'opportunities') o WHERE o->>'thread_id'=mail.data->>'thread_id');
  changed:=greatest(changed,activity);
  SELECT COALESCE(jsonb_agg(tag ORDER BY tag->>'name'),'[]') INTO tags FROM jsonb_array_elements(catalog) tag
  WHERE EXISTS(SELECT 1 FROM crm_suite_records x WHERE x.location_id=p_location AND x.kind='tagging'
   AND x.data->>'tag_id'=tag->>'id' AND COALESCE(x.data->>'removed','false')<>'true'
   AND ((tag->>'entity'='family' AND x.data->>'entity_type'='family' AND x.data->>'entity_id'=family_target::text)
    OR (tag->>'entity'='adult' AND x.data->>'entity_type'='adult' AND x.data->>'entity_id'=adult_target::text)));
  athletes:='[]';
  FOR a IN SELECT * FROM jsonb_array_elements(c->'athletes') LOOP
   kid_target:=(a->>'id')::uuid;
   SELECT COALESCE(jsonb_agg(tag ORDER BY tag->>'name'),'[]') INTO athlete_tags FROM (
    SELECT tag FROM jsonb_array_elements(catalog) tag WHERE tag->>'entity'='athlete'
    AND EXISTS(SELECT 1 FROM crm_suite_records x WHERE x.location_id=p_location AND x.kind='tagging'
     AND x.data->>'tag_id'=tag->>'id' AND x.data->>'entity_type'='athlete' AND x.data->>'entity_id'=kid_target::text
     AND COALESCE(x.data->>'removed','false')<>'true')) tagged;
   -- Keep each athlete's original membership projection, never a sibling's data.
   athletes:=athletes||jsonb_build_array(a||jsonb_build_object('tags',athlete_tags));
  END LOOP;
  enriched:=enriched||jsonb_build_array(c||jsonb_build_object('tags',tags,'athletes',athletes,'created_at',created,
   'tag_scopes',jsonb_build_object('family',family_target IS NOT NULL,'adult',adult_target IS NOT NULL),
   'updated_at',changed,'last_activity_at',activity,
   'sms_permission',CASE WHEN NOT EXISTS(SELECT 1 FROM jsonb_array_elements(c->'opportunities')) THEN 'unknown'
    WHEN NOT EXISTS(SELECT 1 FROM crm_threads t WHERE t.location_id=p_location
      AND EXISTS(SELECT 1 FROM jsonb_array_elements(c->'opportunities') o WHERE o->>'thread_id'=t.id::text)
      AND COALESCE(t.data->>'consent','false')<>'true') THEN 'recorded' ELSE 'not_recorded' END));
 END LOOP;
 RETURN s||jsonb_build_object('contacts',enriched,'tags',catalog,
  'permissions',jsonb_build_object('manage_tags',manager,'bulk_tags',manager,'share_lists',manager),
  'lists',COALESCE((SELECT jsonb_agg((to_jsonb(l)-'tenant_id'-'location_id'-'user_id')||
    jsonb_build_object('can_edit',l.user_id=auth.uid() OR l.scope='location' AND manager) ORDER BY lower(l.name))
   FROM crm_contact_lists l WHERE l.location_id=p_location AND (l.user_id=auth.uid() OR l.scope='location')),'[]'));
END; $$;

CREATE FUNCTION crm_contacts_execute(p_location uuid,p_command jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE s jsonb:=crm_contacts_snapshot(p_location); k text:=p_command->>'kind'; c jsonb; target jsonb; t crm_suite_records%ROWTYPE;
 existing crm_contact_lists%ROWTYPE; l crm_locations%ROWTYPE; prior crm_actions%ROWTYPE; entity uuid;
 v_scope text:=COALESCE(p_command->>'scope','private'); manager boolean:=COALESCE(crm_suite_manager(p_location),false);
 v_name text:=trim(p_command->>'name'); v_key text:=p_command->>'key'; f jsonb:=p_command->'filters';
BEGIN
 SELECT * INTO l FROM crm_locations WHERE location_id=p_location;
 PERFORM pg_advisory_xact_lock(hashtextextended('crm-contacts:'||p_location::text,0));
 IF k IN ('list_save','list_delete') THEN
  SELECT * INTO existing FROM crm_contact_lists WHERE id=(p_command->>'id')::uuid FOR UPDATE;
  IF existing.id IS NOT NULL AND (existing.location_id<>p_location OR NOT
   (existing.user_id=auth.uid() OR existing.scope='location' AND manager)) THEN RAISE EXCEPTION 'Saved list not authorized'; END IF;
  IF k='list_delete' THEN
   IF existing.id IS NOT NULL THEN
    IF existing.version IS DISTINCT FROM (p_command->>'version')::integer THEN RAISE EXCEPTION 'Saved list changed; refresh first'; END IF;
    DELETE FROM crm_contact_lists WHERE id=existing.id;
   END IF;
  ELSE
   IF v_scope NOT IN ('private','location') OR v_name IS NULL OR length(v_name) NOT BETWEEN 1 AND 80 THEN RAISE EXCEPTION 'A valid name and list visibility are required'; END IF;
   IF (v_scope='location' OR existing.scope='location') AND NOT manager THEN RAISE EXCEPTION 'Manager permission required for location-shared lists'; END IF;
   IF existing.id IS NOT NULL AND existing.user_id<>auth.uid() AND v_scope='private' THEN RAISE EXCEPTION 'Only the creator can make a shared list private'; END IF;
   PERFORM crm_contacts_validate_filters(f);
   IF EXISTS(SELECT 1 FROM jsonb_array_elements_text(COALESCE(f->'advanced'->'tagIds','[]')) tag_id
    WHERE NOT EXISTS(SELECT 1 FROM jsonb_array_elements(s->'tags') catalogue_tag WHERE catalogue_tag->>'id'=tag_id)) THEN RAISE EXCEPTION 'A filter tag is no longer available in this location'; END IF;
   IF existing.id IS NOT NULL THEN
    IF existing.name=v_name AND existing.filters=f AND existing.scope=v_scope THEN RETURN crm_contacts_snapshot(p_location); END IF;
    IF existing.version IS DISTINCT FROM (p_command->>'version')::integer THEN RAISE EXCEPTION 'Saved list changed; refresh first'; END IF;
    UPDATE crm_contact_lists SET name=v_name,filters=f,scope=v_scope,version=version+1,updated_at=now() WHERE id=existing.id;
   ELSE
    INSERT INTO crm_contact_lists(id,tenant_id,location_id,user_id,name,filters,scope)
    VALUES((p_command->>'id')::uuid,l.tenant_id,p_location,auth.uid(),v_name,f,v_scope);
   END IF;
  END IF;
 ELSIF k IN ('tag_define','tag_update') THEN
  IF COALESCE(length(v_key),0) NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION 'Stable tag action key required'; END IF;
  SELECT * INTO prior FROM crm_actions WHERE location_id=p_location AND crm_actions.key='contacts:'||v_key;
  IF FOUND THEN
   IF prior.actor<>auth.uid() OR prior.payload IS DISTINCT FROM p_command THEN RAISE EXCEPTION 'Tag action key reused'; END IF;
   RETURN crm_contacts_snapshot(p_location);
  END IF;
  IF k='tag_define' THEN
   IF NOT manager THEN RAISE EXCEPTION 'Manager permission required to create tags'; END IF;
   IF v_name IS NULL OR length(v_name) NOT BETWEEN 1 AND 80 OR COALESCE(p_command->>'entity','') NOT IN ('adult','family','athlete') THEN RAISE EXCEPTION 'Tag name and scope required'; END IF;
   IF EXISTS(SELECT 1 FROM crm_suite_records WHERE location_id=p_location AND kind='tag'
    AND external_key=lower(p_command->>'entity'||':'||v_name) AND data->>'archived'='true')
    THEN RAISE EXCEPTION 'This tag was archived; create a different tag or review it in Audiences'; END IF;
   PERFORM crm_suite_record(p_location,'tag',lower(p_command->>'entity'||':'||v_name),
    jsonb_build_object('name',v_name,'entity',p_command->>'entity','archived',false,'status','active'));
  ELSE
   IF jsonb_typeof(p_command->'targets') IS DISTINCT FROM 'array' OR jsonb_array_length(p_command->'targets') NOT BETWEEN 1 AND 100
    OR COALESCE(p_command->>'operation','') NOT IN ('add','remove') THEN RAISE EXCEPTION 'Choose 1 to 100 contacts and a tag action'; END IF;
   IF jsonb_array_length(p_command->'targets')>1 AND NOT manager THEN RAISE EXCEPTION 'Manager permission required for bulk tagging'; END IF;
   SELECT * INTO t FROM crm_suite_records WHERE location_id=p_location AND kind='tag' AND id=(p_command->>'tag_id')::uuid;
   IF t.id IS NULL OR COALESCE(t.data->>'archived','false')='true' OR t.data->>'entity' NOT IN ('adult','family','athlete') THEN RAISE EXCEPTION 'Tag is no longer available'; END IF;
   FOR target IN SELECT * FROM jsonb_array_elements(p_command->'targets') LOOP
    SELECT value INTO c FROM jsonb_array_elements(s->'contacts') WHERE value->>'id'=target->>'contact_id';
    IF c IS NULL THEN RAISE EXCEPTION 'Contact is not available in this location'; END IF;
    entity:=crm_contacts_tag_target(p_location,c,t.data->>'entity',(target->>'athlete_id')::uuid);
    IF entity IS NULL THEN RAISE EXCEPTION 'This tag scope does not match the selected contact or athlete'; END IF;
    PERFORM crm_suite_record(p_location,'tagging',t.id||':'||entity,jsonb_build_object(
     'tag_id',t.id,'entity_type',t.data->>'entity','entity_id',entity,'removed',p_command->>'operation'='remove',
     'reason','Manual Contacts label update; no workflow event emitted','actor',auth.uid(),'at',now()));
   END LOOP;
  END IF;
  INSERT INTO crm_actions(tenant_id,location_id,key,payload,actor) VALUES(l.tenant_id,p_location,'contacts:'||v_key,p_command,auth.uid());
 ELSIF k='filter_preview' THEN
  PERFORM crm_contacts_validate_filters(f);
 ELSE
  PERFORM crm_contacts_execute_base(p_location,p_command);
 END IF;
 RETURN crm_contacts_snapshot(p_location);
END; $$;
CREATE FUNCTION crm_contacts_smart_lists_version() RETURNS integer LANGUAGE sql IMMUTABLE AS $$ SELECT 1 $$;
REVOKE ALL ON FUNCTION crm_contacts_timestamp(text),crm_contacts_tag_target(uuid,jsonb,text,uuid),crm_contacts_validate_filters(jsonb) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION crm_contacts_snapshot(uuid),crm_contacts_execute(uuid,jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION crm_contacts_snapshot(uuid),crm_contacts_execute(uuid,jsonb) TO authenticated;
COMMIT;
