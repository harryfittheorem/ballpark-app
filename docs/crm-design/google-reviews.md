# Google Business Profile Reviews

## Release and approval boundaries

Implemented in the existing location-scoped CRM (`view=reviews`), independently
from Gmail. The route does not expose Google credentials or a general-purpose
Google proxy. No real OAuth grant, public reply, shared schema change, notification
subscription or release is authorized by synthetic acceptance.

The private schema lives in `docs/crm-design/sql/google-reviews.sql`, **not**
the automatically pushed shared migrations directory. `scripts/crm-preview.py`
installs it on the private Unix-socket rehearsal only. The existing rehearsal
worker purges expired content every 30 seconds. Shared promotion needs an explicit
schema review and an approved retention scheduler calling `crm_reviews_purge()`.
The HTTP store also purges on access, but this is not a substitute for scheduling.

## Platform prerequisites versus facility setup

Platform engineering owns these separate checks:

1. Business Profile API approval, enabled Account Management, Business Information,
   Verifications and My Business v4 APIs, and nonzero usable project quota.
   Google's current prerequisites include managing an active verified profile for
   at least 60 days and a representative website. Its published examples say
   0 QPM means unapproved and 300 QPM means approved; do not infer approval from
   merely having a Google project or Gmail credentials.
2. A separately reviewed web OAuth client and **separate Cloud project from Gmail**
   with `https://www.googleapis.com/auth/business.manage`, consent registration/
   verification as applicable, and exact HTTPS callback registration. Tokens are
   server-only AES-256-GCM ciphertext, bound to tenant, facility and purpose.
   Review Google's current OAuth requirements before activation. Do not modify
   the Gmail client, scopes, callbacks, existing grants or shared consent setup.
3. Apply the reviewed schema to the separately approved target. Tables/functions
   are service-role only; staff cannot read grants/ciphertext through RLS.
4. Enable approved purge scheduling, including disconnected/orphaned cache cleanup
   and monitoring. A real release must not rely on page visits to expire content.
5. Separately approve real OAuth acceptance and, later, a specific public reply
   acceptance session. Setting a readiness flag records an approval; it does not
   automatically check the Google console or establish actual owner rights.

Dedicated server configuration (no secret values are documented or committed):

- `CRM_REVIEWS_GOOGLE_PROJECT_NUMBER`
- `CRM_REVIEWS_GOOGLE_CLIENT_ID`
- `CRM_REVIEWS_GOOGLE_CLIENT_SECRET` (secret)
- Existing `CRM_CONNECTION_KEY` protects the separate vault scope.
- `CRM_REVIEWS_PROJECT_APPROVED=true`
- `CRM_REVIEWS_OAUTH_REVIEWED=true`
- `CRM_REVIEWS_RETENTION_APPROVED=true`
- `CRM_REVIEWS_AUTHORIZATION_APPROVED=true`
- `CRM_REVIEWS_PUBLIC_REPLIES_APPROVED=true` only after specific approval.

Use the workspace secret flow, not chat, to provision credentials after approval.
Do not copy Gmail credentials. The code rejects using the known Gmail project
number or client ID. Google revocation can affect other Business Profile grants
for the same Google account/project; the disconnection confirmation discloses
this. It never promises to revoke only one provider-side location. Other affected
facilities fail closed and must reconnect.

Facility managers (owner/admin, with existing app location authority) then:

1. Confirm authority and use the dedicated Google sign-in path.
2. Approve `business.manage`. OAuth uses PKCE, random state, a ten-minute expiry,
   atomic consume-once storage and verified actor/session/facility binding.
3. Browse paginated Google accounts and locations, compare the address and
   confirm the exact facility. Arbitrary client-supplied resource names cannot
   bypass the current returned inventory.
4. Selection checks Google's Voice of Merchant/business authority and performs an
   authorized review read. A mapping is not proof of perpetual Google access.
   Each provider refresh/public mutation checks access again.

App location permission is checked on **every** GET, POST and callback. Coaches
with existing explicit CRM location grants can read/refresh reviews; only
authorized location managers can connect/map or author public replies. No new
staff grants, identities or CRM contact matches are created.

## Cache, freshness and retention

- Normal GET/navigation reads saved state only, never imports review history.
- An optional visible-tab background refresh reads only the first page, at most
  every five minutes, through the same authenticated location checks, cooldown,
  lease and backoff. It stops on hidden tabs, other pages, reply composition or
  uncertain actions. It is off by default and never posts replies.
- Explicit refresh fetches at most 50 reviews. Provider pagination tokens must
  come from the current scoped cache chain.
- Keep at most five encrypted unmodified provider pages. A first-page refresh
  invalidates the old order/cursors. No locally computed rating averages, sentiment
  aggregates, model training, CRM identity inference or permanent review warehouse.
- Show provider-supplied `averageRating`/`totalReviewCount` as observations, with
  Google attribution, provider dates and last successful page sync.
- Cache reviews for **24 hours**, below Google's 30-calendar-day ceiling.
  Account/location inventory lasts at most one hour. Re-encryption does not
  extend older observations. SQL can purge the entire opaque ciphertext at the
  earliest item expiry without decrypting it. The browser drops expired cached
  content and previews.
- A failed refresh keeps permitted unexpired content and its original observation
  time, not a fabricated success. Authorization failure purges cached content.
  Disconnect purges cache, inventory, OAuth state and mapping immediately.
- Revocation failure leaves only a protected grant in `disconnect_pending` so a
  manager can retry revocation; review reads/writes remain blocked.
- A facility lease fences concurrent writes and expired writers. Provider calls
  have timeouts, bounded bodies, a two-second general action cooldown and a
  one-minute review refresh cooldown. Exponential failure backoff respects bounded
  Google `Retry-After`; there is no automatic public retry.
- Provider content is not copied into CRM audit records, diagnostics or errors.
  Only expiring operation fingerprints/status are retained for reconciliation.
  A bounded 30-day receipt ledger rejects reused action IDs even after intervening
  replies. Reaching 1,000 unexpired receipts blocks new public actions rather than
  dropping deduplication evidence.

## Human reply lifecycle

Compose → read the current provider response → preview the exact existing and
intended text → explicitly authorize the specific public create/edit/removal.
Before posting, re-read the current response and reject a changed version.
The operation is journaled before the Google request. Read back from Google
before claiming confirmation.

A timeout, lost response, crash or ambiguous result blocks further writes.
Reconcile reads Google; it never repeats the write. A matching response confirms
the operation. A different response is a visible conflict. A manager must inspect
and explicitly accept that provider state before making a new confirmed change.
Reconnect preserves an uncertain operation and its original mapping so a new
grant cannot silently remap away from the unresolved action.

Google does not expose a documented conditional-write/ETag precondition for
`updateReply`/`deleteReply`. The app serializes its own requests and checks the
freshest response before and after a write, but cannot guarantee an external
Google UI edit will not race between those calls. Do not describe this as a
provider-level atomic compare-and-swap guarantee.

Only the business response can be removed. Customer Google reviews cannot be
deleted through this feature.

## Notifications

Not enabled and no subscriber configuration is written. Any future Pub/Sub work
must separately review the current account notification setting and topic IAM/
ownership, preserve existing subscribers, and obtain approval before changing it.
Google currently documents a December 15, 2026 topic-ownership re-verification
deadline. Do not implement an unconditional `updateNotificationSetting`.

## Evidence and acceptance

Run from the repository root:

```
npm --prefix portal run typecheck
cd portal && node --test tests/crm-reviews.test.cjs tests/crm-reviews-ui.test.cjs
```

The fixture test uses a disposable `reviews-acceptance` PostgreSQL profile and an
injected non-delivering Google transport. No real OAuth, reviews or public replies
are evidence from this test. The HTTP route never enables the synthetic transport
or injected configuration. Missing platform access remains visible, not replaced
with demo data.

After separate approval, real acceptance must verify project quota/API access,
exact registered callback/consent, an actual facility owner/manager grant, correct
verified location/address, provider pagination/freshness, revoked access,
disconnect/reconnect and one explicitly authorized public reply lifecycle. Signed-in
rendered UI verification and accessibility testing should be performed in that
approved session; the fixture suite verifies the HTTP/domain/storage boundaries.

## Official sources rechecked December 7, 2026

- [Policies: consent, attribution and temporary storage](https://developers.google.com/my-business/content/policies)
- [Project access, quota and profile eligibility](https://developers.google.com/my-business/content/prereqs)
- [Review listing and reply operations](https://developers.google.com/my-business/content/review-data)
- [Review pagination and provider summaries](https://developers.google.com/my-business/reference/rest/v4/accounts.locations.reviews/list)
- [Account inventory](https://developers.google.com/my-business/reference/accountmanagement/rest/v1/accounts/list)
- [Location inventory](https://developers.google.com/my-business/reference/businessinformation/rest/v1/accounts.locations/list)
- [Verification/authority observation](https://developers.google.com/my-business/reference/verifications/rest/v1/locations/getVoiceOfMerchantState)
- [Google OAuth web-server flow](https://developers.google.com/identity/protocols/oauth2/web-server)
