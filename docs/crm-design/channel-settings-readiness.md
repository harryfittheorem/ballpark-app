# Current normal-location channel release

The normal connection, bounded staff-test, activation and pause implementation
extends the earlier settings release described below. Its current target
blockers, separately approved engineering release steps, verification limits
and owner checklist are in [Channel activation release](channel-activation-release.md).
Do not interpret the older staging-only transport restrictions below as a
requirement for normal mailbox connection, or as permission to start a legacy
worker. Real-account use remains blocked pending the listed platform release.

# Communication Channels readiness

## Scope and coordination

This is the minimal settings/observability follow-up to the existing self-service
CRM delivery, not another implementation of its providers or seven phases.
The existing connection, credential-vault, Google OAuth, Twilio transport,
contact-policy, signed callback and durable-attempt handlers remain authoritative.
Customer presentation and backend work were separated by file ownership.
The unrelated mockup sandbox was not used or edited for this delivery.

The existing delivery's provider blockers remain in
`self-service-uat-handoff.md` and `self-service-uat-evidence.json`. Historical
evidence there is not fresh acceptance for this change. In particular, that
record's mailbox access, consent and model checks do not prove current email
delivery, handset receipt, completed calls or production authorization.

## Focused acceptance matrix

| Capability | Implemented / isolated verification | Real provider status / remaining gate |
|---|---|---|
| Minimal location settings | Both cards, contextual setup, small Manage menus, no customer test/log/callback/operator panels | No provider activation implied |
| Independent Twilio account | Existing account-token validation, encrypted storage, account identity and number discovery | Existing delivery has historical account checks; no new real account/token/routing writes performed |
| Number selection and routing | Existing-number discovery; ownership, routing impact, consent and registration approval; conflict, revision and lease checks before writes | Dedicated number, ownership/routing approval and provider registration must be valid for the separately approved staff rehearsal |
| Reconnect / disconnect | Reconnect stays paused; disconnect retains signed STOP/receipt verification; different bound account rejected | Token rotation and restoration of old provider routing are not automatic |
| Partial routing failure | Failed/uncertain provider write remains paused; categorized support reference; no automatic routing rollback or send | Real number configuration must be inspected separately after an uncertain write |
| Google authorization | Existing PKCE/session-bound, consume-once OAuth; identity/scope checks; exchange, refresh and revocation errors recorded | Engineering owns valid client credentials/current registered callback, project/API/consent readiness and approved mailbox; no new real consent attempted |
| Gmail customer setup | Customer chooses mailbox and plain contact policy; server reuses approved internal correspondence mapping | Staging only. Missing approved mapping or platform setup is a blocker, not an invitation to enter SQL or synthetic thread IDs |
| SMS / calls / email dispatch | Existing durable attempts, STOP, actor/location checks, quiet hours, shared caps, callbacks, unknown-send reconciliation retained | No new delivered text, recipient handset, answered call or delivered/read email evidence collected |
| Private diagnostic history | Allowlisted metadata, scoped indexes, server references, attempt links, private retrieval, retention and failure telemetry | Prepared migrations applied only to isolated PostgreSQL; shared database release still requires verified target and separate approval |
| Meta CRM / model-provider status | Not shown as working communication channels | Not implemented or activated by this task |

Account connected, number configured, send eligibility, last observed health,
provider acceptance, delivered and read are different states. Settings never
represent a saved account or consent screen as proof of message delivery. A
Twilio health check only reads inventory; it never starts dispatch or repairs
provider routing. Missing/stale health is explicitly qualified.

Customer contact policies cannot expand the internally approved rehearsal
hours/cap. Internal staff recipients, operator authority and consent evidence
cannot be supplied or replaced in a customer request. A new facility without
those prerequisites is explicitly setup-pending. Production Gmail and live
family outreach remain unavailable; this presentation change cannot activate
either. Numbers are never purchased.

## Official provider protocol verification

Reviewed the official documentation on 2026-12-05:

- [Twilio authentication](https://www.twilio.com/docs/usage/requests-to-twilio):
  Account SID/Auth Token HTTP Basic authentication is supported for account
  operations. Twilio generally recommends API keys for application requests;
  this existing adapter also needs the account Auth Token for callback signature
  verification. It does **not** implement or promise OAuth/Connect authorization.
- [Twilio request validation](https://www.twilio.com/docs/usage/security#validating-requests):
  validate the canonical URL, form parameters and `X-Twilio-Signature` with the
  account Auth Token. The token is never returned to the customer.
- [IncomingPhoneNumber](https://www.twilio.com/docs/phone-numbers/api/incomingphonenumber-resource):
  number-specific POST updates routing; list-resource POST provisions numbers.
  Clubhouse uses the former only after approval, never the latter. Applications
  and trunks override URL routing and are not silently detached.
- [Google web-server OAuth](https://developers.google.com/identity/protocols/oauth2/web-server):
  consent, code exchange, granted scopes, refresh, revocation and mailbox API
  access are separate checks. Production client provisioning and user consent
  are not interchangeable.

## Verification provenance

Final local verification on 2026-12-05: **146 passing Node test results**
(including enclosing tests), no failures or skipped cases in the final batches;
production build and its TypeScript checks passed; whitespace checks passed.

```sh
CRM_REHEARSAL_PROFILE=channel-regression node --test --test-concurrency=1 \
  portal/tests/crm-channel-settings.test.cjs portal/tests/crm-connections.test.cjs \
  portal/tests/crm-gmail.test.cjs portal/tests/crm-google-mail.test.cjs \
  portal/tests/crm-gmail-capability.test.cjs portal/tests/crm-pilot.test.cjs \
  portal/tests/crm-contact-experience.test.cjs portal/tests/crm-context.test.cjs \
  portal/tests/crm-theme.test.cjs portal/tests/crm-live-interface.test.cjs \
  portal/tests/crm-inbox-render.test.cjs
# 103 results passed
CRM_REHEARSAL_PROFILE=channel-suite node --test --test-concurrency=1 \
  portal/tests/crm-suite.test.cjs portal/tests/crm.test.cjs \
  portal/tests/crm-ghl-integration.test.cjs
# 43 results passed
npm --prefix portal run build
```

- `portal/tests/crm-channel-settings.test.cjs`: disposable isolated PostgreSQL,
  injected provider doubles; customer projection and injection denial, internal
  prerequisites, policy bounds, number conflicts, stale revisions, leases,
  partial writes, redaction including exceptions, restricted SQL access,
  90-day cleanup, per-location cap, completed dispatch during diagnostic outage,
  OAuth exchange/refresh/revocation and pre-expiry grant denial.
- Existing connection/Gmail/protocol/pilot/contact/context/render/theme
  regressions exercise signed duplicate callbacks, STOP, unknown delivery,
  grant/session replay, actual durable local attempts and role revocation.
- Build with `npm --prefix portal run build`; output `.next-build` is separate
  from the running development preview. A build does not publish.
- Authenticated browser acceptance used the existing private staging manager
  login: real read-only settings GET first, then browser-only connection
  responses for all five mutations (authorize, configure, health failure,
  disconnect and Gmail revoke failure). Zero provider or handler writes were
  forwarded. Desktop 1440 and phone 390 were checked in light and dark themes.
  Readable cards, contextual credentials, number selection, approvals, empty
  reconnect form, unchecked disconnect/revoke confirmations, inline errors,
  staging blockers, and no customer technical panels passed.
- The browser found one phone menu aligned off the left edge. The mobile footer
  now right-aligns the disclosure and constrains its width; a focused CSS
  regression covers the corrected anchoring. This straightforward CSS fix was
  checked in code rather than repeating the browser pass.
- Real Google navigation/consent, Gmail connect/reconnect and delivery were not
  exercised in the browser. OAuth initiation/exchange, reconnect, disconnect,
  refresh/revocation and customer request validation were exercised against
  isolated database/provider doubles. Neither is real provider acceptance.
- The tester signed out and closed its context, removing all interception.

No real outreach, number purchase, shared-database migration, role grant,
production activation, publication or routing cutover was performed.
