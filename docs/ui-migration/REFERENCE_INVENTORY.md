# UI Reference Inventory

Source inspected: `PERN-UI-Reference` (extracted from the imported ZIP), read in full for
`index.html`, `src/index.css`, `src/App.tsx`, `src/main.tsx`, `src/data/nav.ts`,
`src/shell/Shell.tsx`, `src/shell/Search.tsx`, `src/components/{ui,head,charts,evidence,live,save,situation,map}.tsx`,
`src/pages/Dashboard.tsx`, plus the file tree of all pages, data modules and assets.

This document is evidence, not a goal list. It records what the approved visual target
contains so the PERN migration can be judged against it. The PERN mapping notes at the end
say what was adopted, renamed or intentionally kept.

---

## 1. Stack and build

| Concern | Reference |
| --- | --- |
| Framework | React 19.2.6 + React DOM 19.2.6 |
| Build | Vite 7.3.7, `@vitejs/plugin-react` 5.1.1, TypeScript 5.9.3 |
| Styling | Tailwind CSS 4.1.17 via `@tailwindcss/vite` (CSS-first config, `@theme inline`) |
| Icons | `@phosphor-icons/react` 2.1.10 |
| Motion | `motion` (Motion for React) 15 |
| Maps | Leaflet 1.9.4 + react-leaflet 5 + topojson-client + d3-geo |
| Charts | Hand-rolled SVG on d3-scale / d3-shape / d3-array (no chart library) |
| Helpers | clsx + tailwind-merge (`cn`), fflate, geotiff, proj4 |
| Entry | `index.html` → `src/main.tsx` → `src/App.tsx` |

No router dependency: `src/lib/router.tsx` is a small hash-based router with
`Link`, `navigate`, `useLocation`, `match` and `setQuery`.

---

## 2. Routes (`src/App.tsx`)

| Pattern | Page component |
| --- | --- |
| `/dashboard` | `pages/Dashboard` |
| `/observatory` | `pages/Observatory` |
| `/outlook` | `pages/Outlook` |
| `/investigations` | `pages/Investigations` |
| `/atlas` | `pages/Atlas` |
| `/earth` | `pages/Earth` |
| `/weather-map` | `pages/WeatherMap` |
| `/events` | `pages/Events` |
| `/plume` | `pages/Plume` |
| `/sensor-map` | `pages/SensorMap` |
| `/global-sensors` | `pages/GlobalSensors` |
| `/fields` | `pages/Fields` |
| `/fields/new` | `pages/FieldNew` |
| `/fields/compare` | `pages/FieldCompare` |
| `/fields/:id/:tab?` | `pages/Field` (or `pages/FieldLive` for ids starting `my-`) |
| `/analytics` | `pages/Analytics` |
| `/predictions` | `pages/Predictions` |
| `/ai` | `pages/Intelligence` (`AiCenter`) |
| `/virtual-sensors` | `pages/Intelligence` (`VirtualSensors`) |
| `/virtual-compare` | `pages/Intelligence` (`VirtualCompare`) |
| `/research/:tab?` | `pages/Intelligence` (`Research`, tab = experiments) |
| `/devices` | `pages/Devices` (`Devices`) |
| `/devices/:id/:tab?` | `pages/Devices` (`DevicePage`) |
| `/sensors` | `pages/Devices` (`Sensors`) |
| `/device-health` | `pages/DeviceOps` (`Health`) |
| `/device-lifecycle` | `pages/DeviceOps` (`Lifecycle`) |
| `/device-connection` | `pages/DeviceOps` (`Connection`) |
| `/device-setup` | `pages/DeviceOps` (`Setup`) |
| `/calibration` | `pages/DeviceOps` (`Calibration`) |
| `/firmware` | `pages/DeviceOps` (`Firmware`) |
| `/alerts` | `pages/Alerts` (`Alerts`) |
| `/alerts/new` | `pages/RuleBuilder` |
| `/notifications` | `pages/Alerts` (`Notifications`) |
| `/automation` | `pages/Alerts` (`Automation`) |
| `/sources` | `pages/Governance` (`Sources`) |
| `/quality` | `pages/Governance` (`Quality`) |
| `/trust` | `pages/Governance` (`Trust`) |
| `/compliance` | `pages/Governance` (`Compliance`) |
| `/security-audit` | `pages/Governance` (`SecurityAudit`) |
| `/protocol-status` | `pages/Governance` (`Protocol`) |
| `/signal-flow` | `pages/Governance` (`SignalFlow`) |
| `/knowledge/:view?` | `pages/Knowledge` (`article` pages via `/knowledge/articles/:slug`) |
| `/settings/:tab?` | `pages/Platform` (`Settings`, tab = appearance) |
| `/status` | `pages/Platform` (`SystemStatus`) |
| `/api` | `pages/Platform` (`ApiConsole`) |
| `/support` | `pages/Platform` (`Support`) |

Page files: `Alerts, Analytics, Atlas, Dashboard, DeviceOps, Devices, Earth, Events, Field, FieldCompare,
FieldLive, FieldNew, Fields, GlobalSensors, Governance, Intelligence, Investigations, Knowledge,
Observatory, Outlook, Platform, Plume, Predictions, RuleBuilder, SensorMap, WeatherMap`.

`keyOf(path)` keeps the same `main` key across tabs of a workspace (field, device, research,
knowledge, settings) so those pages do not remount on tab change.

---

## 3. Navigation architecture

`src/data/nav.ts` is the single source of truth for pages.

- **Groups (8):** Overview, Explore, Agriculture, Intelligence, Operations, Data & Governance
  (`short: "Data"`), Knowledge, Platform. Each has `id, label, ar, short?` and an icon in
  `shell/Shell.tsx` `ICONS` (SquaresFour, GlobeHemisphereEast, Plant, ChartLineUp, Cpu,
  ShieldCheck, BookOpenText, GearSix).
- **Items:** `{ id, label, ar, path, desc, kw?, parent? }`. Items with `parent` are a workspace's
  own tabs and never render in the sidebar (`Field` workspace: crop-health, assessments,
  forecasts, soil, water, weather, history, reports; device tabs; virtual-compare; protocol-status;
  signal-flow; knowledge sub-views).
- **Derived helpers:** `ALL_PAGES`, `navRoot(id)` (active root for a nested page),
  `pageById(id)`, `resolvePath(p)` (substitutes `:field` / `:device` from the store),
  `navIdFor(path)` (path → nav id, including field tab mapping), `FIELD_TABS`.
- **Sidebar:** grouped list; one group open at a time (`openGroups` in the store); the active
  group opens automatically; active item gets `bg-wash` + a 3px `accent-text` marker animated
  with a shared `layoutId`; pinned pages section at the top; counts for alerts and unread notices.
- **Collapsed rail (88px):** group icons with a portal flyout listing that group's items.
- **Topbar breadcrumb:** group label → parent page (e.g. Fields) for detail routes.
- **Mobile (<768px):** bottom bar with Dashboard, Atlas, Fields, Alerts + Menu; Menu opens a
  full-height sheet with the whole grouped nav, tour and demo buttons.
- **Search (`shell/Search.tsx`):** command palette over commands, pages, fields, devices, data
  sources, records, domains, investigations, virtual sensors, articles and field pages, with
  weighted scoring and grouped results.
- **Shell strings in Arabic:** `AR` dictionary covers shell chrome only; page bodies stay English.

---

## 4. Shared component inventory

### `components/ui.tsx` (design-system primitives)
`useMedia`, `useSize`, `Button`, `LinkButton`, `Tip` (portal tooltip), `IconButton`,
`Select`, `TextField`, `SearchInput`, `Segmented` (radiogroup with animated thumb), `Switch`,
`Checkbox`, `Slider`, `TabBar`, `Page`, `Section`, `Facts`, `Empty`, `Callout`, `Tag`,
`Disclosure`, `Loading`, `Dialog` (native `<dialog class="modal">`), `Inspector`
(side panel ≥1080px, sheet below), `Menu` (portal popover with keyboard nav), `Popover`,
`menuItem`, `DataTable` (sorted columns, mobile card list, sticky header), `Col<T>`.

### `components/head.tsx`
`Head` (page header: h1, context children, actions, overflow menu with save/copy/pin, optional tabs),
`DeviceTabs`, `VirtualTabs`, `SourceTabs`, `StatusTabs` (tab sets built on `TabBar`).

### `components/charts.tsx`
`Pt`, `Series`, `ChartNote`, `timeTicks`, `Swatch`, `Legend`, `TimeChart`, `Spark`, `Bars`,
`SnapChart`, `MiniLegend`, `chartImage` export tools (PNG/CSV via `chartImage.ts`).

### `components/evidence.tsx`
Evidence grammar: `Kind` (observed, satellite, model, estimate, prediction) with `KINDS`,
`Scope` (point, station, area, raster, regional, global, unknown), `Fresh` (fresh, aging,
stale, none), `KIND_COLOR`, `KindGlyph`, `ScopeGlyph`, `KindMark`, `ScopeMark`, `FreshMark`,
`Provenance`, `Status` + tones.

### `components/map.tsx`
`LL`, `LLBounds`, `distance`, `ringArea`, `overlaps`, `baseGeo`, `Panes`, `GeoMap`, `GridLayer`,
`Marker`, `Tooltip`, `Polygon`, `Polyline`, `Rectangle`, `ImageOverlay`, custom zoom controls,
crosshair mode, layer panes (`base, relief, imagery, raster, lines, wind, shapes, labels`).

### `components/live.tsx`
`LiveChip` (loading / error+retry / live age+refresh), `BundledTag`, `LiveProblem`.

### `components/save.tsx`
`WatchButton`, `SaveButton`, `SaveDialog`, `saveDraft`, `newCase` (save a chart, record, alert or
view into an investigation).

### `components/situation.tsx`
`SituationMap` (findings placed on the map with outcome shapes and a raster layer under them).

### Shell (`shell/`)
- `Shell.tsx`: `Logo`, `FullNav`, `RailNav`, `Sidebar`, `Topbar`, `SimControl`, `MobileNav`,
  `Toasts`, `DemoDialog`, `useT`.
- `Search.tsx`: command palette.
- `Shortcuts.tsx`: keyboard map, `ShortcutsDialog`, `useShortcuts`, `useScrollMemory`, `copyLink`, `saveView`.
- `Tour.tsx`: guided tour overlay.

---

## 5. Color tokens ("Tidal Ink")

Declared on `:root, [data-theme="dark"]` and overridden by `[data-theme="light"]`.

| Token | Dark | Light | Meaning |
| --- | --- | --- | --- |
| `--bg` | `#121415` | `#fafbfa` | app background |
| `--deep` | `#0d0f10` | `#f0f3f2` | chrome / sidebar / wells |
| `--surface` | `#181b1c` | `#ffffff` | panels, inputs |
| `--raised` | `#212526` | `#ffffff` | raised controls, segmented thumb |
| `--hover` | `#1f2324` | `#e9eeec` | hover fill |
| `--line` | `#262b2c` | `#e1e6e4` | hairline border |
| `--line-2` | `#434a4b` | `#b4bfbc` | stronger border |
| `--ink` | `#f0f3f2` | `#14191a` | primary text |
| `--ink-2` | `#bdc4c3` | `#414b4b` | secondary text |
| `--ink-3` | `#8f9897` | `#5e6969` | tertiary text |
| `--accent` | `#14b0a2` | `#008578` | actions / selection |
| `--accent-hover` | `#2bc4b5` | `#00746a` | |
| `--accent-active` | `#0e998d` | `#006158` | |
| `--accent-ink` | `#03130f` | `#ffffff` | text on accent |
| `--accent-text` | `#35cbbb` | `#00766b` | accent as text |
| `--aqua` | `#45dfe8` | `#0096a8` | data element in hand |
| `--wash` | `rgb(20 176 162 / .15)` | `rgb(0 133 120 / .1)` | selected fill |
| `--mineral` | `#62ba70` | `#2a7a3c` | ecosystems / healthy |
| `--mineral-fill` | `#469b57` | `#459a57` | |
| `--sage` | `#a2b06c` | `#66732f` | agriculture |
| `--amber` | `#e2b144` | `#80590a` | weather / estimates / warnings |
| `--amber-wash` | `rgb(226 177 68 / .11)` | `rgb(217 168 46 / .17)` | |
| `--amber-fill` | `#cd9b2c` | `#d0982a` | |
| `--alert` | `#f4523b` | `#c22a19` | critical only |
| `--alert-fill` | `#de3a24` | `#d13a26` | |
| `--alert-wash` | `rgb(222 58 36 / .15)` | `rgb(28 36 36 / .055)` | |
| `--s1..--s6` | `#2bc7b8, #66b872, #e0ae40, #a5afb0, #45dfe8, #c78f55` | `#008f82, #3a8a4a, #b07c10, #738081, #0096a8, #96602a` | series colors |
| `--shadow` | inset sheen + `0 16px 40px -12px` + `0 2px 6px` | `0 14px 34px -14px` + `0 1px 4px` | floating surfaces |
| `--map-sea/land/border/river/urban/road/label/halo/relief` | dark map palette | light map palette | Leaflet surfaces |
| `--scrim` | `rgb(5 6 7 / .62)` | `rgb(20 26 26 / .4)` | modal/sheet backdrop |

Semantic rule stated in the source: neutral graphite carries the interface; colour is spent on
meaning (teal = action/selection, aqua = data in hand, green = ecosystems/healthy, gold =
weather/estimates/warnings, red = critical alerts/events only).

`@theme inline` maps these to Tailwind utilities: `bg-bg`, `bg-deep`, `bg-surface`, `bg-raised`,
`bg-hover`, `border-line`, `border-line-2`, `text-ink`, `text-ink-2`, `text-ink-3`,
`bg-accent`, `text-accent-ink`, `text-accent-text`, `bg-aqua`, `bg-wash`, `text-mineral`,
`text-sage`, `text-amber`, `bg-amber-wash`, `text-alert`, `bg-alert-wash`.

---

## 6. Fonts

Self-hosted `.woff2` in `src/assets/fonts/`, declared with `@font-face`:

| Family | File | Weight | Role |
| --- | --- | --- | --- |
| Geologica | `geologica.woff2` | variable 250–700 | interface (`--font-sans`) |
| Spline Sans Mono | `spline-mono.woff2` | variable 300–700 | identifiers, tables, numbers (`--font-mono`) |
| Plex Arabic | `plex-arabic-400.woff2` | 250–450 | Arabic, `unicode-range` U+0600-06FF etc. |
| Plex Arabic | `plex-arabic-600.woff2` | 451–700 | Arabic semibold, same range |

Fallback stack: `"Geologica", "Plex Arabic", system-ui, sans-serif` and
`"Spline Sans Mono", "Plex Arabic", ui-monospace, monospace`.

---

## 7. Typography scale (`@theme inline`)

| Token | Size | Line height |
| --- | --- | --- |
| `text-xs` | 0.75rem | 1.45 |
| `text-sm` | 0.8125rem | 1.5 |
| `text-base` | 0.875rem | 1.55 |
| `text-md` | 0.9375rem | 1.6 |
| `text-lg` | 1.0625rem | 1.4 |
| `text-xl` | 1.25rem | 1.35 |
| `text-2xl` | 1.5rem | 1.3 |
| `text-3xl` | 1.875rem | 1.2 |

Weights: normal 330, medium 430, semibold 510, bold 600. Body: 0.875rem / 1.55 / 330 (350 in
light theme, 400 for Arabic). Headings h1–h4: weight 500, `letter-spacing: -0.008em`,
`text-wrap: balance`; paragraphs `text-wrap: pretty`. Dashboard hero headline is
`text-[2.1rem] leading-[1.16] [font-weight:430]`.

---

## 8. Spacing, sizing and layout

- Spacing uses Tailwind's default 4px scale (`0.25rem` steps); no custom spacing tokens.
- Page container: `max-w-[1560px]`, `px-4 pt-7 pb-24` → `md:px-8 md:pt-9`.
- Topbar 52px; sidebar 242px (88px collapsed); mobile bottom bar 58px; mobile sheet header 52px.
- Controls: button 34px (`2.125rem`), small 30px, icon button 34×34, input 34px; coarse
  pointers raise them to 40px (2.5rem).
- Table row 46px (`2.875rem`), compact density 36px.
- Page header min-height 60px; tab height 46px.
- Section vertical rhythm `mt-14` (first `mt-0`), header gap `mb-4`.
- Grids rely on `min-width: 0` for children (`.grid > *, .flex > *`).

---

## 9. Borders, surfaces, elevation

- Radii: 6px controls (`btn`, `icon-btn`, `input`), 8px panels/floats, 10px dialogs, 12px
  mobile sheet (`rounded-t-xl`), chips 5px, `rounded-full` for pills/switch.
- One-pixel hairlines everywhere: `--line` for structure, `--line-2` for emphasis/hover.
- Surface ladder: `--bg` (page) → `--deep` (chrome/wells) → `--surface` (panels/inputs) →
  `--raised` (thumb/menus) → `--hover` (interactive fill).
- Elevation is rare: `--shadow` only on `.float` (menus, popovers, dialogs, map legends) and
  `dialog.modal`. Panels are flat with a hairline.
- No glassmorphism, no glow gradients, no gradient text in the reference.

---

## 10. Icons

`@phosphor-icons/react`, regular weight by default, `fill` for active navigation and map
markers. Sizes 11–20px in chrome (12 caret, 13–18 controls, 20 mobile nav), 26px logo.
Evidence glyphs (`KindGlyph`, `ScopeGlyph`) are hand-drawn 14px SVG shapes that stay
meaningful without colour.

---

## 11. Breakpoints and responsive behavior

Default Tailwind breakpoints: `sm` 640, `md` 768, `lg` 1024, `xl` 1280, `2xl` 1536.
Additional media queries:
- `(min-width: 1080px)` – Inspector becomes a side panel instead of a sheet.
- `(max-width: 767px)` – mobile navigation tabs.
- `(hover: hover)` / `pointer: coarse` – hover-only affordances and larger touch targets.
- `(prefers-reduced-motion: reduce)` and `(prefers-contrast: high)`.
- Print: `.no-print`, body overflow visible.

The shell switches at `md` (768): sidebar hidden below, mobile bar visible below.

---

## 12. Motion

- Default ease: `--ease-out: cubic-bezier(0.22, 0.8, 0.3, 1)`.
- Durations: 100–360ms. Nav width 300ms, group collapse 250ms, menu 130ms, modal 180–220ms,
  spring transitions (`bounce: 0`) for sheets, segmented thumbs and tab underlines.
- Keyframes: `fade-in`, `rise-in`, `flash-row`, `shimmer`, `ping-soft`, `dash-flow`.
- Utility classes: `.anim-fade`, `.anim-rise`, `.anim-flash`, `.skeleton`.
- `[data-motion="reduced"]` and `prefers-reduced-motion` reduce every animation/transition to
  0.01ms; `MotionConfig reducedMotion` follows the stored preference.

---

## 13. Assets

- `src/assets/fonts/` – the four woff2 files above.
- `src/assets/img/` – `relief-world.webp`, `relief-region.webp`, and ten Sentinel-2 tiles
  (`s2-amman, s2-bekaa, s2-gezira, s2-medjerda, s2-nubaria, s2-oweinat, s2-rum, s2-tadla, s2-valley` + region relief).
- `src/data/generated/pack.b64` + `meta.txt` – bundled geometry/data pack.
- No icon sprites: icons are React components.

---

## 14. Demo vs functional controls

Per the reference's own "About the data" dialog and the code:

**Read live by the browser:** Open-Meteo (weather, forecast, air quality, history),
NASA POWER (climate normals), SoilGrids/ISRIC (soil at a point), Copernicus Sentinel-2 via
Earth Search (NDVI for registered fields), FAO WaPOR v3 (AETI, RSM, NPP), OpenStreetMap
Nominatim (place search), Sensor.Community (global station snapshot).

**Bundled samples (real provider data captured 22 Dec 2026, not live):** ten example fields,
Dashboard briefing, Week Ahead, regional weather/air overlay, three Sentinel-5P passes,
simulated alert records.

**Simulated:** device readings and MQTT fleet, alert rules, automation runs, retrieval logs,
seven-day fire check window. NASA FIRMS needs a server-side key; Sentinel-5P, OpenAQ, WAQI
and CAMS cannot be read by a browser, so their pages use samples or explain the boundary.

**Browser-local user work:** investigations, alert rules, registered fields, notes, watchlist
(localStorage-style store).

**Shell controls that are demo-only:** "Simulate activity" play/pause and speed, guided tour,
keyboard-shortcuts dialog, demo-data dialog, theme and language menus, pin/unpin, saved
searches. **Functional shell controls:** navigation, breadcrumbs, command search, notification
inbox, account menu, sidebar collapse, mobile nav sheet.

---

## 15. RTL / Arabic foundation

- `html[lang]` and `html[dir]` are set from the store (`ar` → `rtl`).
- Layout is built on logical properties (`ps/pe`, `ms/me`, `start/end`, `border-s/e`,
  `inset-inline-*`), so the sidebar and chrome mirror without overrides.
- `html[lang="ar"] main` is right-aligned; page text elements get `unicode-bidi: plaintext`
  so English content inside the mirrored layout keeps its reading order; headings drop
  negative letter-spacing.
- Arabic runs render in Plex Arabic through the `unicode-range` fallback.
- The `AR` dictionary translates shell strings only; page bodies remain English in the prototype.

---

## 16. PERN migration mapping (what was adopted, renamed or kept)

| Reference | PERN-Clean implementation | Why |
| --- | --- | --- |
| `--bg, --surface, --ink, --line, --accent …` | same values under `--ds-*` in `src/index.css`; legacy PERN tokens (`--bg-0`, `--text-primary`, `--emerald`, `--surface`, `--border` …) are aliased onto them | isolates the design system from 1,200+ lines of page CSS while re-skinning the app coherently |
| Tailwind v4 `@theme inline` | Tailwind v3 `tailwind.config.js` extension: `ink`, `line`, `deep`, `hover`, `raised`, `wash`, `accent`, `aqua`, `mineral`, `sage`, `alert`, plus `fontFamily`, `fontWeight`, `shadow-float`, `ease-out`, `text-md` | the project builds on Tailwind 3.4; default palettes (`amber-*`, `teal-*`, …) are preserved for existing pages |
| Phosphor icons | lucide-react equivalents | already a dependency; no new icon package |
| `components/ui.tsx` primitives | ported subset to `src/components/ui/ds.tsx` (`Button, Tip, IconButton, Select, TextField, SearchInput, Segmented, Switch, Facts, Empty, Callout, Tag, Dialog, Menu, menuItem, DataTable, Checkbox, cn`) | additive; legacy `components/ui` API untouched |
| Demo `NAV` groups | PERN's real groups from `App.tsx` moved to `src/layouts/nav.ts` | keep PERN's pages and terminology |
| Shell in `App.tsx` | `src/layouts/Sidebar.tsx`, `src/layouts/Topbar.tsx`; App.tsx keeps routes/providers | shell ownership without touching route wiring |
| 16px root, `body { overflow:hidden }` | PERN keeps its 14px rem root and page scrolling | avoids a layout-wide density change across existing pages; documented deviation |

Known reference quirks not carried over: the undefined `.chrome` utility class, the grey
`--alert-wash` in light mode (PERN uses a red-tinted wash), and `body { overflow: hidden }`
(PERN keeps per-page scrolling).
