---
name: Web redesign direction
description: Client's chosen futuristic direction for the web portal redesign and its scope limits.
---
The client chose **Gold Glass** (December 2026) for the web portal. This means the left-side glass navigation panel, breadcrumbs, top progress bar, futuristic loading, and dark and light themes. The client also liked "Ask or jump" (Cmd/Ctrl+K) and wants it in the real portal.

**Why:** the user said: "Gold glass design we are going with... Do not change any functionality - this is only UI/UX, navigation change for web version. you can add Ask or jump search."

**How to apply:** the redesign is visual and navigation only, on the web portal. Keep every route, permission, data flow and mobile behavior unchanged. Ask or jump must use real pages and members and must never act on its own. The mockups and SPEC are in the mockup sandbox `futuristic-gold-glass/` folder. The decision is also recorded in `docs/futuristic-redesign/README.md`.

Themes: dark (default, exact original hex values) and light, chosen by `data-theme` on `<html>` from a cookie. All colours flow from one token file; the legacy JS brand tokens now hold `var(--ui-*)` strings, so never append hex alpha to them (use the alpha helper) and resolve to a real colour for canvas/third-party widgets. The paper-ink text colour stays unthemed because white-background coach forms rely on it. The approved CRM interface now follows the portal tokens in both themes (see crm-theme-isolation.md); the legacy CRM interface keeps its original skin untouched. Keep shell CSS inside `@layer components`; unlayered rules beat Tailwind utilities like `md:hidden`. Two navigation tests (Payments page, package navigation) already failed before the redesign.

**One loader everywhere:** the client wants only the Training Playbook baseball loader/spinner across the portal ("dont use different loaders... use it everywhere. Be consistent in design"). It now lives in the shared UI kit loader (global classes), and Training imports it from there; don't invent new loader visuals. The navigation test harness can't load CSS modules, so components it imports (e.g. owner UI primitives) must not import training/ui directly. Dashboard widgets must match the mockup closely; the client noticed when they didn't.

**One shell frame:** portal roles and HQ share a single glass frame (rail, drawer, top bar, palette hotkey, progress, optimistic active state). Extend that frame rather than giving an area its own shell. **Why:** the task asked HQ to match the portal shell exactly; forks drift.

**Facility Home excludes network oversight:** Network Overview must not appear under facility Home; franchise/network oversight belongs in a separate workspace.

**Why:** the user explicitly requested its exclusion from Home during the navigation review.

**How to apply:** preserve authorized franchise access separately rather than deleting network features or changing permissions.
