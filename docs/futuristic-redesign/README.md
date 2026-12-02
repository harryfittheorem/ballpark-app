# Futuristic portal redesign — directions for approval

**Status: APPROVED: the client chose Gold Glass (December 2026).** Implement the web portal redesign using the Gold Glass direction and its [SPEC](../../artifacts/mockup-sandbox/src/components/mockups/futuristic-gold-glass/SPEC.md). Aurora and Command Deck are kept for reference only.

Client decisions for implementation:
- **Gold Glass is the look:** both dark and light themes, the left-side navigation panel (section icons plus a destinations shelf, collapsible), breadcrumbs, the top progress bar, and the loading system (the baseball loader, skeletons and page transitions).
- **Include "Ask or jump" (Cmd/Ctrl+K)** in the real portal. The client liked it. In the real portal it should search real pages and members. Any "ask" answers must come from existing data, never canned demo text, and it must never take an action on its own.
- **UI/UX and navigation only (web portal).** Do not change any existing functionality, data, routes, permissions or the mobile app. Every existing page and link must keep working.

Every direction keeps the existing gold identity (dark #2D2B2A / #1C1B1A / #0F0E0E, gold #F1E5AD / #E8D89A / #B8A268) and Oswald + Inter. Each one comes in a dark theme and a matching warm cream/ivory light theme with deep-gold accents.

All mockups are in `artifacts/mockup-sandbox/src/components/mockups/` and are laid out on the design canvas as a grid. Each row is one direction and theme. The columns are: Shell + Cmd K, Owner Dashboard, Members list, Member detail, and Motion & states. The top row shows the current portal as the "before" reference.

| Direction | Concept | Mockups | Token / motion spec |
| --- | --- | --- | --- |
| Gold Glass | Layered smoked-gold glass panels lit softly from behind. Translucent, calm and premium, with weighted motion. | `futuristic-gold-glass/` | [SPEC](../../artifacts/mockup-sandbox/src/components/mockups/futuristic-gold-glass/SPEC.md) |
| Command Deck | A dense, grid-locked console with thin gold rules and monospace numbers. Keyboard-first, with fast mechanical motion. | `futuristic-command-deck/` | [SPEC](../../artifacts/mockup-sandbox/src/components/mockups/futuristic-command-deck/SPEC.md) |
| Aurora | Stadium-lit depth with floating cards and gold light that blooms behind them. Spatial, fluid motion. | `futuristic-aurora/` | [SPEC](../../artifacts/mockup-sandbox/src/components/mockups/futuristic-aurora/SPEC.md) |

Current-look audit (the "before" notes): [AUDIT](../../artifacts/mockup-sandbox/src/components/mockups/futuristic-baseline/AUDIT.md)

## What every direction shows
- The navigation model: a collapsible icon rail with grouped sections (Home, Members, Leads, Marketing, Reports, Operations, Settings), a Ctrl/Cmd+K command palette for pages and members, breadcrumbs, and a thin top progress bar.
- A clickable prototype. The rail, member rows, breadcrumbs, palette (arrow keys, Enter and Esc), rail collapse and the dark/light toggle all work, with a page transition and a skeleton before content loads.
- The shared baseball loader restyled for the direction, skeleton states, and default/hover/pressed/focus/disabled specimens for buttons, nav items, table rows and inputs, plus a replayable page transition.
- Each spec covers color tokens for both themes, the type scale, radius, elevation/glow, blur, motion timings and easings, reduced-motion behaviour, and WCAG AA contrast ratios.

The mockups use only placeholder demo data that matches the current portal's demo data. They make no portal or mobile app changes.

## Portal implementation (Gold Glass, dark theme)
The approved Gold Glass shell is now live in the web portal. It changes UI and navigation only: routes, permissions, data and page behaviour are unchanged.
- **Navigation:** a glass section rail with a destination shelf, built from the same destinations as before (owner and admin grouped sections; the coach and franchisor menus keep their permission filtering). It can be collapsed to an icon rail. The mobile menu, focus trap and skip link are preserved.
- **Ask or jump (Ctrl/Cmd+K, or the top-bar and rail buttons):** searches the pages the signed-in role can already open, plus players and parents for owners through the existing tenant-scoped family list. Guided questions only link to real pages (for example, Payment Follow-up shows the real paused count). Nothing is changed or sent.
- **Feedback:** a breadcrumb, a thin gold progress line during navigation, a soft page arrival, and a Gold Glass baseball loader with skeletons for owner, admin and coach pages.
- **Theme:** dark only for now. A light theme needs the pages that use hard-coded brand colours to move to shared tokens first.
- Styles live in `portal/app/glass.css` (`gx-` classes, in the components layer so Tailwind utilities still win).
