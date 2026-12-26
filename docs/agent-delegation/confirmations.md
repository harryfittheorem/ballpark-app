# Messages and one-tap confirmations

## What asks first
The policy is `portal/lib/agent/confirmCards.ts`. It decides from the tool, its action argument and fresh records:
charges (`pos_checkout_saved_card`, `payment_retry`, `membership_activate`), refunds (`transaction_refund`, `payment_refund_partial`, `pack_update` refund), `payment_waive`, cancelling a scheduled charge, `membership_cancel`, cancelling a camp with registrations (`camp_change` archive), `crm_bulk_message` sends, `followup_bulk_email` to more than one family, going live (`crm_workflow_publish`, publishing an announcement), permanent deletes, live prices, `stripe_connect_disconnect` and `waiver_publish_version`. `cancel_booking` asks only when a session credit could be lost or a late fee applies.
Everything else runs immediately. `portal/tests/ask-immediate-tools.txt` lists those tools; a new write tool fails the test until it is put on one side.

**Camps.** The card cancels the camp through `cancel_camp` and the reply says nobody was refunded or told. It needs `docs/camps/isolated/camp-cancellation.sql`; without it the person is refused before any card. See [camp cancellation](../camps/cancellation.md).

## How it is enforced
1. Role, location, connection and payment-limit checks run first. A refusal never shows a card.
2. The exact arguments, a hash and a snapshot of the records are stored in `agent_confirmations` for 10 minutes. Nothing runs.
3. Ask or jump and mobile confirm with `POST /api/assistant/confirm { confirmationId, decision }`. The model cannot confirm, and neither does typing "yes".
4. External agents repeat the same call with the same arguments plus `confirmation_id` (or `decision: "decline"`).
5. Every check runs again. Changed records give a new summary. One atomic update lets one caller through, and the ledger key is bound to the confirmation, so repeats return the saved result.
6. If an earlier identical action has an unknown result, that result is shown and no new card is offered until it is checked.
Stored arguments are cleared as soon as the confirmation is settled or expired.

**Limitation (release note):** the server cannot prove that a human approved an external agent's second call. It can only require that call, bound to the same person, connection, arguments and record state.

## Storage
`isolated/agent-confirmations.sql` (additive, service-role only) is deliberately not in `supabase/migrations`, because billing-safety holds normal migrations. The owner approved that one file and it was installed on the shared database on 2026-12-22 ([record](confirmations-acceptance-2026-12-22.md)). Any other database needs it too: without it, critical actions are refused with "confirmations aren't turned on yet" and routine work is unaffected. Undo: `drop table public.agent_confirmations;`.

## Messages
Copy lives in `portal/lib/assistant/userMessages.ts`; `outcome.ts` maps ledger results to it, and "what changed" never comes from the model. Links are checked per role and per record (`catalogue.ts`, `links.ts`). MCP results carry the same message as `user_message` with absolute links; machine fields are unchanged.
Logs are one line each, prefixed `[ask]`, with codes and ids only. The "Ref 4F2A9C" shown to a person is the start of the request, operation or confirmation id and is in the same log line as `reference`.

## Repeated submissions
The earlier duplicate-submission fix was not in this code, so its minimum was built here: a repeated request id returns the saved conversation (200), a stale tab gets 409 `task_changed` with the thread and saved chat, and the reason is logged (`repeated_request`, `stale_version`, `turn_pending`). The client now ignores held and text-composition Enter keys. The exact cause of the live double send was not proven; the logged reason will show it.

## Mobile
Routine changes run immediately. Critical ones come back in `confirmations` (and `pending_actions` for installed apps). An installed app that resends the question with `confirmed: true` is told what is still waiting; that never runs anything. Summaries and drafts are read-only.
