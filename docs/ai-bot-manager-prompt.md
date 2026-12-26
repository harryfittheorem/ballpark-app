You are working in a repository I open in VS Code. We are building, from scratch, an "AI Bots" manager inside this app's CRM area: staff create, configure, test, version and monitor AI chatbots without code changes. The bots must use Anthropic Claude only (no Gemini, no OpenAI). Nothing from any previous project is available here. Treat this document as the full specification.

## PRODUCT GOAL
One simple place where a non-technical manager can: create a bot, write its persona and rules, add business knowledge, choose what actions it may take, test it safely, publish a version, roll back, and see what it costs and how well it performs. The first real channel will be SMS booking conversations; a built-in test chat comes first.

## HARD RULES
1. Work in phases. After each phase: run typecheck, lint and tests, summarise what changed, and STOP for my approval before the next phase.
2. Phase 0 is plan-only: do not create, edit or delete files, and do not run migrations or install packages until I approve.
3. Use the stack and conventions already in this repo (language, framework, database, auth, UI components, test runner). If the repo has no suitable stack for a feature, propose options in Phase 0 and wait.
4. The Anthropic API key lives only on the server in an environment variable (ANTHROPIC_API_KEY). Never expose it to the browser, never log it, never commit it. Show env variable names only.
5. Safety checks stay OUTSIDE the model and run on every send path: opt-out suppression, quiet hours, bot status, and a check for newer inbound messages immediately before sending.
6. Everything that costs money or sends a message must be idempotent: a retry or a timeout must never produce a second send or a second booking.
7. Additive, reversible database migrations. Small commits per phase, on a new git branch.

## MODEL TARGET AND API FACTS (verify against the official Sonnet 5.5 and Haiku 5.5 migration guides on platform.claude.com before coding; report any difference)
- Models: claude-haiku-5-5 (cheap default for simple messages) and claude-sonnet-5-5 (stronger, for complex or high-stakes messages). Haiku 5.5 has a fixed ID with no alias. Keep the model list in a database catalog so adding a model later needs no code change.
- Sampling: do not send temperature, top_p or top_k to these models (non-default values return 400). Do not build a temperature control for them.
- Prefill: end every request with a user turn; a final assistant message returns 400.
- Forced tool_choice: Sonnet 5.5 rejects "any" and named-tool forcing (400). Use tool_choice auto and say in the prompt when to call a tool. Haiku 5.5 accepts forced tool choice, but then there is no thinking block.
- Thinking: both models run adaptive thinking by default; thinking tokens count toward max_tokens and are billed as output; a response can hit max_tokens before any text. Sonnet 5.5 rejects thinking type "disabled" (400): to turn thinking off, send thinking {"type":"between_tools"} (low, medium or high effort only; no display or budget_tokens). Haiku 5.5 does not document turning thinking off: use adaptive thinking with a low effort level. Default effort is high, which is too costly for SMS: start at low or medium and tune with the evaluation suite.
- Put these differences in one per-model "capabilities" definition inside the model catalog (supports sampling, thinking-off mode, allowed effort, forced tool choice, price). No other code should hardcode model quirks.
- Tool loops: within one turn, append each assistant response to the message list exactly as returned, including thinking blocks (even empty ones), before adding tool_result blocks; keep the conversation append-only within the turn. Store only plain text per message in the database and rebuild history from it each turn.
- Parse responses by block type, never content[0]. Use text blocks for the reply and ignore thinking blocks.
- Stop reasons: on max_tokens with no usable text, retry once with a higher limit and log it (do not hand the customer to a human for that). Handle stop_reason "refusal" explicitly: send nothing risky, log it, escalate to a human.
- Do not write prompts that ask the model to put its reasoning inside <thinking> or <reasoning> tags (it can trigger a refusal category).
- Tokenizer: these models count about 30 percent more tokens for the same text than older Claude models; budget limits and cost estimates must use real usage numbers from the API, not word counts. Minimum cacheable prompt is 512 tokens.
- Prices (USD per million tokens; re-check at https://platform.claude.com/docs/en/about-claude/pricing and seed the catalog from them): claude-haiku-5-5 input 0.10, output 0.50 (prompts up to 100k tokens; 0.50 / 2.50 above), cache write 0.125, cache read 0.01. claude-sonnet-5-5 input 2, output 10, cache write 2.50, cache read 0.10.
- Use prompt caching for the system prompt: keep it byte-stable between messages and place changing data (date, availability, contact name) after the cached block.

## ARCHITECTURE REQUIREMENTS (the decisions to make in Phase 0 must satisfy these)
- Bots: many bots per location or account. A bot has an immutable VERSION history; a version is a full snapshot of every setting. Conversations are pinned to the version that started them; an admin can explicitly move open conversations to a newer version.
- Version settings: persona and rules, greeting/opener, fallback and escalation messages, language, default and escalation model, effort level, max reply tokens, history limit, max tool loops, enabled tools and their allowlists, guardrails, handoff rules, quiet hours, knowledge sources.
- Message pipeline (inbound -> reply): durable raw event log with dedupe key -> claim the event atomically (no double processing across workers or restarts) -> deterministic checks before any model call (opt-out keywords, bot status, quiet hours, rate limits, conversation state, message limit) -> build prompt -> route model -> Claude call with tool loop -> sanitise output -> final recheck (opt-out, quiet hours, newer inbound) -> send with a durable idempotency key and a stored delivery checkpoint -> log. A timeout after the provider accepted a message must never trigger a blind second send.
- Channel adapter interface: send, receive/webhook verify, contact lookup. First adapter: a built-in test chat (no external provider). SMS provider adapter comes later in its own phase; do not hardcode any provider into the core engine.
- Tool registry: each tool has a name, JSON schema, handler, per-bot enable flag, allowlist configuration, and audit logging. Side-effecting tools are never replayed on retry. The booking tool must verify by reading the booking back before creating another. Until a real calendar/CRM integration is chosen, implement tools against a mock provider interface.
- Knowledge: per-bot sources (FAQ, text, URL, file) versioned with the bot and injected into the cached prompt with a visible token estimate. No vector search or embeddings in this build: Claude does not produce embeddings, so adding them needs a separate decision from me.
- Cost ledger: every model call writes model, input, output (including thinking), cache-read and cache-write tokens, rate used, estimated cost, latency, route reason, bot version, conversation. Keep SMS delivery costs separate. Spend caps per bot and per organization (daily, monthly) are checked before every model call; propose the simplest approach that guarantees a hard cap within one in-flight call per worker. Behaviour at the cap is configurable: pause and hand off to a human, or alert only. Warn at 80 percent.
- Router per bot: off | rules (default) | rules_plus_classifier (off unless evaluations show the savings beat the extra call). Escalate from Haiku to Sonnet on signals such as upset customer or refund/complaint/legal wording, multiple constraints or multi-step requests, a failed tool call, a failed output check, many turns without progress, or admin-defined keywords. Message length alone is not a signal. Stickiness is conversation-scoped with a configurable reset rule. Log every routing decision with its reason.
- Opt-out: deterministic, configurable keyword handling (STOP, UNSUBSCRIBE, CANCEL, END, QUIT and similar) before any model call, with a durable suppression state that blocks every send path including queued, retried and proactive messages. Flag it for review by whoever owns compliance.
- Human handoff: escalation tool and rules, pause the bot while a human handles the conversation, configurable auto-resume, and auto-pause when staff reply from the CRM if the channel exposes that event.
- Security: roles and permissions follow the app's existing auth; validate all inputs; treat customer messages and knowledge text as untrusted (prompt-injection rule in the system prompt, tools constrained by allowlists, never let model output choose a recipient or an arbitrary URL); redact personal data in logs.

## PHASE 0: PLAN ONLY
Inspect the repository and tell me:
a) What this app is, its stack, database, auth, UI library, test setup, deployment target, and whether it already has contacts, calendars, conversations or messaging code I can reuse.
b) What is missing or unclear that you need from me before building (for example: SMS provider, calendar system, where webhooks can be received, hosting).
c) A proposed architecture and data model that satisfies the requirements above, in this repo's conventions: tables and fields, module layout, API routes, UI pages.
d) The phases below with file lists, risks and an effort estimate each, and anything you would change or reorder.
Wait for my approval.

## PHASE 1: FOUNDATION
Data model and migrations; model catalog with capabilities and prices; a single Claude client wrapper used by every model call (builds parameters from capabilities, parses blocks by type, handles max_tokens retry, refusal and transient API errors at the API-call level only, records usage to the ledger); cost calculator; secrets handling.
Acceptance: unit tests for the cost calculator and wrapper (including max_tokens and refusal paths) using a mocked Anthropic client; one real smoke call to each model with a trivial prompt, without printing keys.

## PHASE 2: BOT ENGINE AND TEST CHAT
Prompt assembly; conversation state and history; tool-use loop with thinking-block handling; message pipeline with idempotent claim, deterministic pre-checks (opt-out, quiet hours, status, rate limits), output sanitiser and delivery checkpoint; channel adapter interface with the built-in test channel; tool registry with a mock calendar provider and an escalate_to_human tool.
Acceptance: end-to-end test conversations on the test channel that book a mock appointment, escalate, and obey STOP; replaying the same inbound event twice sends one reply.

## PHASE 3: AI BOTS TAB (MANAGER UI)
New "AI Bots" tab in the CRM navigation. Bot list; bot editor with Overview, Brain (models, effort, limits), Persona and Rules, Knowledge, Actions, Guardrails and Handoff, Test (chat console showing model used, tokens, cost and route reason per message), Versions (publish, diff, rollback) and Usage. Publish gate: a version cannot go live until the regression scenarios pass, unless an admin overrides with a logged reason. Plain-language labels and short helper text, written for a non-technical manager.
Acceptance: a manager can create a bot, test it, publish version 1, edit, publish version 2 and roll back, without touching code.

## PHASE 4: ROUTING AND SPEND CAPS
Rules-based router, stickiness, routing log; spend caps and warnings with the configured behaviour; model-comparison mode in the Test tab that runs the same scenario on two settings side by side.
Acceptance: tests show simple messages go to Haiku and flagged ones to Sonnet; the cap blocks further calls in a test.

## PHASE 5: KNOWLEDGE AND ACTIONS
Knowledge manager with versioning and token estimates; actions panel with per-bot toggles and allowlists; real integrations for the tools only after I choose the calendar/CRM provider, each with an adapter, audit rows and idempotency.

## PHASE 6: SMS CHANNEL
After I choose the provider: SMS adapter with webhook verification, send with idempotency key and delivery status, opt-out sync with the provider, quiet-hours hold and release, and staff-reply auto-pause if supported.

## PHASE 7: ANALYTICS, EVALUATION AND TRACES
Dashboard per bot: conversations, booking rate, escalation rate, average turns to book, latency, tokens, cost per conversation and per booked appointment, model mix, routing reasons, with date filters and CSV export. A regression evaluation suite (simple FAQ, upset customer, multi-step booking, STOP, tool error, budget cap reached, long reply, refusal handling, held-for-quiet-hours then released) that powers the publish gate. A replayable conversation trace showing bot version, knowledge used, route decision, tool calls and delivery outcome.

## QUALITY BAR
Strict typing, input validation on every route, tests for each phase's acceptance criteria, no secrets in code or logs, clear error messages in the UI, accessible and responsive pages using the repo's existing components.

Start with PHASE 0 only.
