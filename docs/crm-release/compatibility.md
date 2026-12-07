# Dependency and compatibility report

## What is known, and what is not

| Evidence | What it establishes | What it does NOT establish |
|---|---|---|
| Current checked-in HTTP handlers and SQL, hashed in `inventory.json` | The merged consumer contract and candidate implementation | Which function bodies, columns or policies exist on shared Supabase |
| `docs/crm-design/channel-activation-release.md`, recorded 2026-12-05 inspection | Historical target `exjcwvvglthnxerzpukw`; messaging lifecycle then absent from REST; history not visible | Current schema state, migration success, credential validity |
| `docs/billing-release-evidence.md` and the two pending release markers | Shared activation/history must be separately approved | Permission to repair history or release billing |
| Existing feature contracts' synthetic acceptance reports | Prior private test results for those implementations | Combined upgrade from the real existing schema, normal Supabase login, provider readiness |
| This package's offline checks | Frozen source consistency and structural release boundaries | SQL compilation/execution, grants at runtime, signed-in feature correctness |

No fresh shared-state evidence was collected. **Unknown:** current project
identity/connection, actual applied history (including duplicate historical
versions), table shape, default ACLs/role inheritance, function owners and bodies,
trigger ordering, RLS, baseline row counts, exact locations/tenants, source-stage
cohort, existing partial installations, active queues/workers, backup and recovery
point, test identities, and authorized cutover window. Every unknown is a stop
condition, not permission to assume the private fixture is representative.

The older report says messaging lifecycle was missing. This package deliberately
**requires** its real tables and functions rather than installing the unrelated
channel release or silently choosing an empty activity view. If missing, stop:
prerequisite approval must be resolved separately. Google Reviews and voice
provider permissions are not part of this package.

## Exact API/database surface

All requests use the normal cookie-authenticated CRM context, verified user and
granted `location_id`; no service-role substitution and no staging fallback.
Missing RPCs (`PGRST202`/`42883`) produce explicit release-setup errors.

| Consumer | Required named RPC arguments / result |
|---|---|
| `/api/crm/contact-workspace` GET/POST | `crm_workspace_contact_id(p_location uuid,p_thread uuid) → text`; `crm_workspace_profile(p_location uuid,p_contact text) → jsonb`; `crm_workspace_execute(p_location uuid,p_command jsonb) → jsonb`; `crm_workspace_activity(p_location uuid,p_contact text,p_filters jsonb DEFAULT '{}') → jsonb`; HTTP `{workspace,thread_id?}` |
| `/api/crm/custom-data` GET/POST | `crm_custom_snapshot(p_location uuid,p_scope text DEFAULT 'location',p_subject text DEFAULT NULL) → jsonb`; `crm_custom_execute(p_location uuid,p_command jsonb) → jsonb`; HTTP `{data}`; merge preview uses these plus exact thread lookup and returns `{preview}` |
| `/api/crm/pipelines` GET/POST | `crm_sales_snapshot(p_location uuid) → jsonb`; `crm_sales_execute(p_location uuid,p_command jsonb) → jsonb`; HTTP `{data}` |
| Existing Contacts/lists | `crm_contacts_snapshot(p_location uuid) → jsonb`; `crm_contacts_execute(p_location uuid,p_command jsonb) → jsonb`; custom filter validation remains internal |
| Existing workflow consumer contract (not activated) | `crm_sales_event_feed(p_location uuid,p_after timestamptz DEFAULT '1970-01-01',p_after_id uuid DEFAULT zero UUID) → jsonb`, max 100 event rows; overlap/deduplication required, no new consumer installed |

Arguments **names**, overloads, return shape and error behavior matter to PostgREST,
not just SQL signature existence. No build or generic health response proves
these endpoints work for signed-in staff.

## Object-level inventory

`inventory.json` is the exact machine-readable companion: every function
declaration in the three sources, every created table, exact prerequisite
signatures, historical CRM call graph and source SHA-256s. Historical versions
are a conservative transitive dependency set, **not** a migration execution
list or a current-state claim. Follow non-CRM scheduling helpers, trigger
functions and their full definitions from the catalog inspection before approval.
Dynamic body patches are not fully represented by a static call graph.

### Required existing relations and critical columns

Names below are in `public`, except `auth.users`. UUIDs are actual PostgreSQL
UUIDs; JSON data is jsonb; timestamps are timestamptz unless catalog review shows
an explicitly compatible representation. `inventory.json` includes initial table
declarations with column types/defaults/FKs; later ALTERs remain in hashed source
evidence. **The inspected catalog, not that initial DDL, determines compatibility.**

| Relations | Required columns/read or write surface |
|---|---|
| `locations`, `crm_locations` | `locations.id,tenant_id,name`; CRM `location_id,tenant_id,connection`; authorization/pilot helpers also read workflow/connection settings. Preserve all configuration. |
| `auth.users`, `staff_locations`, `crm_operators` | users `id,raw_user_meta_data,email,phone`; staff `user_id,location_id`; operator `user_id,tenant_id,location_id,access_role`. No auth/user or staff grant writes. |
| `tenants`, `coaches`, `super_admins` | Token-hook prerequisites: tenants `id,slug`; coaches `user_id,tenant_id,is_active`; super admins `user_id`; family `role` also contributes. `custom_access_token_hook(jsonb)` is invoked transitively for owner eligibility; inspect its actual body and all further dependencies. |
| `families`, `kids` | families `id,tenant_id,primary_location_id,parent_user_id`; kids `id,family_id,first_name,last_name`. Exact joins only; no sibling/name inference. |
| `memberships` | `id,tenant_id,kid_id,plan_name,plan_type,status,sessions_remaining,started_at`; optional JSON-read expiry/subscription/cancellation fields preserved. Read-only evidence, no billing mutation. |
| `bookings`, `crm_evaluation_services` | bookings `id,tenant_id,location_id,kid_id,status,session_type_id,crm_prospect_id`; timestamps inspected through `to_jsonb`; evaluation service `location_id,session_type_id`. Existing booking/attendance observers remain authoritative. |
| `crm_threads` | `id,tenant_id,location_id,family_id,kid_id,phone,data,created_at`; JSON stage/revision/recipient/consent/STOP/history shapes must be validated. Profile edits update destinations and revisions, not protected identity. |
| `crm_contact_profiles` | `location_id,contact_id,data,version,updated_by,updated_at` and unique `(location_id,contact_id)`. Source profiles retained. |
| `crm_contact_lists` | `id,tenant_id,location_id,user_id,name,filters,scope,version,updated_at`; existing smart-list RLS retained; new stage-reference trigger protects all writers. |
| `crm_actions`, `crm_activity` | actions `location_id,key,thread_id,payload,state,actor,created_at`; activity `id,location_id,thread_id,actor,kind,evidence,created_at`. Existing audit evidence read, not reconstructed. |
| `crm_suite_records` | `id,tenant_id,location_id,kind,external_key,data,created_at,updated_at`; inspect unique metadata keys, workflow/run/template/list dependencies and historical JSON. |
| `crm_outbox` | `id,location_id,thread_id,logical_key,body,status,reason,attempted_at,created_at`; adds nullable `destination_snapshot text`, no historical backfill. Inspect existing queue guards. |
| `crm_google_send_attempts` | `id,location_id,message_id,status`; exact suite email linkage; preserve provider correlation/history. |
| `crm_messaging_attempts` | `id,location_id,thread_id,actor_id,channel,endpoint,body,subject,status,created_at`; immutable endpoint and recipient-review guards coexist with lifecycle protections. |

No custom PostgreSQL enum/domain is introduced. Candidate columns use UUID,
text/text[], boolean, integer/bigint, numeric(18,2), date, jsonb, timestamptz and
identity/sequence types. Existing type domains, nullability, check constraints,
indexes and defaults must be compared, not assumed equivalent.

### New objects / modifications

- Workspace: `crm_contact_workspace_events`; indexes
  `crm_contact_workspace_timeline`, `crm_workspace_family_threads`; private
  `crm_workspace_normal_activity` view; nullable outbox snapshot column;
  workspace identity/profile/execute/activity functions; recipient/outbox/attempt
  guards; preserved Contacts and Google reply aliases; hardened
  `crm_reply_identity_allowed(jsonb)`; guarded patch to `crm_execute_core`.
  Patch requires its exact recipient-check needle, otherwise the transaction
  fails. Review the saved complete before/after core definition, not a substring
  alone; already-patched/partial states need separate review.
- Custom data: `crm_custom_catalog`, `crm_custom_values`, `crm_custom_history`,
  `crm_custom_revision` sequence, generated history identity sequence,
  `crm_custom_stable_key` index; catalog access/subject/validation/dependency/
  snapshot/execute functions, Contacts filters/aliases, outbound wording trigger.
- Sales: `crm_sales_pipelines`, `crm_sales_stages`, `crm_sales_contacts`,
  `crm_sales_opportunities`, `crm_sales_events`, `crm_sales_commands`; indexes
  `crm_sales_one_default`, `crm_sales_semantic`, `crm_sales_legacy_thread`,
  `crm_sales_board`, `crm_sales_contact`, `crm_sales_event_cursor`; sales contact,
  snapshot, impact, event feed, execute and observer helpers; final Contacts
  projection and custom subject extension. **No `crm_sales_map_local` RPC.**
  Default pipelines/stages and mapped opportunities are created only by the
  separately approved scoped mapping body inside the coordinated transaction.

### Security, search paths and grants

- Every new table enables RLS and revokes PUBLIC/anon/authenticated direct access;
  no permissive table policy is added. Definer functions enforce location access.
  Owner/service/superuser bypass behavior must be understood; RLS alone is not
  the RPC authorization boundary. Existing list SELECT/RLS is retained.
- Function search paths are fixed `public,pg_temp`; owner must be the reviewed
  trusted migration role, with safe CREATE privileges on `public` and temporary
  relation shadowing considered. Do not make a staff role the function owner.
- Most access/mutation functions are SECURITY DEFINER; immutable validators/
  pure predicates/wording helper use invoker semantics. Exact `prosecdef`,
  volatility, owner and config must match the inspected definitions.
- Candidate's final ACL pass removes all non-owner EXECUTE grants on the
  created/replaced functions and captured aliases, then grants only the exact
  authenticated allowlist in `inventory.json`. Google reply reason alone gets
  service-role EXECUTE. Internal helpers/aliases/trigger functions get no client
  grants. No staff/location/operator grants or identities are seeded.
- Unusual default table/sequence grants for the executing owner block installation.
  Generated history sequence has explicit client/service revocation. Inspect
  role inheritance: an indirect owner/BYPASSRLS grant is a stop condition, not
  something a REVOKE can safely repair here.
- New workspace/custom audit tables and sales event log are append-only **by
  client permissions**, not immutable to database administrators.

## Trigger and lock interaction review

| Trigger / table | Timing and effect |
|---|---|
| `crm_workspace_outbox_guard` / outbox | BEFORE insert/update: snapshot new destination; old snapshot/thread/location immutable; corrected or mismatched queued SMS held |
| `crm_workspace_attempt_guard` / Google and normal attempts | BEFORE insert/update: lock exact thread; reject redirected historical attempts or corrected destination at queue/begin |
| `crm_custom_outbound_wording` / normal attempts | BEFORE insert/update: reject unresolved merge references except inbound records |
| `crm_sales_list_reference_guard` / lists | BEFORE insert/update filters/location: Contacts advisory lock and active-stage share locks; block unknown/archived references |
| `crm_sales_event` / opportunities | AFTER insert/update: durable before/after event; true no-op has no event |
| `crm_sales_thread_sync` / threads | AFTER insert/update data/family/kid: synchronize **only** mapped legacy deal; independent siblings untouched |
| `crm_sales_legacy_details` / suite records | AFTER insert/update data: source/next-action/due changes update mapped deal only |

Compare all other triggers, alphabetical order for same timing/event, FK effects,
and RLS in `inspect.sql` output. In particular preserve `crm_messaging_old_queue_guard`,
native booking/enrollment/workflow stage emitters, and any recipient protections.
Mapping inserts sales rows/events only; it does not update threads or call
`crm_suite_emit`, so mapping itself does not enroll workflows. Later staff changes
to mapped stages retain the existing stage emitter, potentially creating workflow
work; the cutover/acceptance plan must prevent processors from dispatching it.

Workspace corrections lock pending normal attempts, Gmail attempts, outbox, then
threads. Custom commands use `crm-custom:<location>`. Sales uses booking-tenant,
CRM-location, then Contacts-location locks; list writers share Contacts lock.
Candidate cutover uses a release advisory lock plus SHARE ROW EXCLUSIVE source/
identity relation locks, including auth-user/role-evidence tables; quiesce affected
writers first and explicitly approve possible login-metadata write blocking.
No auth credential column is read by the source digest. Deadlock or timeout means
abort/review, not retry with a longer unbounded timeout.

## Contacts composition and exact identity

Required installation order: **workspace → custom data → sales composition**.
Final public snapshot → stable `crm_contacts_snapshot_before_sales` →
`crm_contacts_snapshot_before_workspace` (original smart-list snapshot) →
`crm_contacts_snapshot_base` (original Contacts projection). Stable sales
composition applies workspace fields and custom values directly; it must never
call `crm_contacts_snapshot_before_custom` or recapture the public sales wrapper.
`crm_sales_contacts_for` calls the stable before-sales leaf, NOT public snapshot.
Mutation chain is public custom execute → before-custom workspace execute →
before-workspace original smart-list execute → execute-base. Calls returning the
public snapshot terminate through the stable leaf above. Verify both snapshot and
execute paths in rehearsal, including list saves and repeated installation orders.

Fresh-install candidate rejects all prior before-* aliases and workspace/custom/
sales helper installations. A full replay stops safely; only the scoped mapping
is idempotent. Do not remove that guard to accommodate a partial release.

Contacts: `family:<uuid>` only for exact same tenant + primary location and
consistent kid/family relation; otherwise `thread:<uuid>`. New independent contacts
are `sales:<uuid>`; they can hold custom data, but the existing workspace HTTP
editor accepts family/thread IDs only. Do not claim full workspace profile/
activity editing for sales-only contacts. Existing opportunity UUID is the thread
UUID, **not** suite metadata row UUID. New independent deals get their own UUID;
custom values use that UUID without being copied to sibling deals.
