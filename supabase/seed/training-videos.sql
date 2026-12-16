-- =============================================================================
-- Train / Drills catalog
-- =============================================================================
-- Official hitting, fielding, situational, and MLB Player Videos are not
-- Mux assets. They live in src/data/officialMlbVideos.ts and render as
-- privacy-enhanced youtube-nocookie.com embeds from official MLB and team
-- channels.
--
-- This seed no longer inserts the public Mux test asset (the old
-- placeholder used by every drill). Re-running the file does not delete
-- rows an older version already inserted; the app hides that playback id
-- and plays the official embed for the same drill title instead.
--
-- Drills with no fitting official video are intentionally absent:
--   Pre-pitch breathing
--   Visualizing the at-bat
--   Bounce-back routine
--   Reading a runner from first
--   Hitting behind the runner
-- =============================================================================

CREATE UNIQUE INDEX IF NOT EXISTS training_videos_tenant_title_unique
  ON public.training_videos (tenant_id, title);
