# Web portal speed — before and after

See the [Dec 23 Clubhouse rehearsal and release gates](clubhouse-dec23.md) for the newer measurements.

Measured on 2026-12-02 against a **production build** of the portal
(`cd portal && npm run build && NODE_ENV=production npx next start -p 5100`),
with `node scripts/measure-portal-speed.mjs http://localhost:5100 <runs>`.
Values are medians of 7–9 warm requests, in milliseconds, from the workspace
to the development Supabase project. The owner pages use the demo owner
fixture and coach sessions uses the staff trainer fixture.

- **First byte**: when the browser can start painting. After this work it is
  the section shell plus a page-shaped loading screen.
- **Complete**: when the whole streamed page, including data, has arrived.

## Server timings

| Page | First byte (before → after) | Complete, full load | Complete, in-app navigation |
| --- | --- | --- | --- |
| Owner dashboard | 136 → 82 | 307 → 289 | 273 → 270 |
| Members | 115 → 71 | 236 → 217 | 196 → 191 |
| Member detail | 118 → 87 | 659 → 549 | 603 → 609 |
| Schedule | 123 → 82 | 301 → 289 | 233 → 246 |
| CRM page | 122 → 91 | 146 → 126 | 115 → 124 |
| Training page | 60 → 54 | 61 → 55 | 43 → 50 |
| Training data (`/api/training`) | 148 → 122 | — | — |
| Coach sessions | 161 → 138 | 164 → 157 | 149 → 147 |

Run-to-run noise on "complete" times is about ±30 ms. The clear gains are:

- **First byte is 30–40% faster** on owner pages. Every section and major
  sub-page now has a loading screen, so the shell and a skeleton shaped like
  the coming page stream immediately (for example, the members skeleton
  arrives at about 120 ms while the full page lands at about 300 ms).
- **Fewer auth round trips per request.** Layouts and pages share one
  verified user check per request instead of each calling the auth server.
  Independent reads (tenant name and paused-payment count in the owner
  layout, the super-admin lookup in HQ, coach capabilities and staff access
  in the coach layout) start in parallel with verification and are used only
  if they match the verified identity.
- The CRM's suite request now starts alongside `/api/crm` and is reused by the
  suite panel instead of being requested twice. The demo fixture has no CRM
  grant, so the client-side CRM waterfall is not timed here.

Pages whose complete time did not move are bound by their own database
queries, which this work intentionally left unchanged.

## Bundle sizes (first-load JavaScript)

| Route | Before | After |
| --- | --- | --- |
| `/coach/assignments/[id]` (video player) | 401 kB | 111 kB |
| `/training` | 146 kB | 129 kB |
| `/owner/enroll` (kiosk, Stripe) | 125 kB | 119 kB |
| `/owner/crm` | 186 kB | 186 kB |
| `/owner/dashboard` | 117 kB | 118 kB |
| Shared by all pages | 102 kB | 103 kB |

The video player, Stripe payment step and Training's builder, import,
reporting, rules, paths, assignments and ordering panels now download only
when opened.

## Click feedback

- Every button and summary gets an immediate pressed state; route changes
  show the top progress bar and then the page-shaped skeleton.
- The shared `Button` shows its spinner and blocks repeat clicks while a form
  server action runs or while an `onClick` promise is pending. The owner
  `OButton` gained the same promise tracking and a `loading` prop.
- Plain submit buttons in admin, coach and sign-out forms use `FormSubmit`,
  which disables the button and shows the spinner while the action runs.
- The coach role selector stays pending until the save finishes; Apply on
  coach hours and revenue reports shows "Applying…" while the report loads.

## Recommendation

The Replit preview runs `next dev`, which compiles each route on first visit
and ships unminified code, so it will always feel slower than the published
app. To judge speed, use a production build as above (or the published app)
rather than the development preview.
