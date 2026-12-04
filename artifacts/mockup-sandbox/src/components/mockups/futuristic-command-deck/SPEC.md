# Command Deck

**Layout paradigm: instrument-grid operating console. Mood: precision industrial / champagne telemetry.** A fixed, numbered navigation rail anchors eight adjoining telemetry cells and hard-edged work panels; Oswald labels and tabular figures turn the familiar gold brand into an owner’s command station. Depth is structural rather than atmospheric: one-pixel rules, restrained surface offsets, immediate state changes, and short horizontal page indexing.

## Theme tokens

| Token | Dark | Light | Usage |
|---|---|---|---|
| `--bg` | `#0F0E0E` | `#F2EDDF` | Workspace canvas, inputs |
| `--surface` | `#1C1B1A` | `#FAF6E8` | Rail, panels, topbar |
| `--raised` | `#252321` | `#EAE3D0` | Selected row, skeleton base, pressed |
| `--soft` | `#24221D` | `#EDE5D1` | Active nav, table header, callouts |
| `--text` | `#FAF6E8` | `#2D2B2A` | Primary text |
| `--muted` | `#B0ABA2` | `#655D50` | Secondary text, metadata, labels |
| `--gold` | `#F1E5AD` | `#735B21` | Gold text, rules, charts, focus |
| `--goldfill` | `#E8D89A` | `#E8D89A` | Primary action fill; text `#2D2B2A` |
| `--line` | `#494338` | `#C9BEA2` | Structural one-pixel borders |
| `--success` | `#ACCA90` | `#466226` | Active, collected, healthy |
| `--warning` | `#E9BC70` | `#805618` | Medium risk, intervention |
| `--danger` | `#EA998B` | `#9D382C` | High risk, failed payments, validation |
| `--info` | `#9BBED3` | `#34617A` | Informational status |
| Overlay | `rgba(15,14,14,.73)` | Same | Command palette scrim |
| Shimmer | `rgba(184,162,104,.133)` | Same | Translating skeleton highlight |
| Focus ring | `#F1E5AD` | `#735B21` | 2 px solid / 3 px offset |

All palette variables are scoped to `.cd`; theme switches through `data-theme`. `_group.css` owns imports, tokens, and all shared styling. No global `index.css` changes.

## Type

| Role | Family | Size / line | Weight | Tracking |
|---|---|---|---|---|
| Page title | Oswald | 36 / 43 px | 500 | .01em, uppercase |
| Profile title | Oswald | 34 / 41 px | 500 | .01em, uppercase |
| Panel title | Oswald | 16 / 24 px | 500 | .045em, uppercase |
| Body | Inter | 12 / 18 px | 400 | 0 |
| Primary table text | Inter | 11 / 16.5 px | 600 | 0 |
| Table values | Inter | 10 / 15 px | 400 | 0 |
| Secondary detail | Inter | 9–11 / 13.5–16.5 px | 400 | 0 |
| Eyebrow / section index | IBM Plex Mono | 10 / 15 px | 500 | .09em, uppercase |
| KPI | IBM Plex Mono | 29 / 38 px | 500 | -.06em |
| Financial total | IBM Plex Mono | 26 / 39 px | 500 | -.04em |
| Status / chart ticks | IBM Plex Mono | 9 / 13 px | 500 | .035em |

## Geometry, depth, effects

| Property | Value |
|---|---|
| Frame | Designed at 1280 × 800; document scrolls |
| Rail / collapsed | 212 px / 64 px; sticky 100dvh; internally scrollable |
| Topbar / content | 58 px / 27 px horizontal inset |
| Layout | Four-column, two-row KPI matrix; chart + attention 1.65:1; detail 1.4:1 |
| Radius scale | 0 px controls, panels, avatars; 50% baseball orbit only |
| Borders | 1 px structural; 2 px selected rail edge |
| Elevation | Flat panels; palette `0 24px 80px #0F0E0E66`; toast `0 8px 28px #0F0E0E44` |
| Glow | None |
| Blur | Palette scrim only: 3 px backdrop blur |
| Mobile | Below 768 px: icon rail, two-column KPIs; all content panels single column; tables scroll horizontally |

## Motion

| Interaction | Timing / easing | Behaviour |
|---|---|---|
| Hover | Immediate surface/border snap; opacity 80 ms linear | No lift or free-floating translation |
| Press | 60 ms linear | `translateY(1px)` |
| Page transition | 160 ms `cubic-bezier(.2,.8,.2,1)` | Opacity 0→1; X 7→0 px |
| Navigation preparation | 380 ms | Skeleton replaces content, top progress active |
| Palette open | 120 ms, same cubic-bezier | Opacity + 7 px horizontal index |
| Skeleton shimmer | 1,300 ms linear infinite | Highlight translates X −100→100%; no background-position animation |
| Baseball | 1,200 ms `steps(16)` infinite | Rotation; gold dashed stitches |
| Orbit | 1,600 ms linear infinite reverse | Counter-rotation; no glow |
| Progress | 800 ms linear infinite | 2 px bar; 40%-width segment translates −100→350% |
| Reduced motion | No animation or transition | Static skeleton, baseball/orbit, progress segment; content swaps directly after preparation |

## Navigation and interaction

| Area | Contract |
|---|---|
| Rail | All owner destinations from `portalNavigation.ts`, locally reproduced; seven numbered groups; Home and Members navigate directly; remaining groups expand; all destinations are reachable |
| Keyboard | Ctrl/Cmd+K palette; arrows + Enter select results; Escape closes; Ctrl/Cmd+backslash collapses rail |
| Palette | Opens over dashboard with `tyl`, Tyler Johnson result plus quick page destinations; global page/member search; modal focus held on input |
| Breadcrumbs | Workspace returns to dashboard; Members returns to directory |
| Member directory | Athlete/parent/email search; status, plan, risk, program filters; name, engagement, MRR sort; checkboxes; row keyboard Enter + click open record |
| Theme | Live topbar toggle, scoped variables; dark/light wrappers differ only by initial theme |
| Forms | Editable parent, email, phone, age; parent/email validation; cancel restores saved values; changes persist in mounted prototype |
| Prototype boundaries | In-memory data, no backend calls. CSV export works. Invitations explicitly say no email is sent. Payments are illustrative. Other modules have designed placeholder/loading panels. |
| Motion board | Static five-state matrix plus live inputs/buttons/nav, replayable navigation, loader, three skeleton types, recoverable error + retry |

## Contrast (WCAG relative luminance)

| Text / background | Ratio |
|---|---|
| Dark primary `#FAF6E8` / `#1C1B1A` | 15.90:1 |
| Dark secondary `#B0ABA2` / `#1C1B1A` | 7.53:1 |
| Dark gold `#F1E5AD` / `#1C1B1A` | 13.55:1 |
| Dark danger `#EA998B` / raised `#252321` | 7.03:1 |
| Light primary `#2D2B2A` / `#FAF6E8` | 13.02:1 |
| Light secondary `#655D50` / `#FAF6E8` | 6.00:1 |
| Light deep gold `#735B21` / `#FAF6E8` | 5.98:1 |
| Light danger `#9D382C` / raised `#EAE3D0` | 5.40:1 |

Body/metadata pairs remain above AA 4.5:1 across base, panel, soft, and raised surfaces. Charts combine fill contrast, gold outlines, and text labels; risk/status always includes text, not color alone.
