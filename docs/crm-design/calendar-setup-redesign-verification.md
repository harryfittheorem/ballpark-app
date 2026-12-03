# Simplified calendar setup — staging verification

Verified on 2026-11-29. This covers the approved calendar redesign, not a
whole-CRM release or production cutover.

## Delivered

- Three-step appointment details → available hours → review and activation.
- Real calendar reads and saves through the existing isolated staging service.
- New calendars inherit the configured account/location timezone. Existing
  calendars retain their saved timezone, immutable public link and revision.
- Service-controlled duration; personal or single-available-coach pool assignment.
- Multi-day hours application, multiple weekly windows, dated closures and
  coach-specific special-hour overrides.
- Expandable booking rules and exceptions, clear validation, inactive calendars,
  separate preview/copy-link actions and saved confirmation.
- Incomplete drafts stored in browser-tab session storage, scoped to the
  signed-in operator and location. Refresh recovery is supported; drafts are not
  published calendars and are not cross-device server drafts.
- Existing directory filters and appointment/rescheduling tools retained.

## Important limits

The existing service provides the configured location timezone; there is no
separate tenant-wide timezone field in the current settings model. The editor
inherits that configured setting rather than guessing from the browser.

Account-wide lead-calendar booking-rule defaults are not configured. New buffers,
notice and booking horizon therefore require explicit values. The fictional
design-preview defaults were not transferred into operational policies.

No shared database migrations, credentials, provider settings, staff grants,
member booking paths, production routing or live outreach were changed.

## Automated checks

All passed:

- `node --test portal/tests/crm-calendar-form.test.cjs` — 8 checks.
- `node --test artifacts/mockup-sandbox/tests/crm-calendar-staging.test.mjs`
  — 8 checks against the real portal components with isolated test transport.
- `node --test portal/tests/crm-calendars.test.cjs` — 15 checks against the
  separate private `calendar-check` database, including persistence, permissions,
  stale edits, conflict protection, buffers, shared hosts and DST handling.
- `npm --prefix portal run typecheck`.
- `git diff --check`.

The current staging database was not reset or reseeded.

## Authenticated browser acceptance

One consolidated desktop (1440×1000) and phone (390×844) pass succeeded:

1. Empty details blocked progress without a save request.
2. Service duration and inherited timezone appeared correctly.
3. Applying Mon/Wed hours changed only those two days.
4. A coach-scoped closed date persisted through review and save.
5. Unsaved preview opened without publishing.
6. Activation saved a real staging calendar; name, rules, exception, hours and
   public link survived refresh.
7. Renaming and editing preserved the immutable public link and scheduling data.
8. Incomplete session drafts survived refresh; keep/discard behavior worked
   without publishing or deleting a saved calendar.
9. Phone labels were readable, controls were usable and there was no horizontal
   overflow.

The test used an ephemeral signed session for the existing synthetic manager,
not a real account password. That session was deleted afterwards. The one
clearly named synthetic QA calendar was left **inactive**, with no appointments.
No messages, calls or booking submissions were made.

The browser pass found stale field-error messages and singular/plural wording.
Both were corrected afterwards; the field correction has a component regression
check and the final type check passed. A second browser pass was not needed.

The browser also logged one unidentified initial 404 and font preload warnings,
but no calendar-flow errors. These are not evidence of whole-CRM release readiness.
