# AI Bots — Phase 4 status report (routing and spend caps)

**Branch:** `portal/my-work`, not pushed or merged.
**Commits:**
- `44520bb`: Phase 4 build
- `441e974`: review fixes

**Date:** 2026-12-18
**Status:** Approved. All four fixes requested in review are done and tested.

## What was built

**Smart switching (model routing)**
- A rules-based router chooses the main model (Haiku) or the stronger model (Sonnet) for each incoming message.
- It switches to the stronger model on these signals:
  - an upset parent;
  - refund, complaint, legal or injury wording;
  - a request with several parts;
  - admin-defined switch words;
  - a failed action;
  - a reply stopped by an output check;
  - several turns without progress.
- Message length alone is never a signal.
- Once switched, a chat stays on the stronger model. By default it goes back to the main model after 5 calm messages; managers can choose "stay for the rest of the chat" instead.
- What counts as "no progress": questions the bot answers normally don't count, and nothing counts for a bot with no actions.
- Every routing decision is logged with its reason, once per incoming message. A retried message reuses its original decision.
- The routing settings are saved in the bot version, so the publish check and rollback cover them.

**Spending limits**
- Daily and monthly limits for each bot and for the whole account, checked before every AI call. Only owners can set account limits.
- When a limit is reached, the bot either stops and hands the chat to a person, or keeps going and only records an alert. It also warns at a chosen percentage (80% by default).
- A chat handed off by a spending limit returns to the bot when every blocking limit's day or month has reset.
- Any handoff stays with staff once a team member has replied, including handoffs set to return automatically after a number of minutes.
- Changing a limit mid-period lets the new limit warn and alert again.
- Check runs count toward their own $2 cap and the account limit, never the bot's, so a check can't stop replies to parents.
- The suggested limits ($5 a day, $50 a month) only fill in the form; nothing is saved without Save.
- The Usage tab shows a spending-limits panel and a new "By model choice" breakdown.

**Test tab: compare mode.** Two test chats side by side, the second with a different model, effort, thinking setting or smart switching setting. Each message goes to both chats.

**Checks (evaluations).** A new `complex_request` scenario: a request with several parts must use the stronger model and must book nothing it wasn't asked to.

**Database (pending SQL, outside `supabase/migrations/`)**
- New tables and columns:
  - routing state, plus a handoff time, on conversations;
  - a routing log table;
  - a spend-alerts table.
- New functions:
  - to record routes and turn outcomes;
  - to list and set limits;
  - to reset the warning when a limit changes.
- Phase 1 change: the reservation function now returns when a block ends and leaves check runs out of bot limits.
- The `router_mode` column is marked in the database as unused.
- Each file has a rollback file and a test file that always rolls back.

## Check results (final, on `441e974`)

| Check | Result |
|---|---|
| Typecheck (`tsc --noEmit`) | Clean, 0 errors |
| ESLint, AI Bots lib, routes and components | Clean, 0 problems |
| Full `npm run lint` | 14 errors, 134 warnings. Same as before Phase 4; none in AI Bots files |
| `npm run test:ai-bots` | 109 tests, 109 passed, 0 failed (91 before Phase 4, 102 after the build, 109 after the fixes) |
| SQL parse, local only (libpg-query) | All changed SQL files parse. Full rehearsal script: 252 statements, 47 functions, 14/14 test blocks |

**The acceptance criteria are met in tests against mocks:**
- A simple message goes to Haiku and an upset message goes to Sonnet.
- A spending limit blocks further calls before any AI request is made, and the chat goes to a person.
- The review fixes each have their own tests:
  - a handoff returns at the next local midnight;
  - a staff reply keeps the chat with staff;
  - a changed limit alerts again;
  - check runs skip the bot limit;
  - neutral turns don't count toward "no progress".

## Files changed (`git diff --stat 97c3278 441e974`)

```
 .../crm/ai-bots/bots/[botId]/spend-limits/route.ts | 103 +++++
 .../api/crm/ai-bots/bots/[botId]/usage/route.ts    |   8 +-
 portal/app/api/crm/ai-bots/test/route.ts           |  51 ++-
 .../components/crm/ai-bots/AiBotSettingsPanels.tsx |  60 ++-
 portal/components/crm/ai-bots/AiBotSpendLimits.tsx | 228 +++++++++++
 portal/components/crm/ai-bots/AiBotTestChat.tsx    | 285 +++++++++----
 portal/components/crm/ai-bots/AiBotUsage.tsx       |   4 +
 portal/components/crm/ai-bots/ai-bots.css          |   5 +
 portal/lib/crm/ai-bots/access.ts                   |  10 +
 portal/lib/crm/ai-bots/checks.ts                   |   5 +-
 portal/lib/crm/ai-bots/claude-client.ts            |  13 +-
 portal/lib/crm/ai-bots/engine-store-supabase.ts    |  48 ++-
 portal/lib/crm/ai-bots/engine-store.ts             |  59 ++-
 portal/lib/crm/ai-bots/engine.ts                   |   7 +-
 portal/lib/crm/ai-bots/evals/estimate.ts           |  14 +-
 portal/lib/crm/ai-bots/evals/runner.ts             |   1 +
 portal/lib/crm/ai-bots/evals/scenarios.ts          |  37 +-
 portal/lib/crm/ai-bots/pipeline.ts                 |  73 +++-
 portal/lib/crm/ai-bots/routing.ts                  | 192 +++++++++
 portal/lib/crm/ai-bots/settings.ts                 |  61 +++
 portal/lib/crm/ai-bots/spend.ts                    | 180 +++++++-
 portal/lib/crm/ai-bots/store.ts                    |  26 +-
 portal/lib/crm/ai-bots/text-match.ts               |   6 +
 portal/package.json                                |   2 +-
 portal/tests/crm-ai-manager.test.cjs               |  21 +-
 portal/tests/crm-ai-routing.test.cjs               | 455 +++++++++++++++++++++
 scripts/ai-bots-sql-rehearsal.mjs                  |   2 +-
 .../20261217000000_crm_ai_bots_foundation.sql      |  37 +-
 .../20261217000000_crm_ai_bots_foundation.test.sql |  11 +
 ...20261220000000_crm_ai_bots_routing.rollback.sql |  24 ++
 .../ai-bots/20261220000000_crm_ai_bots_routing.sql | 355 ++++++++++++++++
 .../20261220000000_crm_ai_bots_routing.test.sql    | 173 ++++++++
 32 files changed, 2418 insertions(+), 138 deletions(-)
```

## Still blocked on credentials or a staging database

**Staging database** (`SUPABASE_PROJECT_REF` + `SUPABASE_ACCESS_TOKEN` for a non-production project):
1. The rolled-back rehearsal of all four SQL sets, including the changed Phase 1 reservation function and the new routing tests. This must pass before Phase 6.
2. The spend-limits, test-compare and usage routes against a real database.
3. Role checks: owner, location admin and staff.
4. A walk-through of the acceptance criteria in the UI.

**Anthropic API key** (`AI_BOTS_ANTHROPIC_API_KEY`, ideally in a separate workspace):
1. Real test-chat replies and compare mode.
2. A real check run, including `complex_request` on Sonnet, under the $2 per-run cap.
3. The smoke script and the `/v1/models` check.

## Deviations from the spec (all confirmed in review)

- **No classifier routing.** The "rules plus classifier" mode isn't offered, because no classifier was built.
- **Unused column.** The bot-level `router_mode` column is unused and marked as such; the version setting is the one that counts.
- **What "pause" means.** A blocked call hands that one chat to staff. The bot's status is not changed.
- **Alerts are in-app only.** Email alerts are needed before Phase 6.
- **Phase 1 SQL edited.** The reservation change was made in the Phase 1 pending file, which has not been applied anywhere.

## Decisions recorded in review

- **Spending-limit handoffs** return when the limit resets, unless staff replied. The staff-reply rule applies to every handoff.
- **"Answered a question"** means the message has a question mark or starts with a question word, and the bot replied normally.
- **Suggested limits** ($5 a day, $50 a month) fill in the form only, until the amounts are confirmed.
- **Failed turns** are never re-run.

## Open, for later phases

- Privacy sign-off before Phase 6.
- Texas quiet hours with compliance.
- Access to a staging database.
- An API key in a separate Anthropic workspace.
- How long data is kept.
- The opt-out keyword mismatch with the existing CRM SQL.
- **Before Phase 6:**
  - a bot must have a spending limit before it can go live on a real channel;
  - email spending alerts;
  - the staging rehearsal of all the SQL must pass.
