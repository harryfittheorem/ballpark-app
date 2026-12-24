# Database fix plan (24 December 2026)

Nothing in this plan has been applied. All findings come from read-only checks.

## 0. Urgent: staff roles can be self-assigned

**Found**
- `custom_access_token_hook` grants `owner` / `admin` from `raw_user_meta_data`, which a user can set at signup and edit later.
- `handle_new_user` creates an active coach when signup metadata says `app_role = 'coach'`.
- Public signup is on, email auto-confirm is on, and there is no before-user-created hook or captcha.

So anyone with the app's public key could likely create an owner, admin or coach account. This was not exploited or tested.

**Fix**
1. Review every existing owner, admin and coach account (today: 14 owner, 10 admin, 14 coach by signup metadata). Remove any you don't recognise.
2. Store roles where only the server can write them (`raw_app_meta_data` or a staff table). Backfill from the reviewed list only, never by copying metadata blindly.
3. Change every place that creates or changes staff: invite staff, HQ team, add coach, provisioning scripts.
4. Change the token hook and `handle_new_user` to trust only the server-written role. Test that admin-created users have it at insert time; if not, the server creates the coach row itself.
5. Replace the `user_metadata` role fallbacks in `pause-membership`, `resume-membership`, login and accept-invite. Audit database functions that read `raw_user_meta_data`.
6. Rehearse: each role can still sign in; a self-signup asking for a staff role gets none.
7. Deploy code first (writes both places), backfill, then switch the hook. Sessions already issued keep their old role until the token refreshes.

**Undo:** restore the saved copies of the two database functions.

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
