# Facility navigation consolidation

## Route inventory

All existing destination pages, aliases, authorization checks and CRM transports
are retained. The facility roles share the grouped navigation; coaches retain
their existing permission-filtered navigation.

| Portal destination | Existing route or view |
| --- | --- |
| Home → Dashboard, Today | `/owner`, `/owner/dashboard`; `/owner/today` remains an alias |
| Members → Member Directory | `/owner/members`, including existing `/owner/players/:id` detail links |
| Members → Memberships & Billing | `/owner/billing` |
| Members → Follow-up | New `/owner/follow-up` hub, linking the six original screens below |
| Members → Session Packs | `/owner/packs` |
| Follow-up → Payments | `/owner/failed-payments` |
| Follow-up → Retention & attendance | `/owner/at-risk`, `/owner/missing-in-action`, `/owner/cancellations` |
| Follow-up → Session packs | `/owner/expiring-packs`, `/owner/low-balance-packs` |
| Operations → Appointments, Evaluations Due | `/owner/appointments`, `/owner/evaluations` |
| Operations → Lead Calendars | Role-local `/crm?view=calendars`; existing live availability boundary and separate staging link remain explicit |
| Settings → Membership Plans | `/admin/memberships/plans`, retaining existing page authorization |
| Training Playbook | `/training`, directly from its own rail destination; course navigation unchanged |
| Reports → Marketing | Role-local `/marketing`; local `tab=calendar`, `tab=ads`, `tab=resources` remain functional |
| Reports → Lead Conversion | Role-local `/crm?view=reports`, including its existing evidence and source links |

Other Reports, Operations and Settings destinations retain their existing
role-specific routes. Admins do not receive owner-only member or report pages.
Their existing Home, coaches, check-in, waivers, rewards, messages and training
video pages remain available.

## CRM view mapping

- Leads: `overview`, `inbox`, `contacts`, `pipeline`.
- Conversation tools: `conversation-tools`, accessible from the conversation
  and Ask or jump; Conversations remains the selected primary destination.
- Operations: `calendars`.
- Reports: `reports`.
- Settings: `workflows`, `journeys`, `audiences`, `recovery`, `rollout`, `settings`.

The portal supplies the only navigation menu and brand. Facility switching and
channel status remain in a compact contextual control. Standalone staff,
staging and explicit legacy CRM interfaces keep their independent navigation.
Corporate template-library grants continue to select the restricted corporate
workspace rather than private CRM.

Historical `nav_section` query hints cannot override the canonical section.
Follow-up details select Follow-up while retaining a detailed breadcrumb.
Ask or jump includes the secondary follow-up and conversation-tool destinations.
Desktop, compact rail and mobile drawer consume the same destination map.

## Network access

Network Overview is not part of facility Home. The separate Franchisor view
retains its existing links and existing server-side `super_admins` check.
No grants or authorization decisions were changed.

## Home data

Home reuses its existing queries. No speculative queries were added. Payment,
retention and pack follow-up precede today's bookings and actual collected
payments, shortcuts, then business metrics and history.

Unused demo constants, assumed utilization and the assumption-based forecast
were removed from this presentation. Home requests strict source-error handling:
failed reads show the existing explicit unavailable-data error screen instead
of being converted to zero. Other callers retain their existing behavior.
Unavailable retention remains labeled unavailable.

## Verification

- `npm --prefix portal run typecheck`: passed.
- `npm --prefix portal run build`: passed.
- Targeted navigation, CRM rendering/interface and theme checks: 81 of 83 passed.
  The two existing unrelated failures remain:
  - `Payments has history/action navigation and truthful merchant and empty states`
  - `client-side package navigation resets balances and sends overrides only to the selected package`
- Updated checks cover the canonical map, every supported CRM view, preserved
  routes and tabs, role boundaries, query/history navigation, original follow-up
  links, Home ordering, strict unavailable-data handling and inbox states.
- Anonymous requests to Follow-up, CRM reporting and Network Overview redirect
  to authentication.
- Offline fixtures rendered the real components with production CSS at desktop
  and mobile widths, in dark and light themes, including the mobile drawer.
  These are synthetic layout fixtures, not live data or signed-in browser
  verification. Authentication was not bypassed.

To reproduce offline fixtures after a production build:

```sh
node portal/tests/render-facility-navigation.cjs
```

The disposable HTML goes to ignored `generated-artifacts/facility-navigation`.
No fixture route is added to the application. Nothing was published.
