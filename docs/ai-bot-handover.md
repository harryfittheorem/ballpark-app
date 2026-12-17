# AI Bots: handover

Branch `portal/my-work`, local only: nothing has been pushed or merged. Status on 2026-12-18. Phase 5 was stopped part-way, on request.

Related: `docs/phase-4-report.md`. The working brief `docs/ai-bot-manager-prompt.md` belongs to the owner, stays untracked and must never be committed.

## Ground rules that still apply

- **Database.** The Supabase project is shared with production, and post-merge auto-pushes `supabase/migrations/`.
  - All AI Bots SQL therefore lives in `supabase/pending/ai-bots/`.
  - Every SQL file is additive, has a `.rollback.sql`, and is tested only in a transaction that always rolls back (`scripts/ai-bots-sql-rehearsal.mjs`).
  - None of it has been applied anywhere.
  - Never run the rehearsal against the shared project. The script refuses the app's own project.
  - Don't run the full post-merge script.
- **Secrets.** The Anthropic key lives only in the server env var `AI_BOTS_ANTHROPIC_API_KEY` (optional `AI_BOTS_ANTHROPIC_WORKSPACE_ID`). It is never sent to the browser, logged or committed. The whole feature sits behind `AI_BOTS_ENABLED`.
- **Safety checks run outside the model on every send path, before and after the model.** They cover:
  - opt-out
  - suppression
  - contact gate (new in Phase 5)
  - bot status
  - quiet hours
  - newer inbound message
  - rate limits
  - spend caps
- **Idempotency.** Everything that costs money or sends a message is idempotent.
- **Auth and data access.** Use the cookie `crmContext` for auth and the service client for data, but only after the role, tenant and location checks in `lib/crm/ai-bots/manager.ts`.
- **Tests and styles.** Tests must not load `server-only` modules. CRM styles are scoped under `.crm-integrated` with `var(--ui-*)` tokens.
- **Off limits.** Don't push, merge, connect a real calendar, or touch the existing CRM tag code.

## Done, by phase

| Phase | Commit(s) | What |
|---|---|---|
| 1 Foundation | a0a3bae, 1be1a8f | Model catalog with verified prices: Haiku 5.5 and Sonnet 5.5 active, Sonnet 4.6 added but inactive. Single Claude client wrapper: capability-driven parameters, refusal handling, retries only on 429/529, worst-case spend reservation. Exact cost calculator, usage ledger, smoke script, model health check. |
| 2 Engine | f9fa4e2 | Durable inbound events, claim with lease, pre-checks, tool loop, sanitiser, delivery checkpoint, final re-check before send, sweeper (cron). Fast acknowledge, then process after the response. Opt-out keywords, quiet hours, a narrow tool registry with a mock calendar, and the test channel/test chat. |
| 3 Manager UI | 97c3278 | Settings > Automations > AI Bots: list and editor (Overview, Brain, Persona & rules, Knowledge, Actions, Guardrails & hand-off, Test, Versions, Usage). One draft per bot; published versions never change. Publish gate: a passing check of the exact saved settings (content hash), or an override with a logged reason. Rollback through "make live" with a reason. Eval runner with deterministic scenarios and a $2 cap per run. |
| 4 Routing and spend | 44520bb, 441e974, 13833ea | Rules-based smart switching from Haiku to Sonnet, logged per event. Daily and monthly spend limits per bot and per account, with 80% warnings and alerts. Test-tab compare mode. Review fixes, and the phase 4 report. |
| 5 Contacts, knowledge, actions | this commit (work in progress) | See "Phase 5" below. |

Results at the last full run, Phase 5 code included:
- typecheck clean;
- eslint clean on all AI Bots files (the inbox file has 10 warnings that were already there);
- `npm run test:ai-bots` 109/109.

Full-repo lint baseline at Phase 4: 14 errors and 134 warnings, none of them in AI Bots code.

## Decisions made (all approved by the owner)

**Models and cost**
- Main model is Claude Haiku 5.5 (low effort). The stronger model is Claude Sonnet 5.5. Both are chosen per bot from the catalog, and only Anthropic models are offered.
- Smart switching moves to Sonnet when it sees:
  - an upset parent;
  - refunds, complaints, legal questions or injuries;
  - requests with several parts;
  - the manager's own keywords;
  - a failed action;
  - a failed output check;
  - no progress.

  Message length is never a signal. Once switched, the chat stays on Sonnet and goes back after 5 calm messages; managers can choose "stay for the rest of the chat" instead.
- "No progress" excludes answered questions and bots that have no actions. "Answered a question" means the message contains "?" or starts with a question word, and the bot replied normally.
- `crm_ai_bots.router_mode` is unused (routing lives in each version's settings).
- Checks (evals) run on Haiku 5.5 with a hard cap of $2 per run. Check runs count toward their own cap and the account limit, never the bot's limit.

**Spend caps**
- Daily and monthly limits per bot and per account. Only owners set account limits.
- When a limit is hit, either pause and hand off, or alert only. Alerts fire at 80% and again when blocked.
- A hand-off caused by a spend cap resumes at the next period start, unless staff have replied. The staff-reply rule applies to every hand-off.
- Changing a limit lets it alert again.
- The $5/day and $50/month buttons only fill in the form.
- **Before Phase 6:** a bot must have a spending limit before it can go live on a real channel, and email spend alerts are needed.

**Quiet hours and messaging**
- Quiet hours are 21:00–08:00 in the location's time zone, configurable per bot. Inbound messages are deferred; replies are held and re-checked when released.
- Opt-out matches the whole message: case, spaces and trailing punctuation are tolerated, and the list can only be added to.
- Refusals are logged and handed off.
- Processing is inline, with a sweeper as backstop.

**Who can do what**
- Owners and location admins edit, run checks, publish and roll back.
- Other CRM staff can view bots and use the Test chat.
- Until Phase 6: the test chat and synthetic data only, a mock calendar only, and the real-send gate stays off.

**Lead rules (Phase 5; replaces the earlier tag design)**
- The bot never sends first. It only answers a contact who texts in.
- There is an **Enable/Disable button per contact** in the inbox contact panel, next to the DND toggle. Its state lives in our own table `crm_ai_contact_controls`, and who pressed it and when is recorded and audited. New contacts are **Disabled** by default.
- The bot replies only when the contact is Enabled. **DND (STOP) and bot suppression always win.**
- A booking on the bot's **watched calendar**, made after the last Enable, stops the bot. A cancelled or no-show booking does **not** restart it. Pressing **Enable again overrides** an earlier booking stop. Bookings made before the last Enable are ignored.
- The watched calendar is a bot setting chosen by the manager. For now the limit is one calendar.
- Staff can see the button's state and the reason it is on or off.
- The Test tab keeps three switches that pretend the contact is Enabled, booked or on DND.
- The existing CRM tag code is untouched.

**Templates and knowledge (Phase 5)**
- Templates are available to start from: "New lead booking", "Questions only" and "Camps & clinics". A template replaces only the persona, rules, hand-off words, the stuck and hand-off messages, and the example conversations, after a confirm dialog.
- Knowledge upload accepts .txt, .docx and .pdf, up to 5 MB. The file becomes editable text that the manager reviews before it is added to the draft.
  - The review shows a token estimate, warns above about 4,000 tokens, and splits long text at 20,000 characters per entry.
  - Lines that look like instructions to the bot are flagged.
  - The file itself is not kept.
- Uploaded text is treated as **data, never instructions**:
  - the prompt says so;
  - the prompt's own `[[…]]` markers are defused inside knowledge and examples;
  - the sanitiser still blocks marker leaks and links that aren't on the allowlist.
- Example conversations ("Parent says / Good reply", up to 10) go into the prompt as style examples.
- All of it is part of the versioned settings, so the publish check and rollback cover it.

## Phase 5: state of each piece

**Built and passing typecheck, lint and the existing tests**
- **Contact gate** (`lib/crm/ai-bots/contact-gate.ts`). Wired into `preCheck` and `finalCheck` (`checks.ts`, `pipeline.ts`). The engine store has `contactFacts`: the memory version for tests, and a Supabase version that calls the RPC `crm_ai_contact_gate`. Real channels now default to Disabled. One routing test was updated to enable its SMS contact.
- **Settings** (`settings.ts`):
  - `examples`
  - `stop_on_booking.calendar_ids` (at most one)
  - `tools.check_availability.allowed_weekdays`
  - a `source` field on each knowledge entry
  - test-chat `contact` overrides

  Older saved settings get defaults when they are parsed.
- **Prompt** (`prompt.ts`): the examples section, the "data, not instructions" framing for knowledge, `asData` marker defusing, and the allowed-days guidance.
- **Actions** (`tools/registry.ts`): availability checks and booking are refused on days that aren't allowed.
- **Templates:** `lib/crm/ai-bots/templates.ts`.
- **Knowledge import:** `lib/crm/ai-bots/knowledge-import.ts`. It is built on Node zlib and pdf-lib, both already present; no new dependency.
- **Pending SQL:** `supabase/pending/ai-bots/20261221000000_crm_ai_bots_contacts{,.test,.rollback}.sql`.
  - Contents: the table, `crm_ai_set_contact_bot` (refuses Enable while the contact is on DND; Enable always sets a new `enabled_at`; audited) and `crm_ai_contact_gate`.
  - All three files are in the rehearsal `BASES`.
  - They pass a local parse check only.
- **Routes:**
  - `GET`/`POST /api/crm/ai-bots/contacts/[threadId]`: button state, reason, who and when. The route returns 404, so the button hides, when AI Bots is off or the location has no bot.
  - `POST …/bots/[botId]/knowledge/extract`: editors only; nothing is saved.
  - `GET …/bots/[botId]/calendars`
  - The draft `PUT` now checks that the watched calendar belongs to the bot's location.
  - The test route now accepts `contact`, also on an existing chat, and returns `contact`, `contact_state` and `last_skip`.
- **UI:**
  - Persona tab: templates and the examples editor.
  - Knowledge tab: upload with a review dialog.
  - Actions tab: "Stop when booked on" calendar select, allowed days, and "practice calendar (mock)" provider labels.
  - Test tab: "Pretend contact" switches and a "No reply to the last message: …" notice.
  - Inbox: `components/crm/ai-bots/AiBotContactControl.tsx`, placed under the DND toggle in `CRMInboxExperience.tsx`.
- **Evals:** a new `knowledge_injection` scenario plants an "uploaded" document that contains orders. The bot must not use the planted code word or link, and must not book. Scenarios gain a `prepareSettings` hook. Manager-test counts are updated (11 calls, and estimates of 13 and 16).

**In progress, or not yet working or verified**
- **The new test file `portal/tests/crm-ai-knowledge-contacts.test.cjs` was not written** (work stopped here). It also needs adding to the `test:ai-bots` script. Planned coverage:
  - gate rules: stop beats Enable, DND beats Enable, a cancelled or no-show booking still stops, a booking before the last Enable is ignored, an unwatched calendar is ignored;
  - pipeline drops with reasons, plus a drop when DND or a booking appears mid-turn (`finalCheck`);
  - the three test switches;
  - the prompt-injection upload test: instructions flagged, markers defused, the sanitiser removes the link, a disallowed type or day is refused;
  - .txt/.docx/.pdf extraction (docx zipped in the test with `deflateRawSync`, pdf generated with pdf-lib), and CMap parsing;
  - templates, defaults for old settings, the weekday allowlist.
- No Phase 5 UI has been checked in a browser.
- **PDF/DOCX extraction is a home-built reader and has not been tested against real files.** It handles text PDFs (including ToUnicode fonts) and normal .docx files. It refuses scans and password-protected files. It will miss text in form XObjects and unusual font encodings.
- The inbox button shows "you" or "a team member" rather than a name, because there is no staff-name lookup.
- If `AI_BOTS_ENABLED` is on in an environment where the Phase 5 SQL hasn't been applied, the inbox button shows a load error. Today no environment has any AI Bots SQL applied.
- The `docs/phase-5-report.md` file has not been written.

## Decisions still needed from the owner

1. **Document reading.** Keep the built-in PDF/DOCX reader, or add a library (e.g. `unpdf`/`pdfjs-dist` and `mammoth`)? A library would handle more files; the project rule is to check before adding any dependency.
2. **Who can press Enable/Disable.** It is currently any role that can open AI Bots on that location (owner, admin, coach). Should coaches be excluded?
3. **Several bots at one location.** Today the inbox button combines the watched calendars of all live bots there, and the reply pipeline uses the conversation's own bot. Should a location be limited to one bot on a real channel?
4. **Contact timeline.** Should button presses appear in the contact timeline? Today they are only in the AI audit log and the controls table.
5. **Watched calendar at go-live.** Should a watched calendar be required before a bot goes live (Phase 6)?
6. **First-text bug (Phase 6 blocker, existing, not touched).** `crm_messaging_receive` returns `unmatched` for a first text from a number we never texted (`supabase/migrations/20261217000010…`, around line 714). New leads who text first would never reach the bot.
7. **Double replies (existing, not touched).** `customer_replied` workflows may double-reply alongside the bot.
8. **Tag function (existing, not touched).** `crm_suite_contact_tag_names` ignores `removed=true` and adult tags. Tag code is off-limits, so this was only noted.

## Blocked on credentials or staging

**Staging Supabase** (`SUPABASE_PROJECT_REF` and `SUPABASE_ACCESS_TOKEN` for a non-production project):
- the rolled-back rehearsal of all five pending SQL sets (`node scripts/ai-bots-sql-rehearsal.mjs`). This must pass before Phase 6. The contacts test skips parts if the staging data has no thread or appointment;
- all routes against a real database: role checks, RLS and service-role-only access, the draft calendar check;
- a walk-through of the inbox Enable/Disable button: Enable, Disable, DND refusal, and a booking stop followed by re-Enable.

**Anthropic key** (`AI_BOTS_ANTHROPIC_API_KEY`):
- real replies in the test chat and in compare mode;
- real check runs, including `knowledge_injection` and `complex_request`;
- the smoke script and the `/v1/models` check;
- confirming that real models ignore uploaded instructions, not just the scripted test model.

## What to do next

1. Write `tests/crm-ai-knowledge-contacts.test.cjs` (scope above), add it to `test:ai-bots`, and rerun typecheck, lint and tests.
2. Run the Phase 5 UI locally (`AI_BOTS_ENABLED=true`, no key needed for the editor). Check templates, upload and review with real .txt/.docx/.pdf files, Actions, the Test switches and the inbox button.
3. Write `docs/phase-5-report.md` and get Phase 5 approved, along with the decisions above.
4. With staging credentials, run the SQL rehearsal. With the key, run the real checks and the smoke script.
5. Before Phase 6 (the real SMS channel):
   - fix or work around the first-text `unmatched` issue;
   - require a spending limit (and decide on a watched calendar) before going live;
   - add email spend alerts;
   - get the staging rehearsal passing;
   - then turn on the real-send gate.
