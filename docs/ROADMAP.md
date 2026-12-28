# ⚡ Ortinga Drive — Roadmap & Release History

> **Open-source, self-hosted EV route planner (AGPL-3.0)** · Real-world EV physics, live weather & elevation, dynamic in-drive replanning, charging-card cost comparison, and native Android Auto.

---

[Build identifiers, CI evidence and FileKV recovery](release-and-recovery.md) · [Open work](https://github.com/punkueberfall/ortinga-drive/issues?q=is%3Aissue+is%3Aopen)

## Release History (Retrospective)

### Reliability fixes (2026-12-28)
- [#119](https://github.com/punkueberfall/ortinga-drive/pull/119) prevents failed FileKV writes from leaking into later saves.
- [#120](https://github.com/punkueberfall/ortinga-drive/pull/120) checks intermediate charge levels before recommending a speed.
- [#121](https://github.com/punkueberfall/ortinga-drive/pull/121) preserves the active trip after rejected replans.
- [#122](https://github.com/punkueberfall/ortinga-drive/pull/122) defers the route results, [checks startup size](build-budget.md) and tests offline recovery and keyboard navigation.
- [#123](https://github.com/punkueberfall/ortinga-drive/pull/123) separates settings and route option drafts from their dialogs.
- [#124](https://github.com/punkueberfall/ortinga-drive/pull/124) uses the trip vehicle for Android charging estimates and replans.
- [#125](https://github.com/punkueberfall/ortinga-drive/pull/125) documents [build identifiers and FileKV recovery](release-and-recovery.md).
- [#126](https://github.com/punkueberfall/ortinga-drive/pull/126) preserves charge above an overnight target and accounts for overnight stays in arrival times. The schedule assumes departure at 08:00 local solar time after at least six hours of rest.
- [#127](https://github.com/punkueberfall/ortinga-drive/pull/127) shares drive progress across phone views, discards stale search responses and restores keyboard focus.
- [#128](https://github.com/punkueberfall/ortinga-drive/pull/128) coordinates profile writes on Workers. Existing deployments need the [Durable Object migration](workers-profile-sync.md).
- [#129](https://github.com/punkueberfall/ortinga-drive/pull/129) adds an [offline field validation procedure](field-validation.md). Real measurements are still pending.
- [#113](https://github.com/punkueberfall/ortinga-drive/issues/113) separates candidate selection, leg planning, profile replay and rerouting behind the existing optimizer API. Run `npm run bench` to compare five synthetic workloads. The characterization tests also compare planning and rerouting with fixed outputs.


### v1.0 — Public Open-Source Foundation (2026-12-22)
- **Initial Open-Source Release (`31262e9`):** Self-hosted Cloudflare Workers + Docker Compose (`FileKV` persistence) architecture, 31-model / 16-brand European EV catalog, real-world EV physics engine (air density, wind vectors, elevation/regen, heat-pump COP, cold battery & preconditioning), DP charging-stop optimizer, live OBD2/WiCAN/Home Assistant/EVCC telemetry, charging-card wallet, E-Control AT prices, and native Android Auto app.
- **GNU AGPL-3.0 Licensing & Showcase (`e91741b`–`b65b4a0`):** Clean open-source licensing, generic EV copy, bilingual EN/DE `README.md`, 2× Retina screenshots, initial DE/EN language toggle, and responsive SoC slider.

### v1.1 — Interactive Map, Scenic Routing & Quota Resilience (2026-12-22)
- **Full DE/EN i18n, Click-on-Map Pin, Drag-Route-to-Shape & Scenic Mode (`e0c86d1`):**
  - Complete German/English UI coverage across all panels and modals.
  - `GET /api/reverse-geocode` (Photon → Nominatim → TomTom fallback) powering click-on-map pins with 1-tap *Destination / + Stop / Start / Favorite* actions.
  - Drag active route polyline to insert waypoints with live rubber-band preview.
  - **Scenic / Panorama** optimization goal (TomTom `routeType=thrilling` + motorway avoidance; OSRM `exclude=motorway`).
- **TomTom QPS Protection (`a78d17d`):** Quantized ~22 km geographic TomTom cell cache (RAM + KV), 2-wide paced batching (`≤ 4.3 QPS`), 429 retry backoff, and automatic Overpass fallback when partial anchors are rate-limited.
- **Light-Theme & UI Ergonomics (`b6ae7f4`):** Opaque sticky planning footer, rounded vehicle thumbnail framing, deduplicated recent places without `Name (Name)` repetition, and polished Light Theme tokens.

### v1.2 — PWA Auth Resilience & Google Play Android Readiness (2026-12-22 – 2026-12-23)
- **Expired Proxy Session Recovery ([#1](https://github.com/punkueberfall/ortinga-drive/pull/1)):** Detects Cloudflare Access / auth-proxy redirects on `/api/*` and routes cleanly through `/api/auth/login`.
- **Android Play Console Readiness ([#2](https://github.com/punkueberfall/ortinga-drive/pull/2), [#3](https://github.com/punkueberfall/ortinga-drive/pull/3)):** `applicationId = com.ortinga.drive`, `compileSdk`/`targetSdk` 36 (AGP 8.9.1), edge-to-edge insets, and explicit runtime location permission flow.

### v1.3 — Offline Maps, Live DE Charger Status & Drive-Mode Intelligence (2026-12-25 – 2026-12-26)
- **Major Review & Feature Milestone ([#24](https://github.com/punkueberfall/ortinga-drive/pull/24)):**
  - Live German CCS stall availability via **MobiData BW OCPDB** (`dl-de/by-2-0`).
  - **Offline Route Maps** (`offlineMap.ts` + service worker tile cache along planned corridors within OpenFreeMap limits).
  - Drive mode without live SoC (manual SoC projection + off-route deduction), skipped-stop detection, unplanned break charger lookup, complete Android Auto handoff, landscape layout, and automatic English translation of server messages (`serverTexts.ts`).
- **Precision & Polish ([#25](https://github.com/punkueberfall/ortinga-drive/pull/25)–[#37](https://github.com/punkueberfall/ortinga-drive/pull/37)):**
  - Real Austrian border polygon for vignette detection (`shared/austria.ts`) & `/cdn-cgi/` service-worker bypass.
  - Anthracite Dark Theme + softened dark map style (`mapStyle.ts`).
  - Reliable PWA update prompt & forced `SKIP_WAITING` reload (`applyUpdate.ts`).
  - Reachable-only backup charger filtering when the next stop is full or out of service ([#33](https://github.com/punkueberfall/ortinga-drive/pull/33)).
  - Vitest 5 upgrade ([#35](https://github.com/punkueberfall/ortinga-drive/pull/35)) and interactive red-cloud **Sync Error Diagnostics** panel ([#37](https://github.com/punkueberfall/ortinga-drive/pull/37)).

### v1.4 — Architecture Hardening & High-Demand EV Features (2026-12-26 · PR [#48](https://github.com/punkueberfall/ortinga-drive/pull/48))
- **Strict Physics Validation & CORS Hardening ([#38](https://github.com/punkueberfall/ortinga-drive/issues/38)):** Bounds checks for vehicle physics, charging curves, highway speed, payload, min charger power, and cargo modes; `X-TomTom-Key` & `X-Request-Id` in CORS headers.
- **DP Optimizer Speedup ([#47](https://github.com/punkueberfall/ortinga-drive/issues/47)):** Binary-search interpolation + single-pass `O(N·(N+S))` pairwise leg & mountain-pass crest precomputation.
- **Frontend Bundle Code-Splitting ([#39](https://github.com/punkueberfall/ortinga-drive/issues/39)):** Lazy-loaded modals and `LiveDriveOverlay` cutting main JS bundle from 537 kB to 457 kB.
- **Aerodynamic Cargo & Towing Profiles ([#40](https://github.com/punkueberfall/ortinga-drive/issues/40)):** `None`, `Bike rack`, `Roof box`, `Trailer`, and `Caravan` with drag/mass/speed-cap physics and highway hub preference.
- **Highway Speed Sweet-Spot Advisor ([#41](https://github.com/punkueberfall/ortinga-drive/issues/41)):** Zero-extra-API in-memory `100 / 115 / 130 km/h` time/stop/cost comparison with 1-tap apply.
- **24/7 & Lighting Amenities + All-Card Tariff Breakdown ([#42](https://github.com/punkueberfall/ortinga-drive/issues/42)):** OSM `24/7` & `lit=yes` badges plus per-stop side-by-side wallet tariff comparison.

### v1.5 — UI/UX Design Guidelines Polish (2026-12-26 · PR [#54](https://github.com/punkueberfall/ortinga-drive/pull/54))
- **44 px Touch Targets & Tap Ergonomics ([#49](https://github.com/punkueberfall/ortinga-drive/issues/49)):** Apple HIG / Vercel 44 px floating controls, larger 36 px Home/Work edit buttons, `touch-action: manipulation`, clean tap highlight.
- **Scroll Containment & Layout Stability ([#50](https://github.com/punkueberfall/ortinga-drive/issues/50)):** `overscroll-behavior: contain` and desktop `scrollbar-gutter: stable`.
- **Tactile Micro-Interactions ([#51](https://github.com/punkueberfall/ortinga-drive/issues/51)):** Restrained active press feedback (`150 ms` snappy easing, respecting `prefers-reduced-motion`).
- **Unified Semantic Surface Ladder ([#52](https://github.com/punkueberfall/ortinga-drive/issues/52)):** Cohesive `bg-surface` / `bg-field` / `bg-card` surfaces across Anthracite Dark and Light themes.
- **Top Indeterminate Progress Bar & Typography ([#53](https://github.com/punkueberfall/ortinga-drive/issues/53)):** Non-layout-shifting top shimmer bar during route calculation and typographic ellipsis consistency.

### v1.6 — Multi-Day Trips, Strict Wallet Filter, Charger Health, Rate Limiting & Studio EV Renders (2026-12-26)
- **Studio EV Vehicle Renders & Dark-Mode Country Borders (`9208ca7`–`23ea8c3`):** Neural-segmented transparent studio WebP renders (standard + towbar road-bike variants for VW ID.3, plus VW ID.4 Pro, VW ID.7 Pro S, Škoda Enyaq 85, Škoda Elroq 60, Tesla Model 3 Highland) with cache-busting, plus crisp lavender-slate dark-mode country & state borders.
- **Multi-Day Road Trips & Overnight Waypoint SoC ([#43](https://github.com/punkueberfall/ortinga-drive/issues/43)):** Per-waypoint `departureSocPct` override (`80 / 90 / 100 %` 1-tap chip in `DestinationsPanel.tsx`), multi-leg optimizer reset in `shared/optimizer.ts` & `replanStopsOnRoute`, and `🌙` overnight recharge jump on the SoC profile & timeline.
- **Strict "My Charging Cards Only" Filter & Pull-Through Stalls ([#44](https://github.com/punkueberfall/ortinga-drive/issues/44)):** 1-tap `preferWalletNetworksOnly` toggle in `PlanOptionsModal.tsx` with automatic unreachable fallback, plus OSM/operator `pullThrough` stall detection, trailer/caravan optimizer weighting, and `🚐 Durchfahrt` / `Pull-through` badges.
- **Charger Health Status & KV Occupancy History ([#45](https://github.com/punkueberfall/ortinga-drive/issues/45)):** 1-tap station health reporting (`working` / `throttled` / `broken`) synced in `stationNotes` (auto-excluding broken stations from planning) plus anonymous KV stall occupancy snapshots (`server/services/stationHealth.ts`) surfacing historical rush-hour congestion hints on stop cards & map popups.
- **Per-IP Rate Limiting & UI Decomposition ([#46](https://github.com/punkueberfall/ortinga-drive/issues/46)):** Optional `RATE_LIMIT_RPM` token-bucket middleware (`server/middleware/rateLimit.ts`) on `/api/route/*` and `/api/chargers/*`, plus decomposing `TripSummary.tsx` into modular `ChargingStopCard`, `DestinationChargersSection`, and `PhysicsWeatherTab` components.

### v1.7 — Critical Excellence Hardening: Core Integrity, Security & Light-Mode / Mobile Ergonomics (2026-12-26)
- **Sprint A — Core Algorithm & Data Integrity ([#57](https://github.com/punkueberfall/ortinga-drive/issues/57) · PR [#60](https://github.com/punkueberfall/ortinga-drive/pull/60)):** Fixed Day 2+ >48-charger DP candidate slicing, round-trip overnight waypoint reroute projection, `cargoMode` isolation in segment learning & post-trip calibration, multi-day `speedAdvisor` & cold-pack preheating resets, locked-charger DP edge cases, server-side profile tombstone timestamp clamping + in-flight revision safety, and Android Auto broken-charger exclusion.
- **Sprint B — Production Security, SSRF, XSS & KV Quota Hardening ([#58](https://github.com/punkueberfall/ortinga-drive/issues/58) · PR [#61](https://github.com/punkueberfall/ortinga-drive/pull/61)):** Shipped CSP & HTTP security headers (`public/_headers`, `app.ts`, `node-entry.ts`), `Cache-Control: no-store` on private APIs, proxy-safe rate limiting across all `/api/*` endpoints, streamed `bodyLimit` + strict write sanitization, `redirect: 'manual'` + SSRF loopback/metadata blocking, removed `maps.mail.ru` Overpass mirror, eliminated 100 % of `innerHTML` in `RouteMap.tsx`, pinned non-root `telemetry-bridge/` Docker image + authenticated Mosquitto, and protected Cloudflare KV write quota (`stationHealth` 12h throttling, in-memory amenities cache, non-poisonable corridor cache).
- **Sprint C — Light Mode, Mobile Drive HUD, PlanOptions & Render Performance ([#59](https://github.com/punkueberfall/ortinga-drive/issues/59) · PR [#62](https://github.com/punkueberfall/ortinga-drive/pull/62)):** Defaulted mobile `result` & `drive` sheets to `48 dvh` with a collapsed live-drive HUD bar, completed Light Mode contrast tokens + dark `VehicleModal` scrim + touch-scrubbable theme-aware `ElevationSocChart`, unified `PlanOptionsModal` cargo & destination-reserve controls with a sticky Apply bar, promoted Charging Stop #1 above the fold, rendered all 4 speed trade-off cards, made toll advisories tap-expandable, upgraded touch targets & WCAG `aria-label`s, and memoized `buildEffectivePlanRequest` / `planningVehicle`.
- **Verification:** **51 test files / 321 tests passing**, `npm audit --omit=dev` = `0 vulnerabilities`, Excellence Scorecard raised from **6.3 / 10** → **8.5 / 10**.

### v1.8 — Tire & Wheel Physics Model (EU 2020/740) (2026-12-26)
- **EU Tire Label Rolling-Resistance & Wheel Aero Physics ([#63](https://github.com/punkueberfall/ortinga-drive/issues/63)):** Added `shared/tires.ts` grounded in EU Tire Label Regulation (EU) 2020/740 / UNECE R117 (`A`–`E` $C_{rr}$ from `0.0062` to `0.0112`), seasonal compound & temperature physics (`Sommer`, `Ganzjahr`, `Winter`), wheel rim size aero/mass deltas (`Serie Aero`, `+1"`, `+2"`), and 9 curated European EV tire presets (*Michelin e.Primacy*, *Hankook iON evo / i\*cept / FlexClimate*, *Michelin CrossClimate 2*, *Continental WinterContact TS 870 P*, *Goodyear Vector 4Seasons*, etc.).
- **Calibration Preservation & Cross-Device Sync:** Threaded `tireProfile` into `calculateSegmentEnergy` and `intervalModel` so seasonal tire swaps stay physically accurate without distorting learned vehicle calibration; persisted & synced via Cloudflare KV / `FileKV` with strict request validation.
- **UI Integration:** Added a dedicated **Reifen & Felgen / Tires & Wheels** selector card in `PlanOptionsModal.tsx` with live consumption delta preview and a compact active-tire badge on `VehicleCard.tsx`.

### v1.9 — Everyday EV Intelligence: Wallbox Preheat, Alpine Pass Dip, Per-Stop Target & Trip Cost Breakdown (2026-12-26)
- **Wallbox / Garage Preheated Departure ([#65](https://github.com/punkueberfall/ortinga-drive/issues/65)):** 1-tap `preheatedAtDeparture` toggle models a warm cabin (45% lower HVAC draw on the first 25 km below 10 °C) and warm Leg-0 starting battery (`>= 16 °C`), improving winter LFP/NMC first-stop accuracy.
- **Alpine Pass / Lowest SoC Dip Banner:** Pure `findAlpineDip(profile)` detection surfaces significant summit SoC dips followed by `>= 250 m` descent & `>= +3%` downhill regen recovery right in `TripSummary.tsx`.
- **"Charge Longer Here" Per-Stop Target Override:** 1-tap `Auf 90 %` / `Voll (100 %)` / `Auto` controls on `ChargingStopCard.tsx` backed by `lockedChargerTargets` in the DP optimizer so longer meal breaks automatically shorten or eliminate subsequent stops.
- **Total Trip Cost Breakdown:** Configurable `homeElectricityPriceEurPerKwh` (with PV `0,08 €` / `0,22 €` / `0,35 €` presets in `SettingsModal.tsx`) + clickable cost pill in `TripSummary.tsx` breaking down home start-battery energy, en-route DC charging, and Austrian/EU section tolls.

### v2.0 — Complete 31/31 EV Studio Renders, Playwright E2E CI & Tuscany Cycling Workflow (2026-12-27 · [#66](https://github.com/punkueberfall/ortinga-drive/issues/66))
- **100 % EV Catalog Studio Renders (`31 / 31` Models, 16 Brands):** Completed neural-segmented transparent studio WebP renders for every single vehicle in the European catalog — Part 2 added 13 renders (`cupra-born`, `tesla-model-3-lr`, `tesla-model-y-rwd`, `tesla-model-y-lr`, `hyundai-ioniq5`, `hyundai-ioniq6`, `hyundai-kona`, `kia-ev6`, `kia-ev3`, `bmw-i4`, `bmw-ix1`, `audi-q4-etron`, `mercedes-eqa`), and Part 3 completed the final 10 (`renault-scenic`, `renault-5`, `volvo-ex30`, `polestar-2`, `byd-dolphin`, `byd-seal`, `mg4-standard`, `mg4-luxury`, `peugeot-e208`, `dacia-spring`).
- **Playwright Chromium E2E Smoke Suite:** Deterministic 4-test browser suite (`playwright.config.ts`, `e2e/smoke.spec.ts`) running against the built production Node server (`npm run test:e2e`) and wired into `.github/workflows/ci.yml` — verifying security headers, studio WebP loading, Dark/Light mode toggle, EV catalog search, Tire/Preheat options, and the full Route Result UI (Speed Advisor, Alpine Dip, Cost Breakdown, Per-Stop Targets, SVG Elevation Chart).
- **End-to-End Example Workflow:** Added bilingual [Cycling Holiday to Tuscany (`Graz → Siena`)](workflows/tuscany-cycling-trip.md) walkthrough with 4 simulated 2× Retina screenshots (including live 0/4 full-charger swap) to README & GitHub Wiki.

---

### Reliability fixes · 28 December 2026

The [engineering review](excellence-review.md) maps the 12 findings to fixes and regression tests for charging advice, forecasts, active routes, profile edits, Android GPS, telemetry and multi-day travel times.

## Upcoming Roadmap

- **Field validation** — collect consented, anonymized observations for [#117](https://github.com/punkueberfall/ortinga-drive/issues/117).
- **Additional Bike-Rack & Roof-Box Vehicle Variants:** Expand rear bike-rack studio renders beyond VW ID.3 as community requests come in.

---

## Related Documentation
- [Engineering review and fixes (2026-12-28)](https://github.com/punkueberfall/ortinga-drive/blob/main/docs/excellence-review.md)
- [Architecture Review & Roadmap (Repo Doc)](https://github.com/punkueberfall/ortinga-drive/blob/main/docs/architecture-review-and-roadmap.md)
- [UI/UX Design Review (Repo Doc)](https://github.com/punkueberfall/ortinga-drive/blob/main/docs/ui-design-review.md)
- [Open Issues](https://github.com/punkueberfall/ortinga-drive/issues?q=is%3Aissue+is%3Aopen)
