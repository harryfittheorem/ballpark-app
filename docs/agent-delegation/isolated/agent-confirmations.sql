-- NOT a normal migration. Installed on the shared database 2026-12-22. Additive, service-role-only storage for one-tap
-- confirmations (Ask or jump, mobile Ask and external agents). Installed only
-- with the owner's explicit approval; no existing object is changed.
-- Undo: drop table public.agent_confirmations;
begin;
set local lock_timeout = '5s';

create table if not exists public.agent_confirmations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  grant_id uuid not null references public.agent_grants(id) on delete cascade,
  tenant_id uuid,
  source text not null check (source in ('ask_or_jump','mobile','mcp')),
  -- Where the card was shown. Never used for authority.
  thread_id uuid,
  request_id uuid,
  question_hash text,
  tool text not null check (tool ~ '^[a-z_]{1,80}$'),
  -- Exact arguments, needed to run after the tap. Cleared the moment it is settled or expired.
  args jsonb,
  args_hash text not null check (length(args_hash) = 64),
  -- Same action ignoring free text such as notes, to recognise a repeat.
  request_hash text not null check (length(request_hash) = 64),
  snapshot_hash text not null check (length(snapshot_hash) = 64),
  card jsonb not null,
  status text not null default 'pending' check (status in ('pending','confirmed','declined','expired','replaced','rejected')),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '10 minutes',
  decided_at timestamptz,
  replaced_by uuid,
  -- Safe, display-only result (no message text or card data beyond the last four digits).
  outcome jsonb,
  constraint agent_confirmations_ttl check (expires_at <= created_at + interval '10 minutes 5 seconds'),
  constraint agent_confirmations_args_cleared check (status = 'pending' or args is null)
);
create index if not exists agent_confirmations_repeat_idx on public.agent_confirmations (user_id, grant_id, request_hash, created_at desc);
create unique index if not exists agent_confirmations_open_idx on public.agent_confirmations (user_id, grant_id, request_hash) where status = 'pending';

alter table public.agent_confirmations enable row level security;
revoke all on public.agent_confirmations from public, anon, authenticated;
grant select, insert, update on public.agent_confirmations to service_role;
comment on table public.agent_confirmations is 'One-tap confirmations for critical actions. Service role only; not proof of human approval for external agents.';
commit;
