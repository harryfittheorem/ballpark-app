# AI Bots Phase 6, Stop A: bot replies to known contacts by text

Branch `portal/my-work`, local commit only (no push, no merge). Twilio is mocked in every test. Nothing was run against the shared Supabase project.

## What is built

- **Text channel** (`lib/crm/ai-bots/channels/sms-twilio.ts`). Bot replies go out through Twilio using the location's existing connection.
  - Each send is recorded in `crm_messaging_attempts` before Twilio is called, with the delivery id as the attempt id, so a retry never sends twice.
  - A Twilio 4xx means "failed, do not retry". Error 21610 (the customer replied STOP) puts the thread on STOP.
  - A 5xx or timeout means "unknown". Reconcile then searches Twilio's message list for that text. If nothing is found after 10 minutes, the send is marked failed and is not resent.
- **Inbound texts reach the bot** (`lib/crm/messaging-callback.ts`, `lib/crm/ai-bots/sms-inbound.ts`). After the existing webhook has stored the text, it is passed to the bot.
  - This step never throws, gives up after 5 seconds, and ignores Twilio resends.
  - It runs only when `AI_BOTS_ENABLED=true`.
- **Who the bot may text.** Every bot text must answer a text that contact sent in the last 24 hours. This is the narrow "replying to their text" permission: no consent flag is changed.
  - STOP holds, the contact gate and the existing location send rules all still apply. They run in SQL, outside the model.
- **Staff reply pauses the bot.** When a staff member texts a contact after the bot was enabled for them, the bot stops answering that contact. It resumes only when someone presses Enable.
  - Workflow and bulk sends do not count as a staff reply.
- **No booking on real texts.** Real text conversations never get the calendar actions. The bot hands booking requests to the team. The test chat keeps them.
- **Turning on real texts** (bot Overview tab, "Reply to real texts"). This needs:
  - the bot to be on;
  - a bot spending limit (day or month);
  - the location's text channel to be live.

  The database enforces all three (AIB02, AIB03, AIB04). Turning the bot on now also needs a spending limit, and the last limit of an active bot cannot be removed. Pausing a bot turns real texts off.
- **Spending-alert emails** through Resend, sent by the worker to owners and admins. They contain no contact data, and an idempotency key makes each one send at most once.
- **Inbox.** Bot texts show as outgoing and are labelled "AI bot".

SQL is in `supabase/pending/ai-bots/20261222000000_crm_ai_bots_sms.sql`, with its rollback and test. It is added to the rehearsal script and has not been applied anywhere.

## Checks

| Check | Result |
|---|---|
| `tsc --noEmit` | pass |
| ESLint, AI Bots, callback and inbox code | 0 errors (10 warnings that were already in `CRMInboxExperience.tsx`) |
| `npm run test:ai-bots` | 149 of 149 pass (15 new) |
| SQL parse: migration, rollback and test | pass |
| Staging SQL rehearsal | not run (needs staging) |
| Production build `npm run build` | **fails, and it failed before this work too**: `node:crypto` from `lib/crm/forms-intake.ts` reaches the browser through `CRMFacebookLeadAds.tsx`. No browser file imports a new Node module. |
| Lockfile | 8 `package-firewall.replit.local` entries, the same 8 as on `main`. None are new. |

Two older tests checked the booking day rules on an SMS conversation. They now run in the test chat, because real texts no longer book.

## Answers to the questions before building

**Mobile check without a paid lookup.** No free method can tell a US mobile from a landline. The plan for Stop B is:

- trust the inbound text itself, which proves the number can send and receive texts;
- add a format check:
  - `+1` numbers only, in E.164 form;
  - area code and exchange start with 2 to 9;
  - reject N11, toll-free 8XX, 900 and 976 numbers, and 555-01XX;
  - reject short codes, letter sender IDs, non-US numbers and our own number.

Twilio Lookup is paid and is not used. No new library is added.

**Resend.** It is set up in code (`lib/email.ts`, using `RESEND_API_KEY` and `RESEND_FROM_EMAIL`), and many owner routes use it. Whether the keys are set in Replit is unknown. The AI Bots alerts make their own request, because the shared helper logs the recipient and subject.

## Findings to decide on

1. **Which `crm_messaging_receive` is live is unknown.**
   - The 2026-12-17 migration changes the parameter order. Postgres normally refuses that, so the migration may never have applied.
   - If it did apply, incoming texts take the status branch and are not stored, so they would never reach the bot either.
   - Please check the live definition on staging before Stop B; the first-text design depends on which version is live.
2. **One uncertain send blocks all texts at a location.** This is existing behaviour of the send rules, and bot sends share it. If Twilio times out on a bot text, staff texts at that location wait until reconcile settles it (at most about 10 minutes).
3. **Staff reply detection** uses staff text attempts on the thread. A staff reply logged another way, for example by phone, does not pause the bot.

## Blocked on staging or credentials

- the SQL rehearsal;
- a real Twilio send and status callback;
- a real Resend email;
- checking the screens against real data.

## Next: Stop B

First texts from new numbers. It includes:

- the database guard that keeps "Also talk to new numbers who text first" off until the `inbound_sms` intake change is applied;
- Unknown first texts, auto-deleted after 30 days (configurable);
- a list of everything else that stores a stranger's number or text;
- the "Wrong number / spam" action.
