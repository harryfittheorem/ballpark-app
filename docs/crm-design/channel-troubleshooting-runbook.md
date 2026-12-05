# Normal channels: current release boundary

For regular Communication Channels, first follow
[Channel activation release](channel-activation-release.md). Missing encryption,
lease/diagnostic schema or normal Google callback approval is a platform blocker,
not evidence that the owner supplied bad credentials. Account status reads do
not probe providers or refresh grants. Owners connect, test, activate and pause
in the regular screen after engineering release; they do not run SQL or scripts.

Normal messaging uses its own per-channel lifecycle and explicit Conversation
sends. Do not start a staging/pilot worker, reuse synthetic family records,
change voice routing, provision a replacement key or push all pending migrations
to clear a normal-channel blocker. Preserve unknown attempts and signed status
callbacks; never retry a send merely because its outcome is unknown.

# Private channel troubleshooting

For authorized engineering/operators only. Do not give this workflow to location
administrators or add a customer log viewer. Customers use Communication Channels
to connect/reconnect/disconnect, approve number ownership/routing consequences
and choose contact limits. Engineering owns platform provisioning and approved
staff-only rehearsal mappings.

## Event contract and privacy

`crm_channel_diagnostics` contains only:

- server event UUID and timestamp;
- tenant/location UUIDs;
- allowlisted channel, action, stage, outcome and normalized error category;
- authenticated actor UUID or fixed `worker`/`provider` system identity;
- server correlation UUID, and an optional existing attempt/evidence UUID.

There is no general metadata blob. Do not add raw errors, request bodies,
headers, auth codes/state, tokens, credential ciphertext, token-bearing URLs,
provider responses, message bodies, mailbox addresses, handset numbers or
contact names. Exception paths classify in memory and log only allowlisted
categories. OAuth state is hashed/encrypted in the existing security store,
not copied to diagnostics. Its server correlation reference ties initiation
to code exchange/profile/identity/persistence stages. Refresh events share the
request reference. Dispatch and callback events link through the existing
attempt UUID, not copies of the message/evidence.

An event saying `request/succeeded` confirms completion of that request, not
delivery. Read the dispatch `finish` outcome and original durable attempt.
`accepted` is not delivered; `unknown` never authorizes retrying the send.
Unauthenticated callbacks use only fixed sanitized fallback markers, preventing
an unauthenticated party from filling a location's history with invented events.

## Access and retrieval

The table has RLS enabled, no customer policy, and all `anon`/`authenticated`
access revoked. Only a private server/service-role connection or an authorized
engineering PostgreSQL session can read it. Never use a customer cookie as
operator authorization.

The rehearsal-control HTTP boundary additionally requires the private
`x-crm-operator-key`: the isolated profile's local signing key or the existing
protected worker key for a non-preview target. It is not a browser/UI setting.
Never print it, place it in a URL or store it in screenshots. Connection/Gmail
routes force customer-safe behavior without that independent key, even if
`customer=1` is removed. Pilot writes require it; pilot customer reads return
only the three booleans needed by the daily inbox.

Direct authenticated RPC access to rehearsal setup/manage/status is revoked,
so old clients cannot bypass the new boundary. The service-only
`crm_channel_internal` bridge rechecks tenant/location access and the original
manager/designated-operator rules against server-supplied actor identity.
It does not create staff grants. Only hardcoded server operations can call it.

For the **existing running isolated profile**, use a workspace shell:

```sh
CRM_REHEARSAL_PROFILE=staging node scripts/crm-channel-support.cjs \
  --tenant <tenant-uuid> --location <location-uuid> \
  --reference <server-reference-or-attempt-uuid>
```

`--reference` is optional; at most 100 sanitized events are returned. Both
tenant and location are mandatory. This CLI uses only the private local socket,
not a database environment URL. Access to the shell and its private files is
operator access; do not expose it through an HTTP command runner.

For an approved non-isolated release, use the existing restricted engineering
database session with the **verified** target. No shared target was migrated by
this work. Parameterize the tenant/location/reference in that query tool:

```sql
SELECT id,created_at,channel,action,stage,outcome,category,
       actor_id,system_identity,correlation_id,evidence_id
FROM public.crm_channel_diagnostics
WHERE tenant_id = :tenant_id AND location_id = :location_id
  AND (correlation_id = :reference OR evidence_id = :reference)
ORDER BY created_at DESC,id DESC
LIMIT 100;
```

Index paths support scoped time retrieval, reference lookup and expiration.
Do not export other tenants' events. Inspect original attempts/provider
evidence only with appropriate authorization; they intentionally have different
privacy/retention requirements from sanitized diagnostic metadata.

## Investigation order

1. Confirm actor, tenant and location. Use the response support reference or
   attempt UUID. A customer-facing 403 is an access problem, not OAuth downtime.
2. Account authorization: inspect verification/inventory stages. Reconnect only
   the same bound account; changing an account needs a reviewed migration.
3. Number routing: check pre-write conflict/revision/lease results. If a write
   was uncertain or persistence failed afterward, keep dispatch paused, inspect
   the number with the existing non-writing health action and review the current
   saved binding. Do not restore an old route automatically or detach a trunk.
4. Gmail: separate consent/session, token exchange, profile identity, refresh
   and revocation. Ask a customer to reconnect only for customer-remediable
   account access. Invalid platform client credentials/callback registration
   are engineering work, not another round of mailbox consent.
5. Dispatch/callbacks: follow `evidence_id` to the original attempt and receipt.
   Confirm signature, STOP and policy state. A completed staff bridge is not
   recipient answer; provider acceptance is not handset/email delivery.
6. Uncertain sends: use the existing **reconcile** action internally. Never
   create a new attempt to discover whether the previous one sent.
7. Google revocation: local access is stopped first. Unconfirmed revocation is
   a failure, not success. The same mailbox at other locations may be affected
   by provider revocation, so the UI requires explicit review.

## Retention, availability and cleanup

Default retention: **90 days**, additionally capped at **10,000 events per
tenant/location** (oldest removed first). Diagnostic cleanup deletes only the
new sanitized events, never security/audit records, messages, grants, original
attempts or callback evidence. Connection leases are one row per location with
a 120-second expiry; ownership-safe release and revision recheck prevent
overlapping provider mutations.

The private writer runs `crm_channel_diagnostics_cleanup()` after insert; the
existing worker writes periodic health events even with an empty due queue.
For an inactive installation, engineering can run the same restricted cleanup
from its established maintenance scheduler. TTL is enforced on that maintenance
execution, not by pretending PostgreSQL rows expire on their own:

```sql
SELECT public.crm_channel_diagnostics_cleanup();
```

For isolated manual maintenance, add `--cleanup` to the CLI above. No new shared
cron job is registered without target verification and separate approval.

Diagnostic failure emits fixed sanitized telemetry:
`crm_diagnostic_persistence_failed`, `crm_diagnostic_scope_unavailable`,
`crm_connection_lease_release_failed` or
`crm_gmail_authorization_state_persistence_failed`. Provider signature rejection
and unscoped callback failures use fixed `crm_provider_signature_rejected` and
`crm_provider_callback_unavailable` markers. Monitor the existing server
log sink for these markers; metadata on the first marker is already allowlisted.
They do not contain the database/provider exception. No automatic paging or
new monitoring dashboard is introduced here.

Diagnostic persistence is best effort, with no retries in the send path.
Mandatory pre-send attempt reservation, callback/security evidence and normal
audit persistence are **not** best effort and are not replaced by this logger.
Tests remove diagnostic storage during an accepted dispatch and confirm a
second worker pass does not send again.

## Safe isolated schema upgrade

```sh
CRM_REHEARSAL_PROFILE=staging python scripts/crm-preview.py upgrade-diagnostics
```

This command checks PostgreSQL's actual `data_directory` against the selected
private profile, applies missing diagnostic/correlation migrations only, and
does not reseed fixtures, touch routing, activate dispatch or contact a provider.
Never run `reset` on the preserved staging profile. Tests use disposable named
profiles. Shared deployment remains an engineering-owned, separately approved
release operation.
