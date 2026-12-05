---
name: Supervised CRM calling
description: Product scope and approval boundaries for optional in-call assistance
---

CRM calling belongs in the regular Clubhouse Conversations workspace, not the
Mockup Sandbox. Use each facility's independently owned Twilio account and the
existing assistant/MCP business tools; retain the approved Anthropic reasoning
direction. Review architecture and interactions before full UI implementation.

The creator rejected the standalone simulation and requested calling directly
from the lead's contact, similar to GoHighLevel. Keep a Call button with the
agent choice immediately beside it: no agent, listening assistance, or speaking
assistance. Do not make staff navigate a separate calling workspace or expose
the architecture, test controls and diagnostic states as the everyday interface.

**Why:** The creator said the simulation had “a lot of fluff” and staff are used
to making calls through GoHighLevel; they explicitly want a simple contact flow.

**How to apply:** Implement in the real contact view. Keep the active call
controls compact; show consent/setup/recovery only when applicable. The
technical safety requirements remain internal, not a large simulation to approve.

**Why:** The creator's calling implementation plan explicitly requires reuse,
design review, and separate authorization for real processors and activation.

**How to apply:** Distinguish business-tool reuse from new real-time media
infrastructure. Off, Listen & assist and Join & speak are per-call choices,
defaulting to Off. The agent is invited and supervised by the signed-in staff
member, not an autonomous caller or an owner-authority external delegation.
Call writes retain portal propose-then-confirm; external MCP direct-execution
policy is unchanged. Initial assistance is availability, one confirmed booking
and recap/follow-up drafts, not financial actions or automatic sending.

Calling, AI listening/speaking, recording and transcription need distinct
approved consent. Real audio/model processing, staff-recipient tests, new
processors, routing changes, shared migrations and production activation are
separate gates; preserve existing synthetic-only CRM restrictions. A design
prototype or public provider documentation is not measured provider acceptance.

New outbound voice sessions must use the verified voice application's portal
address, not infer their destination from the facility's saved incoming webhook.
Capture that address per call and retain the server-authorized isolation scope.

**Why:** Existing facility webhooks can deliberately point to another environment;
reusing them would send new-call callbacks to the wrong app or encourage an
unauthorized change to working incoming routing.

**How to apply:** Verify the existing application's callback against the current
portal before enabling calls. Keep incoming number routing unchanged and reject
environment mismatches instead of silently redirecting or reprovisioning.
