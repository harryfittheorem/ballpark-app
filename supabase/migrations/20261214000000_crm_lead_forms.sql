-- Additive CRM Embeddable Form Builder & Unified Lead Intake schema.
-- Creates crm_lead_forms and crm_lead_form_submissions with strict RLS,
-- location-scoped staff RPCs, public form lookup, and a reusable unified
-- intake RPC (designed for both Website Forms and Facebook Lead Ads).
BEGIN;

CREATE TABLE IF NOT EXISTS public.crm_lead_forms (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  location_id uuid NOT NULL REFERENCES public.crm_locations(location_id),
  name text NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 120),
  slug text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9][a-z0-9-]{1,79}$'),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'paused', 'archived')),
  template_key text NOT NULL DEFAULT 'blank' CHECK (length(template_key) <= 60),
  headline text NOT NULL DEFAULT '' CHECK (length(headline) <= 200),
  subheadline text NOT NULL DEFAULT '' CHECK (length(subheadline) <= 500),
  submit_label text NOT NULL DEFAULT 'Submit' CHECK (length(trim(submit_label)) BETWEEN 1 AND 80),
  fields jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(fields) = 'array'),
  styling jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(styling) = 'object'),
  post_submit jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(post_submit) = 'object'),
  routing jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(routing) = 'object'),
  version integer NOT NULL DEFAULT 1,
  created_by uuid REFERENCES auth.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS crm_lead_forms_location_idx
  ON public.crm_lead_forms(location_id, status, updated_at DESC);

CREATE TABLE IF NOT EXISTS public.crm_lead_form_submissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  location_id uuid NOT NULL REFERENCES public.crm_locations(location_id),
  form_id uuid REFERENCES public.crm_lead_forms(id) ON DELETE SET NULL,
  source_kind text NOT NULL DEFAULT 'website_form'
    CHECK (source_kind IN ('website_form', 'facebook_lead_ad', 'native_inquiry')),
  idempotency_key text NOT NULL CHECK (length(idempotency_key) BETWEEN 1 AND 180),
  status text NOT NULL DEFAULT 'committed'
    CHECK (status IN ('committed', 'deduped', 'held', 'rejected')),
  dedupe_action text NOT NULL DEFAULT 'created'
    CHECK (dedupe_action IN ('created', 'matched_phone', 'matched_email', 'duplicate_event')),
  contact_id text,
  thread_id uuid REFERENCES public.crm_threads(id) ON DELETE SET NULL,
  opportunity_id uuid,
  raw_payload jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(raw_payload) = 'object'),
  normalized_fields jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(normalized_fields) = 'object'),
  custom_values jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(custom_values) = 'object'),
  attribution jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(attribution) = 'object'),
  applied_tags jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(applied_tags) = 'array'),
  applied_stage text,
  ip_hash text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (location_id, source_kind, idempotency_key)
);

CREATE INDEX IF NOT EXISTS crm_lead_form_submissions_location_idx
  ON public.crm_lead_form_submissions(location_id, created_at DESC);
CREATE INDEX IF NOT EXISTS crm_lead_form_submissions_form_idx
  ON public.crm_lead_form_submissions(form_id, created_at DESC);

ALTER TABLE public.crm_lead_forms ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.crm_lead_form_submissions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.crm_lead_forms, public.crm_lead_form_submissions FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.crm_lead_forms, public.crm_lead_form_submissions TO service_role;

CREATE OR REPLACE FUNCTION public.crm_forms_snapshot(p_location uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_loc record;
  v_has_custom boolean := to_regclass('public.crm_custom_catalog') IS NOT NULL;
  v_has_sales boolean := to_regclass('public.crm_sales_pipelines') IS NOT NULL;
  v_has_calendars boolean := to_regclass('public.crm_lead_calendars') IS NOT NULL;
  v_forms jsonb := '[]'::jsonb;
  v_submissions jsonb := '[]'::jsonb;
  v_custom_defs jsonb := '[]'::jsonb;
  v_pipelines jsonb := '[]'::jsonb;
  v_stages jsonb := '[]'::jsonb;
  v_calendars jsonb := '[]'::jsonb;
  v_tags jsonb := '[]'::jsonb;
  v_workflows jsonb := '[]'::jsonb;
  v_owners jsonb := '[]'::jsonb;
  v_active_sources integer := 0;
  v_leads_30d integer := 0;
  v_deduped_30d integer := 0;
  v_booked_30d integer := 0;
BEGIN
  SELECT l.location_id, l.tenant_id, loc.name, l.timezone, t.slug AS tenant_slug
  INTO v_loc
  FROM public.crm_locations l
  JOIN public.locations loc ON loc.id = l.location_id
  JOIN public.tenants t ON t.id = l.tenant_id
  WHERE l.location_id = p_location;

  IF v_loc.location_id IS NULL OR NOT COALESCE(public.crm_can_access(v_loc.tenant_id, p_location), false) THEN
    RAISE EXCEPTION 'Location not authorized';
  END IF;

  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'id', f.id,
      'location_id', f.location_id,
      'name', f.name,
      'slug', f.slug,
      'status', f.status,
      'template_key', f.template_key,
      'headline', f.headline,
      'subheadline', f.subheadline,
      'submit_label', f.submit_label,
      'fields', f.fields,
      'styling', f.styling,
      'post_submit', f.post_submit,
      'routing', f.routing,
      'version', f.version,
      'created_at', f.created_at,
      'updated_at', f.updated_at,
      'leads_30d', COALESCE(stats.leads_30d, 0),
      'booked_30d', COALESCE(stats.booked_30d, 0),
      'last_submission_at', stats.last_submission_at
    ) ORDER BY f.updated_at DESC
  ), '[]'::jsonb)
  INTO v_forms
  FROM public.crm_lead_forms f
  LEFT JOIN LATERAL (
    SELECT
      count(*) FILTER (WHERE s.created_at >= now() - interval '30 days')::int AS leads_30d,
      count(*) FILTER (
        WHERE s.created_at >= now() - interval '30 days'
          AND t.data->'booking' IS NOT NULL
          AND t.data->'booking' <> 'null'::jsonb
      )::int AS booked_30d,
      max(s.created_at) AS last_submission_at
    FROM public.crm_lead_form_submissions s
    LEFT JOIN public.crm_threads t ON t.id = s.thread_id
    WHERE s.form_id = f.id
  ) stats ON true
  WHERE f.location_id = p_location AND f.status <> 'archived';

  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'id', s.id,
      'form_id', s.form_id,
      'form_name', COALESCE(f.name, 'Direct / External'),
      'form_slug', f.slug,
      'source_kind', s.source_kind,
      'status', s.status,
      'dedupe_action', s.dedupe_action,
      'contact_id', s.contact_id,
      'thread_id', s.thread_id,
      'opportunity_id', s.opportunity_id,
      'normalized_fields', s.normalized_fields,
      'custom_values', s.custom_values,
      'attribution', s.attribution,
      'applied_tags', s.applied_tags,
      'applied_stage', s.applied_stage,
      'created_at', s.created_at
    ) ORDER BY s.created_at DESC
  ), '[]'::jsonb)
  INTO v_submissions
  FROM (
    SELECT * FROM public.crm_lead_form_submissions
    WHERE location_id = p_location
    ORDER BY created_at DESC
    LIMIT 200
  ) s
  LEFT JOIN public.crm_lead_forms f ON f.id = s.form_id;

  SELECT count(*)::int INTO v_active_sources
  FROM public.crm_lead_forms
  WHERE location_id = p_location AND status = 'published';

  SELECT
    count(*)::int,
    count(*) FILTER (WHERE s.dedupe_action IN ('matched_phone', 'matched_email'))::int,
    count(*) FILTER (WHERE t.data->'booking' IS NOT NULL AND t.data->'booking' <> 'null'::jsonb)::int
  INTO v_leads_30d, v_deduped_30d, v_booked_30d
  FROM public.crm_lead_form_submissions s
  LEFT JOIN public.crm_threads t ON t.id = s.thread_id
  WHERE s.location_id = p_location AND s.created_at >= now() - interval '30 days';

  IF v_has_custom THEN
    EXECUTE $q$
      SELECT COALESCE(jsonb_agg(
        data || jsonb_build_object('id', id, 'version', version)
        ORDER BY (data->>'order')::int, data->>'label'
      ), '[]'::jsonb)
      FROM public.crm_custom_catalog
      WHERE location_id = $1 AND kind = 'definition'
        AND COALESCE((data->>'archived')::boolean, false) = false
        AND data->>'scope' IN ('contact', 'opportunity')
    $q$ INTO v_custom_defs USING p_location;
  END IF;

  IF v_has_sales THEN
    EXECUTE $q$
      SELECT COALESCE(jsonb_agg(
        jsonb_build_object('id', id, 'name', name, 'position', position, 'is_default', is_default)
        ORDER BY position, name
      ), '[]'::jsonb)
      FROM public.crm_sales_pipelines
      WHERE location_id = $1 AND NOT archived
    $q$ INTO v_pipelines USING p_location;

    EXECUTE $q$
      SELECT COALESCE(jsonb_agg(
        jsonb_build_object('id', id, 'pipeline_id', pipeline_id, 'name', name, 'position', position, 'semantic', semantic)
        ORDER BY position, name
      ), '[]'::jsonb)
      FROM public.crm_sales_stages
      WHERE location_id = $1 AND NOT archived
    $q$ INTO v_stages USING p_location;
  END IF;

  IF v_has_calendars THEN
    EXECUTE $q$
      SELECT COALESCE(jsonb_agg(
        jsonb_build_object(
          'id', id,
          'slug', slug,
          'name', COALESCE(data->>'name', slug),
          'enabled', COALESCE((data->>'enabled')::boolean, true)
        ) ORDER BY updated_at DESC
      ), '[]'::jsonb)
      FROM public.crm_lead_calendars
      WHERE location_id = $1
    $q$ INTO v_calendars USING p_location;
  END IF;

  SELECT COALESCE(jsonb_agg(
    jsonb_build_object('id', id, 'name', COALESCE(data->>'name', external_key))
    ORDER BY COALESCE(data->>'name', external_key)
  ), '[]'::jsonb)
  INTO v_tags
  FROM public.crm_suite_records
  WHERE location_id = p_location AND kind = 'tag';

  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'id', id,
      'name', COALESCE(data->>'name', 'Workflow'),
      'status', COALESCE(data->>'status', 'draft'),
      'trigger', COALESCE(data->>'trigger', 'lead_created')
    ) ORDER BY updated_at DESC
  ), '[]'::jsonb)
  INTO v_workflows
  FROM public.crm_suite_records
  WHERE location_id = p_location AND kind = 'workflow';

  SELECT COALESCE(jsonb_agg(DISTINCT jsonb_build_object(
    'id', sl.user_id,
    'name', COALESCE(
      NULLIF(trim(COALESCE(u.raw_user_meta_data->>'full_name', '')), ''),
      NULLIF(trim(COALESCE(u.raw_user_meta_data->>'name', '')), ''),
      split_part(COALESCE(u.email, sl.user_id::text), '@', 1)
    )
  )), '[]'::jsonb)
  INTO v_owners
  FROM public.staff_locations sl
  JOIN auth.users u ON u.id = sl.user_id
  WHERE sl.location_id = p_location;

  RETURN jsonb_build_object(
    'manage', COALESCE(public.crm_suite_manager(p_location), false),
    'location', jsonb_build_object(
      'id', v_loc.location_id,
      'name', v_loc.name,
      'timezone', v_loc.timezone,
      'tenant_slug', v_loc.tenant_slug
    ),
    'forms', v_forms,
    'submissions', v_submissions,
    'metrics', jsonb_build_object(
      'active_sources', v_active_sources,
      'total_forms', jsonb_array_length(v_forms),
      'leads_30d', v_leads_30d,
      'dedupe_rate', CASE WHEN v_leads_30d > 0 THEN round((v_deduped_30d::numeric / v_leads_30d::numeric) * 100, 1) ELSE 100.0 END,
      'booking_conversion_pct', CASE WHEN v_leads_30d > 0 THEN round((v_booked_30d::numeric / v_leads_30d::numeric) * 100, 1) ELSE 0.0 END
    ),
    'custom_definitions', v_custom_defs,
    'pipelines', v_pipelines,
    'stages', v_stages,
    'calendars', v_calendars,
    'tags', v_tags,
    'workflows', v_workflows,
    'owners', v_owners
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.crm_forms_execute(p_location uuid, p_command jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_loc public.crm_locations%ROWTYPE;
  v_kind text := p_command->>'kind';
  v_form public.crm_lead_forms%ROWTYPE;
  v_id uuid;
  v_slug text;
  v_status text;
  v_name text;
  v_base_slug text;
  v_suffix integer := 2;
BEGIN
  SELECT * INTO v_loc FROM public.crm_locations WHERE location_id = p_location;
  IF v_loc.location_id IS NULL OR NOT COALESCE(public.crm_can_access(v_loc.tenant_id, p_location), false) THEN
    RAISE EXCEPTION 'Location not authorized';
  END IF;
  IF NOT COALESCE(public.crm_suite_manager(p_location), false) THEN
    RAISE EXCEPTION 'Manager permission required to manage lead forms';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('crm-forms:' || p_location::text, 0));

  IF v_kind = 'save_form' THEN
    v_id := NULLIF(p_command->>'id', '')::uuid;
    v_name := trim(COALESCE(p_command->>'name', ''));
    v_slug := lower(trim(COALESCE(p_command->>'slug', '')));
    v_status := COALESCE(NULLIF(p_command->>'status', ''), 'draft');

    IF length(v_name) NOT BETWEEN 1 AND 120 THEN
      RAISE EXCEPTION 'Form name must be 1 to 120 characters';
    END IF;
    IF v_slug !~ '^[a-z0-9][a-z0-9-]{1,79}$' THEN
      RAISE EXCEPTION 'Form slug must use lowercase letters, numbers, and hyphens (2-80 chars)';
    END IF;
    IF v_status NOT IN ('draft', 'published', 'paused', 'archived') THEN
      RAISE EXCEPTION 'Invalid form status';
    END IF;
    IF jsonb_typeof(COALESCE(p_command->'fields', '[]'::jsonb)) <> 'array' THEN
      RAISE EXCEPTION 'Form fields must be an array';
    END IF;

    IF v_id IS NOT NULL THEN
      SELECT * INTO v_form FROM public.crm_lead_forms WHERE id = v_id AND location_id = p_location;
      IF v_form.id IS NULL THEN
        RAISE EXCEPTION 'Form not found in this location';
      END IF;
      IF p_command ? 'version' AND v_form.version IS DISTINCT FROM (p_command->>'version')::int THEN
        RAISE EXCEPTION 'Form changed in another session; refresh before saving';
      END IF;
      UPDATE public.crm_lead_forms
      SET
        name = v_name,
        slug = v_slug,
        status = v_status,
        template_key = COALESCE(NULLIF(p_command->>'template_key', ''), template_key),
        headline = left(COALESCE(p_command->>'headline', ''), 200),
        subheadline = left(COALESCE(p_command->>'subheadline', ''), 500),
        submit_label = left(COALESCE(NULLIF(trim(p_command->>'submit_label'), ''), 'Submit'), 80),
        fields = COALESCE(p_command->'fields', '[]'::jsonb),
        styling = COALESCE(p_command->'styling', '{}'::jsonb),
        post_submit = COALESCE(p_command->'post_submit', '{}'::jsonb),
        routing = COALESCE(p_command->'routing', '{}'::jsonb),
        version = version + 1,
        updated_at = now()
      WHERE id = v_id AND location_id = p_location;
    ELSE
      INSERT INTO public.crm_lead_forms (
        tenant_id, location_id, name, slug, status, template_key,
        headline, subheadline, submit_label, fields, styling, post_submit, routing, created_by
      ) VALUES (
        v_loc.tenant_id, p_location, v_name, v_slug, v_status,
        COALESCE(NULLIF(p_command->>'template_key', ''), 'blank'),
        left(COALESCE(p_command->>'headline', ''), 200),
        left(COALESCE(p_command->>'subheadline', ''), 500),
        left(COALESCE(NULLIF(trim(p_command->>'submit_label'), ''), 'Submit'), 80),
        COALESCE(p_command->'fields', '[]'::jsonb),
        COALESCE(p_command->'styling', '{}'::jsonb),
        COALESCE(p_command->'post_submit', '{}'::jsonb),
        COALESCE(p_command->'routing', '{}'::jsonb),
        auth.uid()
      ) RETURNING id INTO v_id;
    END IF;

    RETURN public.crm_forms_snapshot(p_location) || jsonb_build_object('saved_form_id', v_id);

  ELSIF v_kind = 'set_status' THEN
    v_id := (p_command->>'id')::uuid;
    v_status := p_command->>'status';
    IF v_status NOT IN ('draft', 'published', 'paused', 'archived') THEN
      RAISE EXCEPTION 'Invalid form status';
    END IF;
    UPDATE public.crm_lead_forms
    SET status = v_status, version = version + 1, updated_at = now()
    WHERE id = v_id AND location_id = p_location;
    IF NOT FOUND THEN RAISE EXCEPTION 'Form not found in this location'; END IF;
    RETURN public.crm_forms_snapshot(p_location);

  ELSIF v_kind = 'duplicate_form' THEN
    v_id := (p_command->>'id')::uuid;
    SELECT * INTO v_form FROM public.crm_lead_forms WHERE id = v_id AND location_id = p_location;
    IF v_form.id IS NULL THEN RAISE EXCEPTION 'Form not found in this location'; END IF;
    v_base_slug := left(v_form.slug, 68) || '-copy';
    v_slug := v_base_slug;
    WHILE EXISTS (SELECT 1 FROM public.crm_lead_forms WHERE slug = v_slug) LOOP
      v_slug := left(v_base_slug, 64) || '-' || v_suffix::text;
      v_suffix := v_suffix + 1;
    END LOOP;
    INSERT INTO public.crm_lead_forms (
      tenant_id, location_id, name, slug, status, template_key,
      headline, subheadline, submit_label, fields, styling, post_submit, routing, created_by
    ) VALUES (
      v_loc.tenant_id, p_location, left(v_form.name || ' (Copy)', 120), v_slug, 'draft', v_form.template_key,
      v_form.headline, v_form.subheadline, v_form.submit_label, v_form.fields, v_form.styling, v_form.post_submit, v_form.routing, auth.uid()
    ) RETURNING id INTO v_id;
    RETURN public.crm_forms_snapshot(p_location) || jsonb_build_object('saved_form_id', v_id);

  ELSIF v_kind = 'delete_form' THEN
    v_id := (p_command->>'id')::uuid;
    UPDATE public.crm_lead_forms
    SET status = 'archived', version = version + 1, updated_at = now()
    WHERE id = v_id AND location_id = p_location;
    IF NOT FOUND THEN RAISE EXCEPTION 'Form not found in this location'; END IF;
    RETURN public.crm_forms_snapshot(p_location);

  ELSE
    RAISE EXCEPTION 'Unsupported lead forms action';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.crm_public_form_by_slug(p_slug text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_form public.crm_lead_forms%ROWTYPE;
  v_loc record;
  v_custom_defs jsonb := '[]'::jsonb;
  v_has_custom boolean := to_regclass('public.crm_custom_catalog') IS NOT NULL;
BEGIN
  IF COALESCE(p_slug, '') !~ '^[a-z0-9][a-z0-9-]{1,79}$' THEN
    RETURN NULL;
  END IF;

  SELECT * INTO v_form
  FROM public.crm_lead_forms
  WHERE slug = p_slug AND status = 'published';

  IF v_form.id IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT
    loc.name,
    l.timezone,
    t.slug AS tenant_slug,
    COALESCE(
      to_jsonb(t)->>'name',
      to_jsonb(t)->>'business_name',
      initcap(replace(COALESCE(t.slug, ''), '-', ' ')),
      loc.name
    ) AS tenant_name
  INTO v_loc
  FROM public.crm_locations l
  JOIN public.locations loc ON loc.id = l.location_id
  JOIN public.tenants t ON t.id = l.tenant_id
  WHERE l.location_id = v_form.location_id;

  IF v_has_custom THEN
    EXECUTE $q$
      SELECT COALESCE(jsonb_agg(
        data || jsonb_build_object('id', id, 'version', version)
        ORDER BY (data->>'order')::int, data->>'label'
      ), '[]'::jsonb)
      FROM public.crm_custom_catalog
      WHERE location_id = $1 AND kind = 'definition'
        AND COALESCE((data->>'archived')::boolean, false) = false
        AND data->>'scope' IN ('contact', 'opportunity')
    $q$ INTO v_custom_defs USING v_form.location_id;
  END IF;

  RETURN jsonb_build_object(
    'id', v_form.id,
    'location_id', v_form.location_id,
    'tenant_id', v_form.tenant_id,
    'name', v_form.name,
    'slug', v_form.slug,
    'status', v_form.status,
    'headline', v_form.headline,
    'subheadline', v_form.subheadline,
    'submit_label', v_form.submit_label,
    'fields', v_form.fields,
    'styling', v_form.styling,
    'post_submit', v_form.post_submit,
    'routing', v_form.routing,
    'location_name', v_loc.name,
    'timezone', v_loc.timezone,
    'tenant_slug', v_loc.tenant_slug,
    'tenant_name', v_loc.tenant_name,
    'custom_definitions', v_custom_defs
  );
END;
$$;

-- Unified server-side lead intake RPC. Reusable by Website Forms and Facebook Lead Ads.
CREATE OR REPLACE FUNCTION public.crm_lead_intake_commit(p_location uuid, p_input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_loc public.crm_locations%ROWTYPE;
  v_source_kind text := COALESCE(NULLIF(p_input->>'source_kind', ''), 'website_form');
  v_idem text := trim(COALESCE(p_input->>'idempotency_key', ''));
  v_form_id uuid := NULLIF(p_input->>'form_id', '')::uuid;
  v_existing public.crm_lead_form_submissions%ROWTYPE;
  v_norm jsonb := COALESCE(p_input->'normalized_fields', '{}'::jsonb);
  v_custom jsonb := COALESCE(p_input->'custom_values', '{}'::jsonb);
  v_attr jsonb := COALESCE(p_input->'attribution', '{}'::jsonb);
  v_routing jsonb := COALESCE(p_input->'routing', '{}'::jsonb);
  v_phone text := trim(COALESCE(v_norm->>'phone', ''));
  v_email text := lower(trim(COALESCE(v_norm->>'email', '')));
  v_adult text := COALESCE(NULLIF(trim(COALESCE(v_norm->>'adult_name', '')), ''), 'Website Lead');
  v_athlete text := COALESCE(NULLIF(trim(COALESCE(v_norm->>'athlete_name', '')), ''), 'Athlete TBD');
  v_age integer := CASE WHEN COALESCE(v_norm->>'age', '') ~ '^\d{1,3}$' THEN (v_norm->>'age')::int ELSE 12 END;
  v_program text := left(COALESCE(NULLIF(trim(COALESCE(v_norm->>'program', '')), ''), NULLIF(trim(COALESCE(v_routing->>'program_default', '')), ''), 'Evaluation'), 100);
  v_notes text := left(COALESCE(v_norm->>'notes', ''), 2000);
  v_source_label text := left(COALESCE(NULLIF(trim(COALESCE(v_routing->>'source_label', '')), ''), v_source_kind), 80);
  v_stage_name text := COALESCE(NULLIF(trim(COALESCE(v_routing->>'stage_name', '')), ''), 'New inquiry');
  v_owner_id uuid := NULLIF(v_routing->>'owner_id', '')::uuid;
  v_pipeline_id uuid := NULLIF(v_routing->>'pipeline_id', '')::uuid;
  v_stage_id uuid := NULLIF(v_routing->>'stage_id', '')::uuid;
  v_workflow_id uuid := NULLIF(v_routing->>'workflow_id', '')::uuid;
  v_tid uuid;
  v_dedupe_action text := 'created';
  v_status text := 'committed';
  v_contact_id text;
  v_opp_id uuid;
  v_sub_id uuid;
  v_tag_name text;
  v_tag_id uuid;
  v_applied_tags jsonb := '[]'::jsonb;
  v_custom_key text;
  v_custom_val jsonb;
  v_def_scope text;
  v_has_custom boolean := to_regclass('public.crm_custom_catalog') IS NOT NULL;
  v_has_sales boolean := to_regclass('public.crm_sales_opportunities') IS NOT NULL;
  v_event_body text;
  v_next_rev bigint;
BEGIN
  IF auth.jwt()->>'role' IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Verified intake service required';
  END IF;
  IF v_source_kind NOT IN ('website_form', 'facebook_lead_ad', 'native_inquiry') THEN
    RAISE EXCEPTION 'Unsupported source kind';
  END IF;
  IF length(v_idem) NOT BETWEEN 1 AND 180 THEN
    RAISE EXCEPTION 'Stable idempotency key required';
  END IF;

  SELECT * INTO v_loc FROM public.crm_locations WHERE location_id = p_location;
  IF v_loc.location_id IS NULL THEN
    RAISE EXCEPTION 'Location not available';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('crm:' || p_location::text, 0));
  PERFORM pg_advisory_xact_lock(hashtextextended('crm-intake:' || p_location::text || ':' || v_source_kind || ':' || v_idem, 0));

  SELECT * INTO v_existing
  FROM public.crm_lead_form_submissions
  WHERE location_id = p_location AND source_kind = v_source_kind AND idempotency_key = v_idem;

  IF v_existing.id IS NOT NULL THEN
    RETURN jsonb_build_object(
      'committed', true,
      'duplicate', true,
      'submission_id', v_existing.id,
      'thread_id', v_existing.thread_id,
      'contact_id', v_existing.contact_id,
      'opportunity_id', v_existing.opportunity_id,
      'dedupe_action', 'duplicate_event',
      'applied_tags', v_existing.applied_tags,
      'applied_stage', v_existing.applied_stage
    );
  END IF;

  -- Deduplicate by normalized E.164 phone first, then by case-insensitive email within the location.
  IF v_phone <> '' THEN
    SELECT id INTO v_tid
    FROM public.crm_threads
    WHERE location_id = p_location AND phone = v_phone
    ORDER BY created_at DESC NULLS LAST
    LIMIT 1;
    IF v_tid IS NOT NULL THEN
      v_dedupe_action := 'matched_phone';
      v_status := 'deduped';
    END IF;
  END IF;

  IF v_tid IS NULL AND v_email <> '' THEN
    SELECT id INTO v_tid
    FROM public.crm_threads
    WHERE location_id = p_location AND lower(COALESCE(data->>'email', '')) = v_email
    ORDER BY created_at DESC NULLS LAST
    LIMIT 1;
    IF v_tid IS NOT NULL THEN
      v_dedupe_action := 'matched_email';
      v_status := 'deduped';
    END IF;
  END IF;

  v_event_body := 'Lead captured via ' || v_source_label
    || CASE WHEN v_program <> '' THEN ' (' || v_program || ')' ELSE '' END
    || CASE WHEN v_notes <> '' THEN ': ' || left(v_notes, 240) ELSE '' END;

  IF v_tid IS NOT NULL THEN
    -- Enrich existing contact/thread without overriding DND/STOP hold or wiping existing data.
    UPDATE public.crm_threads
    SET data = data
      || jsonb_build_object(
        'parent', COALESCE(NULLIF(data->>'parent', ''), v_adult),
        'athlete', COALESCE(NULLIF(data->>'athlete', ''), v_athlete),
        'email', COALESCE(NULLIF(v_email, ''), NULLIF(data->>'email', ''), ''),
        'stage', COALESCE(NULLIF(v_routing->>'stage_name', ''), data->>'stage', v_stage_name),
        'revision', COALESCE((data->>'revision')::int, 0) + 1,
        'events', COALESCE(data->'events', '[]'::jsonb) || jsonb_build_array(
          public.crm_event('intake', 'staff', v_event_body, 'internal only', v_loc.connection = 'simulated')
        )
      )
      || CASE WHEN v_owner_id IS NOT NULL AND (data->>'owner') IS NULL THEN jsonb_build_object('owner', v_owner_id) ELSE '{}'::jsonb END
    WHERE id = v_tid;
  ELSE
    INSERT INTO public.crm_threads (tenant_id, location_id, phone, data)
    VALUES (
      v_loc.tenant_id,
      p_location,
      v_phone,
      jsonb_build_object(
        'parent', v_adult,
        'athlete', v_athlete,
        'age', GREATEST(1, LEAST(120, v_age)),
        'email', v_email,
        'stage', v_stage_name,
        'revision', 0,
        'hold', NULL,
        'consent', false,
        'voice_consent', false,
        'verified', false,
        'owner', v_owner_id,
        'sms_draft', '',
        'note_draft', v_notes,
        'selection', NULL,
        'booking', NULL,
        'callback', NULL,
        'offered', '[]'::jsonb,
        'recipient_timezone', NULL,
        'events', jsonb_build_array(
          public.crm_event('intake', 'staff', v_event_body, 'internal only', v_loc.connection = 'simulated')
        ),
        'nurture', jsonb_build_object(
          'status', 'review',
          'reason', 'Lead captured via form; respects location channel and DND rules',
          'version', v_loc.workflow->'version',
          'wording', v_loc.workflow->>'wording',
          'due', now() + interval '1 hour'
        )
      )
    ) RETURNING id INTO v_tid;
  END IF;

  v_contact_id := 'thread:' || v_tid::text;

  -- Upsert suite opportunity record for compatibility with CRM suite views.
  PERFORM public.crm_suite_record(
    p_location,
    'opportunity',
    v_tid::text,
    jsonb_build_object(
      'thread_id', v_tid,
      'source', v_source_label,
      'program', v_program,
      'stage', v_stage_name,
      'next_action', 'Follow up on form submission',
      'due_at', now() + interval '1 hour',
      'original_at', now()::text,
      'appointment_outcome', 'awaiting reconciliation',
      'attribution', v_attr
    )
  );

  -- Create or update configurable pipeline opportunity if pipeline/stage is configured.
  IF v_has_sales AND v_pipeline_id IS NOT NULL AND v_stage_id IS NOT NULL THEN
    IF EXISTS (
      SELECT 1 FROM public.crm_sales_stages
      WHERE location_id = p_location AND pipeline_id = v_pipeline_id AND id = v_stage_id AND NOT archived
    ) THEN
      SELECT id INTO v_opp_id
      FROM public.crm_sales_opportunities
      WHERE location_id = p_location AND thread_id = v_tid AND pipeline_id = v_pipeline_id AND status = 'Open'
      ORDER BY updated_at DESC
      LIMIT 1;

      IF v_opp_id IS NOT NULL THEN
        UPDATE public.crm_sales_opportunities
        SET stage_id = v_stage_id,
            source = left(v_source_label, 120),
            owner_id = COALESCE(v_owner_id, owner_id),
            version = version + 1,
            updated_at = now()
        WHERE id = v_opp_id;
      ELSE
        INSERT INTO public.crm_sales_opportunities (
          location_id, name, contact_id, thread_id, pipeline_id, stage_id, status, owner_id, source, next_action
        ) VALUES (
          p_location,
          left(v_adult || ' · ' || v_program, 160),
          v_contact_id,
          v_tid,
          v_pipeline_id,
          v_stage_id,
          'Open',
          v_owner_id,
          left(v_source_label, 120),
          'Follow up on form submission'
        ) RETURNING id INTO v_opp_id;
      END IF;
    END IF;
  END IF;

  -- Persist validated custom field values into crm_custom_values.
  IF v_has_custom AND jsonb_typeof(v_custom) = 'object' THEN
    FOR v_custom_key, v_custom_val IN SELECT key, value FROM jsonb_each(v_custom) LOOP
      IF v_custom_key ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
        SELECT data->>'scope' INTO v_def_scope
        FROM public.crm_custom_catalog
        WHERE location_id = p_location AND id = v_custom_key::uuid AND kind = 'definition'
          AND COALESCE((data->>'archived')::boolean, false) = false;
        IF v_def_scope IN ('contact', 'opportunity') THEN
          SELECT nextval('public.crm_custom_revision') INTO v_next_rev;
          INSERT INTO public.crm_custom_values (location_id, definition_id, subject_id, value, version)
          VALUES (
            p_location,
            v_custom_key::uuid,
            CASE WHEN v_def_scope = 'opportunity' THEN COALESCE(v_opp_id, v_tid)::text ELSE v_contact_id END,
            v_custom_val,
            v_next_rev
          )
          ON CONFLICT (location_id, definition_id, subject_id)
          DO UPDATE SET value = EXCLUDED.value, version = EXCLUDED.version;
        END IF;
      END IF;
    END LOOP;
  END IF;

  -- Apply configured tags using the CRM suite adult tag/tagging schema.
  IF jsonb_typeof(COALESCE(v_routing->'tag_names', '[]'::jsonb)) = 'array' THEN
    FOR v_tag_name IN SELECT trim(value) FROM jsonb_array_elements_text(v_routing->'tag_names') WHERE trim(value) <> '' LOOP
      v_tag_id := public.crm_suite_record(
        p_location,
        'tag',
        lower('adult:' || left(v_tag_name, 80)),
        jsonb_build_object(
          'name', left(v_tag_name, 80),
          'entity', 'adult',
          'archived', false,
          'status', 'active'
        )
      );
      PERFORM public.crm_suite_record(
        p_location,
        'tagging',
        v_tag_id::text || ':' || v_tid::text,
        jsonb_build_object(
          'tag_id', v_tag_id,
          'entity_type', 'adult',
          'entity_id', v_tid::text,
          'removed', false,
          'reason', 'Applied by lead capture form: ' || v_source_label
        )
      );
      v_applied_tags := v_applied_tags || to_jsonb(left(v_tag_name, 80));
    END LOOP;
  END IF;

  -- Enroll the selected workflow when configured, or emit lead_created to all matching published workflows.
  IF v_workflow_id IS NOT NULL AND to_regprocedure('public.crm_suite_enroll(uuid,uuid,uuid,text)') IS NOT NULL THEN
    BEGIN
      PERFORM public.crm_suite_enroll(p_location, v_workflow_id, v_tid, v_source_kind || ':' || v_idem);
    EXCEPTION WHEN raise_exception THEN
      PERFORM public.crm_suite_record(
        p_location,
        'audit',
        'entry:' || v_workflow_id::text || ':' || v_source_kind || ':' || v_idem,
        jsonb_build_object('kind', 'entry excluded', 'workflow_id', v_workflow_id, 'thread_id', v_tid, 'reason', SQLERRM)
      );
    END;
  ELSIF to_regprocedure('public.crm_suite_emit(uuid,text,uuid,text)') IS NOT NULL THEN
    PERFORM public.crm_suite_emit(p_location, 'lead_created', v_tid, v_source_kind || ':' || v_idem);
  END IF;

  INSERT INTO public.crm_lead_form_submissions (
    tenant_id, location_id, form_id, source_kind, idempotency_key,
    status, dedupe_action, contact_id, thread_id, opportunity_id,
    raw_payload, normalized_fields, custom_values, attribution,
    applied_tags, applied_stage, ip_hash
  ) VALUES (
    v_loc.tenant_id, p_location, v_form_id, v_source_kind, v_idem,
    v_status, v_dedupe_action, v_contact_id, v_tid, v_opp_id,
    COALESCE(p_input->'raw_payload', '{}'::jsonb),
    v_norm,
    v_custom,
    v_attr,
    v_applied_tags,
    v_stage_name,
    NULLIF(p_input->>'ip_hash', '')
  ) RETURNING id INTO v_sub_id;

  RETURN jsonb_build_object(
    'committed', true,
    'duplicate', false,
    'submission_id', v_sub_id,
    'thread_id', v_tid,
    'contact_id', v_contact_id,
    'opportunity_id', v_opp_id,
    'dedupe_action', v_dedupe_action,
    'applied_tags', v_applied_tags,
    'applied_stage', v_stage_name
  );
END;
$$;

REVOKE ALL ON FUNCTION public.crm_forms_snapshot(uuid), public.crm_forms_execute(uuid, jsonb),
  public.crm_public_form_by_slug(text), public.crm_lead_intake_commit(uuid, jsonb)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crm_forms_snapshot(uuid), public.crm_forms_execute(uuid, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.crm_public_form_by_slug(text), public.crm_lead_intake_commit(uuid, jsonb) TO service_role;

COMMIT;
