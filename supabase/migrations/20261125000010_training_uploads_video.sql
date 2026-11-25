-- Allow QuickTime (.mov) phone recordings in Training Playbook uploads.
update storage.buckets
set allowed_mime_types = array(select distinct unnest(allowed_mime_types || array['video/quicktime']))
where id = 'training-private';

-- Large training videos are hosted by Mux (the storage bucket caps uploads at 50 MB).
alter table public.training_assets
  add column if not exists provider text not null default 'storage',
  add column if not exists mux_upload_id text,
  add column if not exists mux_asset_id text,
  add column if not exists mux_playback_id text;
do $$ begin
  alter table public.training_assets add constraint training_assets_provider_check check (provider in ('storage','mux'));
exception when duplicate_object then null; end $$;
