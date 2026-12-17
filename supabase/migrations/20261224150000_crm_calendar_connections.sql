-- Calendar Connections & Video Conferencing (GoHighLevel-style Calendars -> Connections)
-- Stores per-location/per-user third-party calendar & video conferencing connections
-- with encrypted OAuth/CalDAV credentials, linked CRM calendar selection, conflict-check
-- calendars, and two-way/one-way sync configuration.

CREATE TABLE IF NOT EXISTS public.crm_calendar_connections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  location_id uuid NOT NULL,
  user_id uuid NOT NULL,
  provider text NOT NULL CHECK (
    provider IN (
      'google_calendar',
      'outlook_calendar',
      'icloud_calendar',
      'calendly',
      'google_meet',
      'zoom',
      'microsoft_teams'
    )
  ),
  category text NOT NULL CHECK (category IN ('calendar', 'video')),
  status text NOT NULL DEFAULT 'disconnected' CHECK (
    status IN ('connected', 'authorizing', 'error', 'disconnected')
  ),
  account_email text,
  account_name text,
  epoch text NOT NULL DEFAULT gen_random_uuid()::text,
  encrypted_grant text,
  oauth_state_hash text,
  oauth_verifier_encrypted text,
  oauth_expires_at timestamptz,
  linked_calendar_id text,
  linked_calendar_name text,
  conflict_calendar_ids jsonb NOT NULL DEFAULT '[]'::jsonb,
  available_calendars jsonb NOT NULL DEFAULT '[]'::jsonb,
  sync_mode text NOT NULL DEFAULT 'two_way' CHECK (
    sync_mode IN ('two_way', 'one_way', 'read_only')
  ),
  auto_create_meeting_link boolean NOT NULL DEFAULT false,
  last_synced_at timestamptz,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (location_id, user_id, provider)
);

CREATE INDEX IF NOT EXISTS crm_calendar_connections_location_user_idx
  ON public.crm_calendar_connections (location_id, user_id);

CREATE INDEX IF NOT EXISTS crm_calendar_connections_state_idx
  ON public.crm_calendar_connections (oauth_state_hash)
  WHERE oauth_state_hash IS NOT NULL;

ALTER TABLE public.crm_calendar_connections ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS crm_calendar_connections_select ON public.crm_calendar_connections;
CREATE POLICY crm_calendar_connections_select
  ON public.crm_calendar_connections
  FOR SELECT
  TO authenticated
  USING (
    tenant_id = ((auth.jwt() ->> 'tenant_id')::uuid)
    AND user_id = auth.uid()
  );

GRANT SELECT ON public.crm_calendar_connections TO authenticated;
GRANT ALL ON public.crm_calendar_connections TO service_role;
