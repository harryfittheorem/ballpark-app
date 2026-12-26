---
name: Staff role source of truth
description: Staff access comes only from server-written app_metadata; older migration files still show the unsafe version.
---
Rule: owner, admin and coach access must come from `app_metadata` (or staff tables), never `user_metadata`, which account holders can edit. Any new staff-creation path must write the role to `app_metadata`; coach rows are created by a trigger when that role is saved.

**Why:** open signup plus metadata-based roles let anyone make themselves staff. The fix is installed on the live database but lives in `supabase/security-fix/`, not in migrations.

**How to apply:** before redefining the token hook or new-user trigger, copy the installed definition, not an older migration, or the hole comes back.
