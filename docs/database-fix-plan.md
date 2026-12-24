# Database fix plan (24 December 2026)

Nothing in this plan has been applied to the live database. Findings come from read-only checks.

## 0. Urgent: staff roles can be self-assigned

**Found**
- `custom_access_token_hook` grants `owner` / `admin` from `raw_user_meta_data`, which a user can set at signup and edit later.
- `handle_new_user` creates an active coach when signup metadata says `app_role = 'coach'`.
- Public signup is on, email auto-confirm is on, and there is no before-user-created hook or captcha.

So anyone with the app's public key could likely create an owner, admin or coach account. This was not exploited or tested.

**Prepared (24 December, not applied, deployed or pushed)**
- Portal invite, add-coach, HQ role change and setup scripts also write the role to `app_metadata`, which only the server can write.
- `pause-membership` and `resume-membership` no longer read a role from `user_metadata`.
- Database change: `supabase/security-fix/staff_roles.sql`. Undo: `staff_roles_undo.sql` (the functions as installed today). Both are outside `supabase/migrations`, so automatic updates cannot run them.
- Reviewed-list tool: `scripts/staff-role-backfill.mjs`.
- Test on a throwaway database: `node --test tests/staff-role-security.test.cjs`. It does not cover real sign-in or invite emails.

**Rollout, in this order (each step needs your approval)**
1. Publish the portal and deploy the two membership functions. Current access rules keep working.
2. `node scripts/staff-role-backfill.mjs list`, mark each account yes or no, then `apply` (dry run) and `apply --confirm`. Add `--deactivate-rejected-coaches` to switch off coaches marked no; otherwise their coach profile still grants access.
3. Confirm a backup exists. Run `staff_roles.sql`. It refuses to run until a reviewed owner exists, but cannot tell whether every account was reviewed: an owner or admin left unmarked loses access.
4. Check that one owner, admin, coach and parent can sign in, and invite one test coach. Sessions already issued keep their old role until the token refreshes.

Do not invite or add staff between steps 2 and 3 with an unpublished portal or an old script.

**Afterwards:** the Training team list and HQ team list still read editable metadata for display. They grant no access, but should be switched to `app_metadata`.

## 1. Enrollment columns (low risk)

**Missing on `memberships`:** `offering_type`, `offering_id`, `billing_type`, `crm_contact_id`.

**Fix:** one new migration with an unused version number that adds the four nullable columns, two value checks and two indexes (same SQL as `20261228000000_multi_offering_enrollment.sql` and `20261228010000_enrollment_crm_contact_link.sql`).

**Behaviour that will change (intended, but test it)**
- A second active membership for the same offering is refused, even under a different plan name.
- A retried pending enrollment with different terms is refused.
- Resuming an enrollment restores the offering.
- New payments are categorised by offering (cage rental, camp, pack), so report totals by category may shift.
- Free offerings are recognised as free in contact status.

Past memberships stay blank.

**Undo:** leave the columns in place. Dropping them would delete data written since.

## 2. Mobile location management

**Missing:** `list_tenant_admin_users`, `list_tenant_coaches_for_assignment`, the app-owner manage rules on `coach_locations` and `staff_locations`, and insert permission on `locations`.

**Fix:** a new migration that only adds these. Do not run `20261222000000_mobile_multi_location_rls.sql` as it is: its removals are obsolete, newer rules already exist.

`list_tenant_admin_users` trusts user-editable metadata. Rewrite it to use the trusted role from step 0, so do step 0 first.

**Undo:** drop the added functions, rules and permission.

## Rules for every step
- Save a copy of the affected definitions and confirm a database backup exists (not yet checked).
- Rehearse on an isolated database, then run the tests.
- Apply one step at a time, in one transaction, with your approval. Do not use a bulk database push.
- Verify afterwards, then record the version in migration history.
- Keep automatic database updates on hold. 32 local files have version numbers not in the live history; some may be installed under other numbers. They need a separate review.
