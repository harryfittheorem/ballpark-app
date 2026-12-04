# Aurora — Clubhouse

Aurora is a **spatial instrument-deck layout with a luminous professional-tool aesthetic**. Champagne light crosses warm-black depth behind steady, legible panels; warm ivory turns that same light into a sunlit clubhouse rather than a white admin template. Content settles into focus instead of snapping into place. `_shared/2030.css`, `NavigationDeck.tsx`, `CommandSurface.tsx`, and `FinancialOverview.tsx` serve all ten entry points.

## 2030 thinking
Research-informed extrapolation, not a claim that the prototype is connected to AI or real-time systems:

- **Material as hierarchy.** Apple’s [June 2025 Liquid Glass announcement](https://www.apple.com/newsroom/2025/06/apple-introduces-a-delightful-and-elegant-new-software-design/) separates navigation from content. Adopted restrained glass for the floating control plane, with opaque reading surfaces underneath. No refraction across financial data.
- **Professional spatiality.** [Linear’s October 2025 exploration](https://linear.app/now/linear-liquid-glass) prioritizes ProKit-style clarity. Adopted edge light, inset highlights and shallow elevation—not WebGL, parallax tables or perspective-distorted text.
- **Context without surprise.** [Pixelmatters’ 2026 analysis](https://www.pixelmatters.com/insights/7-ui-design-trends-to-watch-in-2026) highlights spatial hierarchy and contextual disclosure. Seven stable, labeled sectors expose one destination shelf at a time. Never reorder a facility owner’s daily tools. Compact mode lowers the deck without hiding access.
- **AI-native, human-controlled.** “Ask or jump” combines member/parent search, all owner destinations, explicit demo-history items, suggested retention/forecast questions and canned explanations. Nothing sends messages, charges cards or silently acts. Keyboard-first rather than gesture-only.
- **Data as an instrument.** Focusable revenue bars explain their composition. Five dimensional towers reveal program economics on hover/focus/tap. Collected cash, baseline forecast and conservative net remain distinct. Ambient status breathes but explicitly says local demo, not live data.
- **Discarded:** floating 3D windows, continuously shifting menus, neon spectacle, translucent body copy, hover-only information and autonomous billing. They add risk rather than speed.

## Color system
Scoped to `.aurora-app`; dark is the default, `data-theme="light"` switches live.

| Token | Dark | Light | Use |
|---|---|---|---|
| base | #0F0E0E | #EEE8D8 | Canvas, inputs |
| panel | #1C1B1A | #FAF6E8 | Floating content surfaces, palette |
| raised | #2D2B2A | #E7DFCC | Elevated surface tint |
| text | #FAF6E8 | #2D2B2A | Primary body, values, headings |
| muted | #B7B1A6 | #68604E | Secondary body, labels |
| gold | #F1E5AD | #70581D | Focus ring, key values, active navigation |
| deep | #B8A268 | #806929 | Chart secondary series, detail edges |
| line | rgba(241,229,173,.15) | rgba(100,78,30,.20) | Borders, grid lines |
| wash | rgba(241,229,173,.065) | rgba(139,111,45,.075) | Hover, chips, nested surfaces |
| success | #B5D094 | #46652B | Active, paid, healthy engagement |
| warning | #EDC17C | #805710 | Attendance, medium risk |
| danger | #F0A398 | #9D3E31 | High risk, failed payment, recovery |
| primary button | #F1E5AD → #D5BF7E | #806929 → #70581D | Main actions |
| primary button text | #2D2B2A | #FAF6E8 | Button labels |

Atmosphere: fixed-to-app radial gold light at top/upper right, an oblique blurred beam, and subtle 22px dot grid. Never place readable text directly on the beam. Focused cards lift into the light; body surfaces remain opaque.

## Typography
Google Fonts import lives only in `_group.css`. Values use tabular numerals where appropriate.

| Role | Family | Size / line-height | Weight | Tracking |
|---|---|---|---|---|
| Page heading | Oswald | 38 / 45.6px | 400 | .01em |
| Profile heading | Oswald | 32 / 38.4px | 400 | .01em |
| Section heading | Oswald | 20 / 30px | 400 | normal |
| Tertiary heading | Oswald | 17 / 25.5px | 400 | normal |
| KPI value | Oswald | 34 / 40.8px | 400 | .01em |
| Body | Inter | 12 / 18px | 400 | normal |
| Member / form | Inter | 11 / 16.5px | 400–550 | normal |
| Table / button | Inter | 10 / 15px | 400–550 | normal |
| Caption / table heading | Inter | 9 / 13.5px | 400–500 | normal |
| Eyebrow | Inter | 9 / 13.5px | 400 | .17em |
| Nav section | Inter | 8 / 12px | 600 | .17em |

## Geometry & optics
| Property | Value / application |
|---|---|
| Radius | 4px chart / 5px chips / 7px fields / 8px buttons / 12–15px nested / 18px panels / 24px deck / 26px command surface / 22px profile avatar |
| Dark elevation | 0 18px 45px -24px rgba(0,0,0,.80) |
| Light elevation | 0 18px 45px -24px rgba(90,68,28,.25) |
| Surface highlight | inset 0 1px 0 rgba(241,229,173,.035) |
| Palette depth | 0 40px 110px rgba(10,8,5,.55); no outer glow |
| Chart glow | Last month only: 0 0 20px rgba(241,229,173,.12) |
| Blur | Deck 24px; command backdrop 9px; atmospheric beam 55px |
| Focus | 2px gold outline, 3px offset; explicit static specimens |
| Frame | 1280×800; full-height chrome, independently scrolling main |
| Grid | Full-width sector deck; 32px content gutters; 4-column metrics, asymmetric 1.65:1 chart/attention; paired financial cards; landscape + program inspector |
| Mobile | Below 768px labeled horizontally scrollable sectors/destinations; single-column content grids; horizontally scrollable tables |

### New optical tokens
| Token | Dark | Light | Purpose |
|---|---|---|---|
| `--deck-radius` | 24px | 24px | Navigation geometry |
| `--optic` | rgba(241,229,173,.28) | rgba(112,88,29,.35) | Specular navigation border, active sector edge |
| `--glass` | 92% panel / transparent | rgba(250,246,232,.96) | Readable control surface |
| `--arrival` | cubic-bezier(.16,1,.3,1) | same | Quick response, soft settling |
| `--program-color` | Per tower: gold, deep, warning, success, muted | Theme variants of same tokens | Tower edge / selected value |

## Motion
Only opacity and transform are animated; never layout properties.

| Event | Duration | Easing / behaviour |
|---|---|---|
| Button hover | 180ms | ease; translateY(-2px) |
| Card hover | 250ms | ease; translateY(-3px) |
| Press | 180ms | ease; translateY(1px), scale(.98) |
| Page transition | 520ms | cubic-bezier(.2,.8,.2,1); opacity 0→1, y15→0, scale .986→1 |
| Navigation skeleton | 420ms | Brief deterministic simulated loading |
| Palette open | 260ms | cubic-bezier(.2,.8,.2,1); y-12→0, scale .96→1, fade |
| Skeleton shimmer | 1600ms loop | ease-in-out; translated light strip |
| Baseball | 2800ms loop | cubic-bezier(.55,.15,.45,.85); rotation |
| Orbit | 2000ms loop | linear reverse rotation |
| Top progress | 1000ms loop | ease-in-out; 2px translated sweep |
| Ambient beam | 18s alternate loop | ease-in-out; translated/rotated light, opacity |
| Sector hover | 220ms | `--arrival`; y0→−3px; no reordering |
| Program inspection | 220ms | `--arrival`; selected beam y0→−7px, opacity .58→1; immediate detail |
| Revenue inspection | 180ms | ease; focused bar scaleX1.12, opacity; immediate accessible value |
| Demo signal | 3200ms loop | opacity 1→.45→1; scale 1→.85→1; explicitly not live |
| Reduced motion | immediate | All animation and transitions removed; static full-width progress line, no drift/shimmer |

## Navigation & prototype contract
| Area | Behaviour |
|---|---|
| Spatial deck | Home, Members, Leads, Marketing, Reports, Operations, Settings sectors; all owner destinations reproduced locally from portalNavigation.ts; contextual shelf scrolls horizontally; compact mode retains labels and every destination |
| Primary routes | Dashboard ↔ Member Directory ↔ selected athlete; 420ms skeleton + top progress, then spatial arrival |
| Other destinations | Individually named polished placeholder, return to working screens |
| Ask or jump | Cmd/Ctrl+K or trigger; pages + members + parents; arrows, Enter, Esc; modal focus loop and restoration; explicit demo history, suggested actions, canned risk/forecast answers, source jumps |
| Breadcrumb | Workspace → Dashboard; Members → directory |
| Theme | Live top-bar toggle; both preview sets use the same shared implementation |
| Directory | 15 original demo athletes; status, plan, risk, program + search; sortable headings, row selection, CSV export, keyboard Enter to profile |
| Editing | Native required/email/phone validation; save updates local member contact; cancel discards; notes append locally |
| Forms | Invitation and booking demonstrate validated flows, explicitly marked prototype-only |
| States | Skeleton, empty filter results, error/retry specimen, disabled, focus, hover, pressed, loader, transition replay |
| Dashboard inspection | Revenue bars and program towers use native buttons with focus/tap parity; program inspector announces via polite live region |
| Financial data | Collected $75,800; auto-pay 94.7%; overdue $1,240; 3 failed payments; package MRR $70,560; baseline forecast $71,971 (rounded ×1.02); signups +$1,960; active at-risk exposure $1,130; conservative net $69,430 |
| Demo reconciliation | Preserve original headline $80,400 and 8 at-risk athletes. Four supplied active medium/high-risk records total $1,130 exposure; paused/cancelled records excluded. Package percentages total 89% in source: preserved, not normalized. Tower heights encode MRR with a 38px readability floor. Different headline/percentage basis is stated in UI. |
| Data | Original supplied portal demo names, programs, headline KPIs and revenue series; payment rows explicitly illustrative; no API requests or backend changes |

## Contrast checks (WCAG relative luminance)
Worst-case opaque raised surfaces are used for conservative checks.

| Foreground / background | Ratio |
|---|---|
| Dark primary #FAF6E8 / #2D2B2A | 13.02:1 |
| Dark secondary #B7B1A6 / #2D2B2A | 6.61:1 |
| Dark gold #F1E5AD / #2D2B2A | 11.10:1 |
| Dark danger #F0A398 / #2D2B2A | 6.98:1 |
| Light primary #2D2B2A / #FAF6E8 | 13.02:1 |
| Light secondary #68604E / #E7DFCC | 4.69:1 |
| Light gold #70581D / #E7DFCC | 5.10:1 |
| Light success #46652B / #E7DFCC | 5.01:1 |

Disabled controls and decorative borders are not body-copy contrast targets.

New body labels retain opaque panel/raised surfaces and existing text/muted/gold tokens; no body copy inherits beam opacity. Light body text remains at least 4.69:1 on the darkest reading surface. Only decorative geometry and status dots use opacity effects.

Light program values use `--gold` (not decorative `--deep`, which measures 3.99:1 on raised). `prefers-contrast: more` makes deck materials opaque, strengthens borders and removes backdrop blur. Command-field focus outlines the full input container rather than placing an outline through the text.

## Verification
- All ten named previews captured at 1280×800 on port 80; no error overlays or browser runtime errors.
- Aurora-filtered TypeScript diagnostic command returns no matching output.
- Browser interaction checks: focus/tap program inspection, financial scenario values, canned retention answer, Ctrl+K member lookup and Enter navigation, section destinations, compact mode, source placeholder navigation, mobile document overflow, reduced-motion animation removal, dialog focus loop and restoration.
- All ten existing Aurora canvas frames restored to live with unchanged URLs/geometry and three fresh new-frame actions each.
