-- Prepared for explicit target approval; staging applies only to private fixtures.
BEGIN;
CREATE TABLE IF NOT EXISTS public.crm_channel_connections (
 location_id uuid PRIMARY KEY REFERENCES crm_locations(location_id),
 tenant_id uuid NOT NULL REFERENCES tenants(id),
 revision integer NOT NULL DEFAULT 1 CHECK(revision>0),
 info jsonb NOT NULL CHECK(jsonb_typeof(info)='object'),
 encrypted_credential text NOT NULL,
 updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE crm_channel_connections ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON crm_channel_connections FROM PUBLIC,anon,authenticated;
GRANT ALL ON crm_channel_connections TO service_role;

CREATE OR REPLACE FUNCTION public.crm_connection_operators(p_location uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE result jsonb;
BEGIN
 IF NOT crm_suite_manager(p_location) THEN RAISE EXCEPTION 'Connection manager permission required'; END IF;
 SELECT COALESCE(jsonb_agg(jsonb_build_object('id',u.id,
  'name',COALESCE(NULLIF(concat_ws(' ',c.first_name,c.last_name),''),NULLIF(u.raw_user_meta_data->>'full_name',''),'Authorized location staff'),
  'role',COALESCE(o.access_role,'tenant administrator')) ORDER BY u.id),'[]') INTO result
 FROM auth.users u JOIN staff_locations g ON g.user_id=u.id AND g.location_id=p_location
 LEFT JOIN crm_operators o ON o.user_id=u.id AND o.location_id=p_location
 LEFT JOIN coaches c ON c.user_id=u.id AND c.tenant_id=(auth.jwt()->>'tenant_id')::uuid
 WHERE crm_pilot_operator_allowed(u.id,(auth.jwt()->>'tenant_id')::uuid,p_location);
 RETURN result;
END; $$;
REVOKE ALL ON FUNCTION crm_connection_operators(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION crm_connection_operators(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.crm_connection_setup(p_location uuid,p_binding jsonb,p_config jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE l crm_locations%ROWTYPE; numbers text[]; operator uuid; handset text; policy jsonb;
BEGIN
 IF NOT crm_suite_manager(p_location) THEN RAISE EXCEPTION 'Connection manager permission required'; END IF;
 -- Match the booking/CRM command lock order before locking the location row.
 SELECT * INTO l FROM crm_locations WHERE location_id=p_location;
 PERFORM pg_advisory_xact_lock(hashtextextended('booking:'||l.tenant_id::text,0));
 PERFORM pg_advisory_xact_lock(hashtextextended('crm:'||p_location::text,0));
 SELECT * INTO l FROM crm_locations WHERE location_id=p_location FOR UPDATE;
 operator:=(p_config->>'operator_id')::uuid; handset:=p_config->>'staff_handset'; policy:=p_config->'policy';
 SELECT array_agg(DISTINCT value) INTO numbers FROM jsonb_array_elements_text(p_config->'approved_numbers');
 IF NOT crm_pilot_operator_allowed(operator,l.tenant_id,p_location) THEN RAISE EXCEPTION 'Select an eligible location operator'; END IF;
 IF COALESCE(p_binding->>'account_sid','')!~'^AC[0-9a-fA-F]{32}$'
 OR COALESCE(p_binding->>'sender','')!~'^\+[1-9][0-9]{7,14}$'
 OR COALESCE(p_binding->>'webhook_url','')!~'^https://'
 OR NULLIF(p_config->>'approval','') IS NULL OR NULLIF(policy->>'approval','') IS NULL
 OR COALESCE((policy->>'start_hour')::int,-1) NOT BETWEEN 0 AND 23
 OR COALESCE((policy->>'end_hour')::int,-1) NOT BETWEEN 1 AND 24
 OR (policy->>'start_hour')::int >= (policy->>'end_hour')::int
 OR COALESCE((policy->>'daily_cap')::int,0) NOT BETWEEN 1 AND 100
 OR COALESCE(cardinality(numbers),0) NOT BETWEEN 3 AND 20
 OR NOT COALESCE((p_binding->>'sender')=ANY(numbers),false)
 OR NOT COALESCE(handset=ANY(numbers),false) OR handset=p_binding->>'sender'
 OR EXISTS(SELECT 1 FROM unnest(numbers) n WHERE n IS NULL OR n!~'^\+[1-9][0-9]{7,14}$')
 THEN RAISE EXCEPTION 'Approved sender, distinct staff handsets, policy and consent evidence required'; END IF;
 IF EXISTS(SELECT 1 FROM crm_pilot_attempts a JOIN crm_outbox o ON o.id=a.outbox_id
  WHERE a.location_id=p_location AND (a.phase='attempting' OR o.status='unknown'))
 THEN RAISE EXCEPTION 'Reconcile uncertain dispatch attempts before changing a connection'; END IF;
 UPDATE crm_locations SET sender=p_binding->>'sender',account_sid=p_binding->>'account_sid',
  credential_ref='CRM_TWILIO_VAULT',webhook_url=p_binding->>'webhook_url',
  dispatch_policy=policy,callback_owner=operator,connection='rehearsal' WHERE location_id=p_location;
 INSERT INTO crm_pilot_config(location_id,operator_id,staff_handset,approved_numbers,approval,updated_by)
 VALUES(p_location,operator,handset,numbers,left(p_config->>'approval',2000),auth.uid())
 ON CONFLICT(location_id) DO UPDATE SET operator_id=EXCLUDED.operator_id,staff_handset=EXCLUDED.staff_handset,
  approved_numbers=EXCLUDED.approved_numbers,approval=EXCLUDED.approval,active=false,paused=true,
  revision=crm_pilot_config.revision+1,updated_at=now(),updated_by=auth.uid();
 INSERT INTO crm_activity(tenant_id,location_id,actor,kind,evidence)
 VALUES(l.tenant_id,p_location,auth.uid(),'connection configured',jsonb_build_object('provider','twilio','paused',true));
 RETURN crm_pilot_status(p_location);
END; $$;
REVOKE ALL ON FUNCTION crm_connection_setup(uuid,jsonb,jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION crm_connection_setup(uuid,jsonb,jsonb) TO authenticated;
CREATE OR REPLACE FUNCTION public.crm_connection_setup_version() RETURNS integer
LANGUAGE sql IMMUTABLE SET search_path=public,pg_temp AS $$ SELECT 1; $$;
COMMIT;
