---
name: CRM theme isolation
description: Why staging theme overrides must not depend on global stylesheet load order.
---

Treat the approved light CRM experience as a separate theme boundary, with
stronger root specificity than the shared legacy dark CRM theme.

**Why:** Next.js can load shared global CSS chunks in an order different from
the apparent component import order. Equal-specificity theme roots allowed the
old cream text and dark background to override the light experience, leaving
conversation text almost invisible on white cards.

**How to apply:** Do not fix theme conflicts by rearranging imports alone.
Keep theme variables, inherited foreground/background and native color scheme
isolated at the experience root. Check both stylesheet orders and text contrast,
while verifying that the production legacy theme remains unchanged.

Also give critical inbox text (contact names, selected-contact headings and
message bodies) explicit scoped foregrounds. Root-only cascade tests passed
while the creator still reported invisible names; descendant readability needs
its own checks rather than being inferred from theme-variable tests.

Shared portal `Card` (dark `bg-darker`) is reused inside the light CRM; it needs an explicit light override under `.crm-integrated`, otherwise CRM sections render as dark boxes with dark (invisible) headings.

**Current state (Dec 2026):** the approved CRM (`.clubhouse-crm.crm-integrated`) maps its scoped variables onto the portal `--ui-*` tokens, so it follows dark/light like the rest of the portal; the legacy root (no `.crm-integrated`) must stay pixel-identical. Components shared by both interfaces render both loaders, toggled by `crm-approved-only` / `crm-legacy-only` classes, instead of branching on props.
**Why:** CorporateWorkspace and other legacy entry points share these components, and the client required the legacy version unchanged.
**How to apply:** scope every new CRM style under `.crm-integrated`; the theme test resolves token values against both theme blocks in both stylesheet orders, so assert `var(--ui-…)` in colour tests rather than hex.
