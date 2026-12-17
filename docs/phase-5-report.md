# AI Bots: Phase 5 status report (contacts, knowledge and actions)

**Branch:** `portal/my-work`, not pushed or merged.
**Commits:** `590aded` (first part), and the commit that adds this report.
**Date:** 2026-12-18
**Status:** Built and tested on mocks. Waiting for approval. Nothing has run against a real database or the real AI model.

## Owner decisions and how they work now

| Decision | What happens |
|---|---|
| Use well-known libraries for PDF and Word files | `unpdf` (Mozilla's PDF reader) and `mammoth` (Word) replace the home-built reader. Scanned and password-protected files are refused with a clear reason. |
| Only people who can use the inbox at a location can press Enable/Disable | The button uses the same access rule as the inbox, checked on the server for that contact's location. |
| One active bot per location | Turning on a second bot is refused with a plain message. The database also blocks it, so two people can't do it at the same moment. |
| Show button presses in the contact timeline | Each Enable or Disable adds an entry to the contact's Activity list, with who and when. |
| Require a watched calendar before a bot goes live | "Turn on" is disabled, with a link to the setting, until the live version watches a calendar. The database enforces it too. |

**How "goes live" was read (please confirm).** It means turning a bot on, or changing the live version of a bot that is already on.
- A bot that is off can still publish a version without a watched calendar.
- A bot that is on can't be rolled back to an older version that watches no calendar. Turn the bot off first.

## What was built

**Who the bot answers**
- The bot never texts first, and new contacts start Disabled.
- An Enable/Disable button sits under DND in the inbox contact panel. It shows the current state, the reason, and who last pressed it.
- DND always wins. Enable can't be pressed while a contact is on DND.
- A booking on the watched calendar stops the bot, even if it is later cancelled or a no-show. Pressing Enable again turns it back on.
- The rules are checked before the AI is called and again just before sending.

**Knowledge, templates and examples**
- Managers can upload .txt, .docx and .pdf files up to 5 MB and 200 PDF pages. They review and edit the text before it joins the draft. The file itself is not kept.
- Lines that look like orders to the bot are flagged in the review.
- If some PDF pages have no text, the review says so.
- There are three starting templates, and up to 10 example conversations per bot.

**Actions**
- Managers choose the watched calendar and the weekdays the bot may offer. Other days are refused, even if the AI asks for them.
- Open times and bookings still use a practice calendar.

**Test tab**
- Three switches pretend the contact is enabled, booked or on DND. If the bot stays silent, the page says why.

## Test results

| Check | Result |
|---|---|
| Typecheck | Clean |
| AI Bots tests | 134 of 134 pass, 25 of them new |
| Lint, AI Bots source files | No errors or warnings |
| Lint, whole portal | 15 errors and 134 warnings, none in AI Bots source files |
| Screen checks in Chrome | 28 of 28 pass, no browser errors |
| Phase 5 SQL files | Valid syntax only; never run on a database |

Notes on lint:
- The total was 14 errors at Phase 4. The extra one is in `next-env.d.ts`, a generated file that is not in git.
- The portal's lint does not cover the `.cjs` test files, old or new.

**What the new tests cover**
- **Who the bot answers:** STOP beats Enable; DND beats Enable; a cancelled or no-show booking still stops the bot; a booking before the last Enable is ignored; a calendar that isn't watched is ignored. DND or a booking that arrives while the bot is writing also stops the reply.
- **Prompt injection:** an uploaded document containing orders is flagged, is passed to the AI as data, and can't get a disallowed link, booking type or day through. These tests use a scripted stand-in for the AI.
- **File reading:** normal, scanned, locked, broken, too large and deliberately harmful files.
- **Going live:** the watched calendar and one-active-bot rules, as far as they run in the portal code.

## Screens checked

The real screens ran in Chrome from a production build of a temporary copy, with made-up data in place of the database.

**Seen working**
- Overview: "Turn on" is blocked without a calendar, and the link opens Actions.
- Persona: templates and examples.
- Knowledge: a PDF made by Chrome, a small generated Word file, and a picture-only PDF that was refused.
- Actions: the watched calendar and weekdays, saved to the draft.
- Test: the switches and the "no reply" reason.
- Inbox button: Enable, Disable, blocked by DND, stopped by a booking, and Enable again.
- Persona, Knowledge, Actions and Test also fit at phone width.

**Fixed along the way**
- Switch labels sat at the far edge of the page, away from their switch.
- The "unsaved changes" bar was see-through, so text showed behind it.
- An empty example gave a technical error message. It now says to fill in the field or remove it. This wording was changed after the Chrome run.

**Not checked**
- Anything that needs a real database: sign-in and roles, saving, real calendars in the list, and the button's saved state.
- Timeline entries as they appear on the contact page.
- The database's own one-active-bot and watched-calendar blocks.
- Real AI replies, and whether the real AI ignores orders in an uploaded document.
- Word and PDF files from Infinite Hitting. Please try a few of your own.
- The inbox button at phone width, light mode, and browsers other than Chrome.

## Known issues

1. **New leads who text first never reach the bot.** The existing message intake does not match a first text from a number the location has never texted. This blocks Phase 6.
2. **Possible double replies.** Existing "customer replied" workflows could answer alongside the bot.
3. **The portal's production build fails in this checkout.** The cause is older code: the Forms and Facebook lead code pulls a server-only module into the browser. The last-fetched `main` has the same code. A one-line change made the temporary copy build. It was not changed here because it is outside AI Bots.
4. **The button shows "you" or "a team member", not a name.**
5. **Some package lock entries point to a Replit-only address,** so a normal install fails outside Replit. This was there before. The new packages use the public address.
6. **The existing tag lookup has two bugs:** it ignores removed tags and adult tags. Tag code is off limits, so it was left alone.

## Blocked

**Needs a staging database** (`SUPABASE_PROJECT_REF`, `SUPABASE_ACCESS_TOKEN`; never the shared project)
- The rolled-back rehearsal of all five SQL sets.
- All pages and routes with real roles and locations.
- The inbox button, the timeline entries, and the two go-live rules in the database.

**Needs the Anthropic key** (`AI_BOTS_ANTHROPIC_API_KEY`)
- Real replies in the Test tab and in compare mode.
- Real check runs, including the uploaded-orders check.
- The smoke script and the model list check.

## Before Phase 6 (real text messages)

1. Fix the first-text problem and settle the double-reply question.
2. Pass the staging rehearsal and the real AI checks.
3. Require a spending limit before a bot goes live, and add email spend alerts.
4. Then consider turning on real sending, with separate approval.
