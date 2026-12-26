-- Agent connections and tokens may be created with no expiry.
--
-- An explicitly empty expires_at means "never expires": the connection works
-- until it is revoked, or until its owner loses access. Existing rows and the
-- agent_grants default (90 days) are unchanged.
--
-- Safe for a portal that predates this change: it reads an empty expiry as
-- 1970 and refuses the token, so nothing gains access until it is updated.
-- Re-runnable.
SET lock_timeout = '5s';
ALTER TABLE public.agent_grants ALTER COLUMN expires_at DROP NOT NULL;
ALTER TABLE public.agent_tokens ALTER COLUMN expires_at DROP NOT NULL;
RESET lock_timeout;
COMMENT ON COLUMN public.agent_grants.expires_at IS 'NULL = never expires; works until revoked.';
COMMENT ON COLUMN public.agent_tokens.expires_at IS 'NULL = never expires; always set explicitly when a token is issued.';
