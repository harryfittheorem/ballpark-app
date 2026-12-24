---
name: Supabase CLI project link
description: Confirm the Supabase target and explicitly link the CLI before remote database operations.
---

## Rule
Treat the Supabase target as shared with production unless current verification proves otherwise. On 2026-12-05, the preview configuration and the published portal's login scripts both referenced `exjcwvvglthnxerzpukw`. The older 2026-11-20 description of this target as development-only is no longer safe to rely on.

**Why:** Development activation was paused after discovering that its migration would also change the database used by the published portal. The user then explicitly approved shared-database activation for the Meta reporting feature; this was not blanket approval for unrelated future changes.

**How to apply:** Verify the target and obtain appropriately scoped approval before migrations or scheduler changes. Do not infer isolation from a development workflow or project name. Task forks can also share this target.

## Approval-blocked schema prototypes

Keep unapproved schema additions outside the shared migration directory, even
when they have not been run manually.

**Why:** Release holds can skip the entire post-merge database push. A merge
therefore does not prove installation. Once holds are lifted, the automatic
push can include all pending migrations, even older gaps. Check actual history
and installed definitions rather than inferring deployment from the latest version.

**How to apply:** Develop and verify isolated rehearsal SQL through the private
local-socket fixture loader. Promote it to a shared migration only after the
specific shared-schema change is approved and compatibility is checked. Do not
run the entire post-merge script as a local-only smoke test.

**CLI query rule:** `supabase db query` defaults to the local target. Use `--linked` explicitly and put SQL after `--`, especially when a migration starts with a SQL comment.

**Why:** the CLI otherwise treats leading SQL comments as command flags, and a configured project link alone does not select remote query execution.

**Integration rule:** minimal SQL fixtures prove focused logic, not compatibility with the shared app's real schema and triggers.

**Why:** fixture-only scheduling checks missed real tenancy and gamification behavior. Confirm integration against the approved development target before declaring booking/attendance changes complete; never substitute customer data for a development test tenant.

**Why:** The user explicitly clarified the environment before authorizing scheduling migrations and test bookings.

**How to apply:** Verify the intended target before remote changes. Do not infer a live deployment or isolated testing environment from the project name.

Before running `npx supabase db push` or remote `npx supabase db query`, explicitly link to the confirmed target:

```bash
SUPABASE_ACCESS_TOKEN="$SUPABASE_ACCESS_TOKEN" npx supabase link \
  --project-ref exjcwvvglthnxerzpukw \
  --password "$SUPABASE_DB_PASSWORD"
```

Without this, commands can target a stale local "workspace" link and misleadingly report that no migrations remain. Use `db query --linked` for a remote query; its default is local.

## Verifying schema via Management API (when psql/db-query fail)
Direct postgres connections (ports 5432/6543) may be blocked in the Replit sandbox. Use the Management API instead:

```bash
curl -s -X POST \
  "https://api.supabase.com/v1/projects/exjcwvvglthnxerzpukw/database/query" \
  -H "Authorization: Bearer $SUPABASE_ACCESS_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"query": "SELECT column_name FROM information_schema.columns WHERE table_schema='"'"'public'"'"' AND table_name='"'"'memberships'"'"';"}'
```

Returns `[]` for DDL success; returns column rows for SELECT.

## Known gap: migration tracking vs. reality
Migration `20260515000000_subscription_billing_phase3.sql` was recorded as applied in `supabase_migrations.schema_migrations` but the columns were never created (likely a transaction rollback from the DO block that drops/recreates the status CHECK constraint). Columns were manually added via the Management API.

**Why:** Supabase CLI marks a migration as applied before or at the start of execution. If the migration transaction rolls back, the tracking row remains, so `db push` skips it forever.

**How to apply:** For columns the CLI won't re-apply, run `ALTER TABLE ... ADD COLUMN IF NOT EXISTS` directly via the Management API curl above.

## Releasing one approved migration while holds are in place
On 2026-12-24 post-merge stopped before any database push or function deploy because release-approval markers were pending. A new migration also reused a version number already in live history, which would have marked it as applied.

**How to apply:** check live history for a free version number; after approval, apply only that file plus its history row in one transaction with a short lock timeout, keep an undo script outside the migrations folder, and verify the installed objects. Do this before publishing code that needs them.
