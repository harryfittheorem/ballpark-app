---
name: CRM channel direction
description: Approved independent facility Twilio ownership; live outreach and email remain separately gated.
---

Each facility connects **its own Twilio account** and sender numbers. Parent-directed communication stays inside native Clubhouse; HighLevel is not the runtime. The creator selected **Google Workspace or Gmail** for CRM email.

**Why:** The uploaded implementation handoff explicitly settled independent facility-owned accounts after the earlier connector-only proposal.

**How to apply:** Do not substitute centrally managed subaccounts, a shared sender or fallback credentials. Buying numbers, live connections, real family outreach and autonomous voice require separate approval. Build Gmail as location-owned UI authorization, not a shared workspace mailbox. The creator chose an existing Google project, not a new dedicated project. Project identity, OAuth registration, requested scopes and actual mailbox authorization remain separate gates.

## Anthropic account and Meta scope
The creator selected **their own Anthropic API account**, an **existing Meta developer app**, and an **existing Facebook Page**. Clearwater's Page is **metadata only for now**.

**Why:** The creator explicitly selected these authorization options and limited the Page's staging scope.

**How to apply:** Do not implicitly substitute OpenAI or treat the signed local Meta adapter as real Page authorization. Do not create a new Meta app, import Clearwater leads, subscribe callbacks or route that Page to Frisco under metadata-only approval. Account credentials, application identity and real-provider acceptance remain separate gates.

A stored model key and a model listed in public documentation are not proof that the account can use that model.

**Why:** Live model and metadata checks can reject requests even after offline protocol tests pass; repeated retries do not establish account access.

**How to apply:** Verify permitted model metadata where possible, keep synthetic-only context guards, and pause generation when provider verification fails. Resolve account/request details rather than silently switching providers or treating test doubles as acceptance.

## Separate Google client and private credential handling
The creator approved a separate Clubhouse staging web OAuth client in the existing Google project. Leave the existing application client, its redirects and shared branding unchanged; shared consent/audience changes require a separate decision.

**Why:** The Google project already serves another application; reusing or overwriting its client would affect unrelated integrations.

**How to apply:** Keep platform OAuth setup separate from each location's mailbox consent. Google can expose a newly created client secret in automatic browser captures. Treat a captured secret as exposed, never use or share it, and use a private human handoff for replacement-secret creation/capture. Require secret displays closed before control returns, and provision the replacement through the secure secrets form. Handback alone does not prove rotation or old-secret revocation.

Recheck the live development host against the separate staging OAuth client's registered callback before real Google consent.

**Why:** The development host changed while the previously registered callback host stopped serving the portal. Stored registration evidence alone did not establish a usable current callback.

**How to apply:** Verify the current host is reachable, preserve existing callbacks when adding the current staging callback, and do not change the unrelated application client or shared consent settings.

Google displaying or completing consent does not establish that the server's OAuth client secret is valid.

**Why:** Staff repeatedly completed consent while Google's token endpoint rejected application authentication. A mailbox mismatch and a client-credential failure required different remedies.

**How to apply:** Distinguish consent, token exchange and mailbox identity failures without logging codes, secrets or provider response bodies. Resolve application authentication before asking staff to repeat consent.

The approved one-location staff communications pilot is **Frisco Academy**. It is a staff-only staging rehearsal, not permission for family outreach, payment work or production rollout.

The creator also approved initializing Frisco's normal CRM as an empty,
disconnected workspace, without messaging or enabled workflows.

**Why:** The creator approved Frisco Academy after supplying the pilot handoff, then explicitly approved disconnected initialization; provider numbers, routing and contact-policy approvals are separate decisions.

**How to apply:** Keep simulated, staging-verified and provider-verified evidence distinct. An approved owner operator does not establish non-owner front-desk access or authorize new role grants. Never treat synthetic fixture numbers or contact policies as live approvals.

Queued work is not a provider attempt. A delivery-policy denial must preserve manual review/recovery rather than make queue creation itself fail.

**Why:** Staff need to retain editable work while transport, contact limits or permissions block dispatch; confusing queue acceptance with delivery encourages unsafe fixes and misleading evidence.

**How to apply:** Check suppression and contact caps at the actual dispatch boundary, and report queued, held, attempted, accepted and delivered separately.

An eligible pilot operator is not necessarily an account the tester can sign into.

**Why:** A generic authorized fixture was bound while the usable manager login was different. A visible manager selection did not prove it was saved; later diagnosis found repeat saves blocked by an outdated routing preview.

**How to apply:** Before starting staff transport, verify the persisted designated operator against the tester's available approved login. Eligibility or a visible dropdown label alone is not start authorization.

For Frisco's staff pilot, the creator explicitly approved the connected
**FITT Coaching** Twilio account, superseding the earlier **Fit theorem** account name.

**Why:** After read-only inspection showed the different account name, the creator chose “Use FITT Coaching.”

**How to apply:** Keep testing staff-only with a separately approved dedicated sender and handsets. Account approval alone does not authorize shared production routing.

## Everyday CRM usability
Normal channel onboarding should be connect account, select a sender where needed,
then enable with one clear review. Sending a test and receiving a reply are
optional diagnostics, not prerequisites for enabling customer messaging.

**Why:** The creator tested as an end user, found the mandatory test workflow too
complicated, and approved a simpler GoHighLevel-like setup.

**How to apply:** Keep consent, opt-outs, location access, provider restrictions
and uncertain-send protection at the actual action boundary. Explain SMS routing
impact before changing it; keep platform key and OAuth registration work out of
facility onboarding. Shared database releases and real outreach still need their
own approval.

Normal-location account connection, bounded staff testing, and owner-controlled
customer activation/pause are approved implementation scope, not staging-only
features. Actual shared release, key provisioning/recovery, Google registration,
real authorization, SMS routing and real messages remain separate approvals.

**Why:** The creator requested a normal Communication Channels journey rather
than engineering-run rehearsals, while explicitly withholding those external
and shared-platform actions.

**How to apply:** Do not restore a blanket staging-only guard or silently remove
normal consent/dispatch protections. Code merge permission is not permission
to push a mixed shared migration backlog or start a provider-enabled worker.
Recover the original master key if ciphertext exists; never provision a
replacement over existing encrypted accounts without recovery analysis and
explicit approval.

Communication Channels must stay minimal and location-scoped. Diagnostic history,
worker controls and rehearsal recipient/operator mappings belong to restricted
engineering tooling, not ordinary customer settings.

**Why:** The creator approved a minimal GoHighLevel-like channel experience with
durable background troubleshooting, rather than asking customers to interpret
routing, callbacks, synthetic mappings or test evidence.

**How to apply:** Keep customer ownership, routing-impact and consent decisions
in plain-language setup. Never remove the server-side staging restrictions just
to hide their controls; saved authorization and stale health do not prove delivery.

The creator wants a seamless, GoHighLevel-like operating experience, rather than exposing connection setup and rehearsal safeguards throughout daily conversations. They reviewed the comparison and explicitly approved applying **Proposed CRM**, not the extracted Current CRM.

**Why:** Staff testing exposed confusing repeated confirmations, queue terminology and guardian/athlete requirements for a staff-test reply. The creator requested design review before implementation, then approved the proposed experience.

**How to apply:** Separate manager channel setup from daily messaging, keep reliability queues internal, explain exceptional send states plainly, and design a distinct staff-test contact path without fictional family verification. Preserve consent, STOP, location access and private-athlete-data protections; a usability approval is not permission to remove those controls or expand outreach.

Infinite currently uses GoHighLevel; the creator says its UI is standard, not
customized. The creator wants familiar workflows and
pipeline design as well as Conversations, so staff adoption does not require
learning a different operating model.

**Why:** The creator explicitly said similarity to the system staff already use
would help adoption tremendously and reduce retraining.

**How to apply:** Use familiar navigation, terminology and task sequences when
designing the remaining CRM screens. Review those designs before implementation;
the creator has now also approved the proposed Pipeline, Workflow and Contacts
designs, including customer-status tabs, plan/package filters and saved lists.
Those approvals establish the visual and interaction direction, not permission
to replace existing stages, activate automations or expand real outreach.

Customer status and sales stage are separate views. The approved Contacts
direction distinguishes lead-only households, active autopay members, prepaid
packages and former customers, with per-athlete details for mixed households.

**Why:** Infinite staff already use GHL saved lists and need visibility into
which package each athlete has without treating every contact as the same kind
of customer.

**How to apply:** Use authoritative membership and credit evidence; an
unresolved identity or unavailable expiry is not proof of an active paid plan.
Keep saved lists scoped to the staff user and location.

The creator considers tags important for reactivation and wants GHL-like custom
filtering and Smart Lists available directly under Contacts.

**Why:** Staff need to label contacts for specific initiatives, then find the
right reactivation audience without manually rebuilding searches.

**How to apply:** Keep manual campaign labels separate from authoritative
membership status and channel permissions. This request for recommendations
does not authorize messaging, enrollment or activating tag-triggered workflows.

Keep all the original Contacts filters as-is; Advanced Filters are an optional
addition for refining audiences and making more Smart Lists, not a replacement.

**Why:** The creator explicitly requested keeping the initial design's filters.

**How to apply:** Preserve the original customer-status tabs and visible search,
owner, source, stage, plan and sorting controls when extending Contacts.
