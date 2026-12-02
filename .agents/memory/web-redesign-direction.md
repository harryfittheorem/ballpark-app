---
name: Web redesign direction
description: Client's chosen futuristic direction for the web portal redesign and its scope limits.
---
The client chose **Gold Glass** (December 2026) for the web portal. This means the left-side glass navigation panel, breadcrumbs, top progress bar, futuristic loading, and dark and light themes. The client also liked "Ask or jump" (Cmd/Ctrl+K) and wants it in the real portal.

**Why:** the user said: "Gold glass design we are going with... Do not change any functionality - this is only UI/UX, navigation change for web version. you can add Ask or jump search."

**How to apply:** the redesign is visual and navigation only, on the web portal. Keep every route, permission, data flow and mobile behavior unchanged. Ask or jump must use real pages and members and must never act on its own. The mockups and SPEC are in the mockup sandbox `futuristic-gold-glass/` folder. The decision is also recorded in `docs/futuristic-redesign/README.md`.

Portal shell is dark-only for now: about 57 pages paint hard-coded brand hex colours, so a light theme would break them until they move to shared tokens. Keep shell CSS inside `@layer components`; unlayered rules beat Tailwind utilities like `md:hidden`. Two navigation tests (Payments page, package navigation) already failed before the redesign.

**One loader everywhere:** the client wants only the Training Playbook baseball loader/spinner across the portal ("dont use different loaders... use it everywhere. Be consistent in design"). Route loaders and inline spinners reuse the training components; don't invent new loader visuals. The navigation test harness can't load CSS modules, so components it imports (e.g. owner UI primitives) must not import training/ui directly. Dashboard widgets must match the mockup closely; the client noticed when they didn't.
