# Gold Glass

An instrument-panel workspace seen through overlapping sheets of smoked champagne glass. The hypothesis is that quiet translucency, light-catching edges and weighted motion can make a dense owner portal feel luminous without turning it into a science-fiction control room. Light mode translates the same material into frosted ivory, not white.

## Tokens
| Token / usage | Dark | Light |
|---|---|---|
| Base / canvas | #151413 | #EEE8D9 |
| Glass / cards, chrome | rgba(47,44,38,.67) | rgba(253,250,239,.72) |
| Solid / palette, form controls | #25231F | #F6F1E4 |
| Raised / selection, hover | rgba(65,59,46,.66) | rgba(233,222,195,.76) |
| Primary text | #FAF6E8 | #302C24 |
| Secondary text | #BAB4A5 | #6A604E |
| Gold / active text | #F1E5AD | #71581E |
| Deep gold / bars, seams | #B8A268 | #8C7135 |
| Edge / borders | rgba(241,229,173,.16) | rgba(114,89,31,.22) |
| Success | #B7D398 | #46602B |
| Danger | #EFAC98 | #9B3D2B |
| Warning | #EDC479 | #805A17 |
| Focus / 2px, 3–4px offset | #F1E5AD | #80621B |
| CTA surface / text | #F1E5AD → #CDB778 / #332B19 | Same |

## Type & geometry
| Role | Family | Size / line-height | Weight / tracking |
|---|---|---|---|
| Page title | Oswald | 34 / 40.8px | 450 / .1px |
| KPI number | Oswald | 32 / 43.2px | 400 / .3px |
| Panel title | Oswald | 17 / 25.5px | 450 / .4px |
| Body | Inter | 12 / 18px | 450 / normal |
| Table / dense controls | Inter | 10 / 15px | 450–550 / normal |
| Secondary | Inter | 9 / 13.5px | 450 / normal |
| Eyebrow | Inter | 9 / 13.5px | 450 / 2.2px |
| Radii | Inputs 7; buttons 8; inset 9; cards 14; palette 16; avatar 50% | px | |

## Material
| Property | Value |
|---|---|
| Glass blur | Cards 22px; topbar 24px; rail 28px; palette 40px; scrim 9px |
| Surface wash | 130deg, champagne 5.5% → transparent at 60% |
| Edge highlight | inset 0 1px 0 rgba(241,229,173,.07) |
| Card elevation | 0 12px 30px -22px #08070499 |
| Palette elevation | 0 35px 100px -25px #08070599 |
| Backlight | Broad, low-opacity warm radial washes behind translucent surfaces; no neon or text glow |

## Motion
| Interaction | Timing / easing / behavior |
|---|---|
| Hover | 220ms; transform/opacity only; material-state changes immediate |
| Press | 1px translation / .985 scale; 220ms |
| Page entry | 480ms cubic-bezier(.2,.7,.2,1); 13px up / .992 → 1 scale |
| Navigation skeleton | 420ms before destination content; progress visible throughout |
| Palette entry | 300ms same weighted ease / translation + opacity |
| Skeleton | 1800ms ease-in-out; overlay translateX shimmer |
| Baseball | 2800ms cubic-bezier(.45,.1,.55,.9) rotation |
| Orbit | 2000ms linear reverse rotation; stationary dashed outer registration ring |
| Progress | 1100ms cubic-bezier(.35,.05,.45,1); translateX champagne segment, 3px fixed track |
| Reduced motion | No animation, transitions, shimmer or rotation; full-width static progress; immediate page entry |

## Navigation & behavior
| Area | Contract |
|---|---|
| Shell | Floating split-spine instrument: 292px expanded / 80px compact, inset 14px with 24px corners; 73px sticky breadcrumb bar; 28px main inset. 262px at intermediate widths; 312px on wide displays. |
| Groups | Seven stable icon-and-label sectors on a 66px spine. Selecting a sector changes its adjacent contextual destination shelf without navigating away from the current page. Every supplied owner destination is visible in its sector, including Network Overview and all 12 Members pages. Destination + section identity preserves distinct Leads and Marketing Overview destinations. |
| Search | Cmd/Ctrl+K opens an ask-or-jump glass surface. Three canned, explicitly local briefs cover attention, revenue and Tyler; each includes source context and a review link. Typed page/member search, arrows + Enter selection, native Tab order trapped inside dialog, Esc/backdrop/close dismissal and trigger focus restoration. Shell starts with the attention brief open. No AI requests. |
| Screens | Dashboard ↔ directory ↔ row detail; breadcrumb back; theme toggle live; progress + skeleton during navigation |
| Data | All 15 directory demo records; dashboard KPIs and all 12 months copied from supplied portal demo; contact edits update local prototype state |
| Gaps | No invented payment events or session dates; composed payment-history empty state. Other destinations are explicitly marked prototype placeholders. Invitation prepares a local demo, sends no email. No backend calls. |
| Mobile | 66px compact labeled spine, contextual shelf expands over content on section selection. All seven sections and every destination remain reachable. Single-column cards below 768px; table scrolls horizontally; compact search surface. |

## Contrast
Approximate WCAG ratios against representative composited card surfaces (#292722 dark; #F8F4E9 light). Text never relies on translucency.
| Pair | Dark | Light |
|---|---:|---:|
| Primary text / card | 13.8:1 | 12.6:1 |
| Secondary text / card | 7.2:1 | 5.6:1 |
| Gold text / card | 11.8:1 | 6.1:1 |
| Success text / card | 9.2:1 | 6.4:1 |
| Danger text / card | 7.8:1 | 6.2:1 |
| Warning text / card | 9.0:1 | 5.7:1 |
| CTA text / deepest CTA gold | 7.2:1 | 7.2:1 |

## 2030 direction: the navigation instrument

**Layout paradigm:** split-spine spatial navigation. **Mood:** champagne optical instrument.
The left panel is not a relocated Aurora deck: a persistent labeled sector spine and an independent vertical destination plane create two levels of orientation. The instrument floats off the warm-black canvas; champagne seams, fine registration rings and a facility monogram give it a precise glass identity. The small origin status says **LOCAL DEMO**, not a fictional live connection.

Choosing a sector does not throw away page context. Choosing a destination keeps a proper breadcrumb and gives the user one continuous thread of progress. Collapse recovers working space; clicking any compact sector reveals its full destination shelf. The order never rearranges itself.

### Additional tokens, type and geometry

| Token | Dark | Light |
|---|---|---|
| Instrument edge | rgba(217,194,137,.30) | rgba(113,88,30,.35) |
| Opaque reading reference | #28251F | #F6F1E4 |
| Navigation width | 292px / 80px compact | Same |
| Sector / instrument / command radius | 14 / 24 / 23px | Same |

Oswald remains the Clubhouse display and numeric voice; Inter remains the body/control family. Updated page titles are 35px with −.4px tracking, section titles 27px, financial totals 49px and program titles 24px. Numeric totals use tabular figures. Body and secondary text retain opaque foreground colors in both themes. Light mode uses deep gold #71581E, charcoal #302C24 and secondary #6A604E on frosted ivory; low-opacity gold is reserved for structural lines, never reading text. AA body contrast is preserved.

### Loading as continuity, not spectacle

The shared baseball becomes a gold-stitched gyroscope: weighted baseball rotation, counter-orbit and dashed registration ring, with a compact **Finding your rhythm** label. A 3px progress thread lives above the whole shell. Skeletons preserve card geometry and scan in paired 70ms offsets. Navigation takes 420ms in this demo, then resolves through a restrained 480ms material arrival. Only opacity and transform animate; the deck remains stable throughout.

Reduced motion resolves navigation immediately and removes rotation, shimmer, entry travel and delays. Static progress still communicates pending work. MotionStates and MotionStatesLight both show the shared loader, KPI/table/detail skeletons, progress specimen, page-entry replay, full loading replay, simulated interruption and retry/recovery. No network is involved.

### Financial instruments and data reconciliation

The complete original scrolling dashboard remains intact: eight KPIs, 12-month EFT/one-time chart, four-athlete attention queue and collection strip. Added below:

- **Financial Overview:** collected $75,800, auto-pay 94.7%, $1,240 past due and 3 failures. Forecast controls compare independent +2% baseline ($71,971), at-risk-adjusted ($69,430) and signups-only ($72,520) scenarios. Opening package MRR $70,560, signups +$1,960 and exposure $1,130 are explicitly shown; none is silently combined into another scenario.
- **Revenue by Program:** five focusable glass beams with exact source price × package counts, MRR, share and LTV. Hover, focus and tap select a program and update its inspection plane. Package MRR totals $70,560. Source shares total 89%; they are preserved, not normalized. OTC monthly-equivalent demo contributions are not represented as recurring EFT contracts.
- Headline revenue remains $80,400, distinct from package MRR and actual collected payments. All projections are demo assumptions, not guarantees.

### 2030 thinking

The future is less hunting, not more chrome. Stable sectors reduce memory work; the adjacent shelf makes the full business reachable without a long, nested sidebar. An ask-or-jump surface offers understandable, sourced context before asking an owner to act. Glass expresses hierarchy, not decoration; loading preserves orientation instead of hiding the workspace. Every surface remains useful with motion disabled and every number keeps its meaning.

## Implementation boundary

All changes are local to `futuristic-gold-glass/`. The ten existing entry files retain their names and exports and inherit the new shell, ask-or-jump and loading from `GoldGlassPrototype`. Shared implementation lives in `_shared/2030.css`, `NavigationInstrument.tsx`, `AskJump.tsx`, `Loading.tsx` and `FinancialOverview.tsx`. No Aurora imports, global CSS changes, backend calls or portal edits.

## Verification

- Required scoped TypeScript diagnostic command returned no Gold Glass output.
- All ten requested public preview URLs were opened and screenshotted at 1280 × 800 with no browser runtime errors. Additional captures checked the lower dashboard financial/program surfaces and a 390px mobile directory.
- Browser interaction checks passed: forecast controls, program focus inspection, complete Members/Settings shelves, compact/expanded navigation, Cmd/Ctrl+K briefs, focus trapping, Escape, member search, preserving page edits while switching sectors, member contact save, loading interruption/retry/recovery, mobile navigation and reduced-motion behavior.
- Conservative light-mode text contrast against raised ivory `#E9DEC3`: body 10.39:1; secondary 4.62:1; gold 5.04:1; success 5.29:1; danger 5.07:1; warning 4.63:1. All body-text pairs exceed AA's 4.5:1 threshold. Disabled specimens are intentionally muted and excluded.
