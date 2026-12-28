# Ortinga Drive — Critical Engineering Excellence Review

> Historical review. See [current build evidence and open limitations](release-and-recovery.md).

> **Initial Audit Baseline:** `main` @ `1778bb3` (v1.6) · **Date:** 2026-12-26 · **Initial Tests:** 48 files / 302 tests (`62.82 %` statements)
> **Remediation Completed (`v1.7`):** Sprints A, B & C merged into `main` via PR [#60](https://github.com/punkueberfall/ortinga-drive/pull/60) (`ef7b534`), PR [#61](https://github.com/punkueberfall/ortinga-drive/pull/61) (`fd710b7`), and PR [#62](https://github.com/punkueberfall/ortinga-drive/pull/62) (`0ab5ec0`) · **Post-Fix Baseline:** **51 test files / 321 tests passing** (`63.86 %` statements, `57.11 %` branches, `65.54 %` lines) · `npm audit --omit=dev` = `0 vulnerabilities`.
>
> **Correction (2026-12-26):** A later review found that finding #5 / S2 was not fully fixed in `v1.7`: on Node/Docker all clients still shared one rate limit, and wrong API tokens were never slowed down. Both are fixed since [#83](https://github.com/punkueberfall/ortinga-drive/pull/83). The scores below are a self-assessment and were not updated.
>
> **Purpose:** An unfiltered, evidence-based audit across **Architecture & Algorithmic Correctness**, **Security & Backend Operations**, and **UI/UX, Accessibility & Driver Workflows**. Every finding below is tied to exact file paths, line numbers, concrete failure/exploit scenarios, and verified fixes.

---

## Executive Scorecard (0–10 Scale)

| Pillar | Pre-Audit (`v1.6`) | Post-Remediation (`v1.7`) | Status & Key Improvements |
| --- | :---: | :---: | --- |
| **EV Physics & Charging Algorithm** | **6.5 / 10** *(B+ / C-)* | **8.8 / 10** *(A-)* | **Sprint A (#57 / PR #60):** Fixed Day 2+ candidate slicing (`A1`), round-trip overnight projection (`A2`), `cargoMode` calibration isolation (`A3`), `speedAdvisor` multi-day support (`A4`), cold-pack overnight reset (`A5`), locked-charger DP edges (`A6`), clock-skew tombstone clamping (`A7`), and Android Auto broken-station exclusion (`A8`). |
| **Security & Backend Ops** | **5.5 / 10** *(C-)* | **8.7 / 10** *(A-)* | **Sprint B (#58 / PR #61):** Shipped CSP & security headers (`public/_headers`, `app.ts`, `node-entry.ts`), `Cache-Control: no-store`, proxy-safe rate limiting across all `/api/*` endpoints, pinned non-root `telemetry-bridge`, streamed `bodyLimit` + schema sanitization, `redirect: 'manual'` + SSRF loopback/metadata blocking, removed `maps.mail.ru`, eliminated 100 % of `innerHTML` in `RouteMap.tsx`, and protected Cloudflare KV write quota. |
| **UI/UX, Light Mode & In-Car Workflow** | **6.2 / 10** *(C)* | **8.6 / 10** *(A-)* | **Sprint C (#59 / PR #62):** Defaulted mobile `result` & `drive` sheets to `48 dvh` with a collapsed live-drive HUD bar, completed Light Mode contrast tokens + dark `VehicleModal` scrim + theme-aware touch-scrubbable `ElevationSocChart`, unified `PlanOptionsModal` cargo/reserve UX with sticky Apply footer, promoted Charging Stop #1 above the fold, and upgraded touch targets & WCAG `aria-label`s. |
| **Architecture & Maintainability** | **7.0 / 10** *(C+)* | **8.0 / 10** *(B+)* | Memoized `buildEffectivePlanRequest` & `planningVehicle`, eliminated `maps.mail.ru` & hardcoded constants, kept strict `shared/` → `server/` → `src/` layering with 51 passing test suites. Remaining path to 9.5+: Playwright E2E, D1/DO for multi-user scale, further splitting of large UI/DP files. |
| **Overall Score** | **6.3 / 10** | **8.5 / 10** | **Production-ready open-source self-hosting baseline.** |

---

## Top 10 Ship-Blocking Findings (P0 / Immediate)

| # | Area | Severity | Finding | Exact Location |
| :-: | --- | :---: | --- | --- |
| **1** | Algorithm | **CRITICAL** | Multi-day Day 2+ stations are **silently wiped** when a leg has >48 chargers (`selectDpCandidates` slices `[0, legLen)` instead of `[leg.startKm, leg.endKm]`). | `shared/optimizer.ts:328-366, 1369-1375` |
| **2** | Algorithm | **CRITICAL** | Round-trip + overnight waypoint snaps to the **return leg** on reroute (moving overnight charge *after* destination), while timeline displays `🌙` on both legs. | `server/planning/evaluate.ts:53-61, 166-178`; `src/components/TripSummary.tsx:739-755` |
| **3** | Algorithm | **CRITICAL** | Towing (`roof_box` / `trailer_small` / `caravan`) sets `bikeRackMounted: false`, causing `intervalModel` & `calibration` to **permanently poison the bare-car learned model**. | `shared/segmentModel.ts:68-120`; `shared/calibration.ts:87`; `src/components/PlanOptionsModal.tsx:576-577` |
| **4** | Security | **CRITICAL** | **Zero HTTP security headers** (no CSP, `X-Frame-Options`, `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`, or `Cache-Control: no-store` on private `/api/*` data; no `public/_headers`). | `server/app.ts:15-29`; `server/cf-entry.ts:10-28`; `server/node-entry.ts:28-36`; `wrangler.jsonc:18-23` |
| **5** | Security | **CRITICAL** | Rate limiter is **dead on Node/Docker** (`RATE_LIMIT_RPM` omitted in `node-entry.ts`), **spoofable** via `CF-Connecting-IP`/`X-Forwarded-For`, isolate-local on Workers, and missing on 11+ routes (`/api/active-route/replan`, `/api/auth/check`, `/api/telemetry/push`, `/api/geocode`). | `server/node-entry.ts:11-26`; `server/middleware/rateLimit.ts:10-54`; `server/app.ts:28-29` |
| **6** | Security | **CRITICAL** | Telemetry Docker stack exposes **unauthenticated Mosquitto (`0.0.0.0:1883`, `allow_anonymous true`)** and runs unpinned `npm install --no-save mqtt` as `root` on every boot. | `docker-compose.telemetry.yml:16-27, 48-50` |
| **7** | Ops / KV | **HIGH** | **Cloudflare Workers KV free-tier exhaustion:** `stationHealth.ts` + `amenities.ts` + `pushRecentPlace` auto-sync burn up to **12–25 KV writes per route plan** (~40–80 plans/day exhausts the 1,000/day cap). | `server/services/stationHealth.ts:23-55`; `server/services/amenities.ts:148-149`; `src/features/planning.ts:183` |
| **8** | Security | **HIGH** | Missing **streamed body-size limits** (`Content-Length` bypassable via chunked encoding on `PUT /api/trips/log`) + weak schema validation on `PUT /api/profile`, `PUT /api/active-route`, `POST /api/telemetry/push`; unescaped `congestionRisk.busyPct` inside `RouteMap.tsx` `innerHTML`. | `server/routes/trips.ts:11-12`; `server/routes/profile.ts:109-174`; `src/components/RouteMap.tsx:572` |
| **9** | UI / Mobile | **HIGH** | **Mobile Live Drive opens at `88dvh`** hiding the GPS map & Follow button; collapsing removes all live telemetry; `level === 1` renders `"Mehr ⌄"` with an inverted downward chevron. | `src/lib/useSheet.ts:43`; `src/App.tsx:118-142`; `src/components/RouteMap.tsx:850` |
| **10** | UI / Theme | **HIGH** | **Light Mode regressions:** unmapped `text-violet-100` (~1.2:1) & `text-emerald-400` (~1.95:1), vanishing `bg-white/8` LiveDrive CTAs, dark text on brand network pills, and `VehicleModal` white-fog backdrop (`bg-slate-950/80`). | `src/index.css:135-252`; `src/components/VehicleModal.tsx:107`; `src/components/trip/ChargingStopCard.tsx:102, 165-169`; `src/components/TripSummary.tsx:756` |

---

## 1. Architecture & Algorithmic Correctness Audit

### 1.1 Critical Algorithmic Regressions

#### A1. [CRITICAL] Multi-day Day 2+ chargers silently discarded by `selectDpCandidates`
- **Location:** `shared/optimizer.ts:328-366`, `shared/optimizer.ts:1369-1375`
- **Root Cause:** `optimizeChargingStops` passes the **leg length** (`Math.max(1, leg.endKm - leg.startKm)`) as `totalDistanceKm` into `selectDpCandidates`. Inside `selectDpCandidates`, slices are computed from `0` to `totalDistanceKm` (`lo = s * sliceKm`, `hi = (s + 1) * sliceKm`), filtering `c.routeKm >= lo && c.routeKm < hi`.
- **Impact:** On any Day 2+ leg with >48 corridor chargers (e.g. km `400 → 700`, leg length `300 km`), `selectDpCandidates` filters `[0, 300)` and **drops 100 % of non-pinned chargers**, causing the leg to fail with *"keine durchgängigen Schnelllader gefunden"*.
- **Fix:** Change `selectDpCandidates` to accept `(startKm, endKm)` and slice `[startKm + s * sliceKm, startKm + (s + 1) * sliceKm]` (inclusive on the final slice).

#### A2. [CRITICAL] Round-trip + overnight waypoint mis-projection on reroute & UI mismatch
- **Location:** `server/planning/evaluate.ts:53-61, 166-178`, `src/components/TripSummary.tsx:739-755`
- **Root Cause:**
  1. `baseWaypointResets` only indexes outbound `userWaypoints`, while `itinerary(plan)` duplicates waypoints onto the return leg with the same `departureSocPct`, showing `🌙 Depart 100%` twice even though the optimizer only recharged outbound.
  2. After charger rerouting, `evaluate.ts:167` calls `visitDistances(userWaypoints, rerouted.sampledPoints)` **without** including `destination` or the reversed return visits. On divided highways where a return-leg sample is a few meters closer to `wp0`, `visitDistances` snaps `wp0` onto the **return leg**, moving the overnight reset *after* the destination.
- **Fix:** Read user-waypoint `km` directly from `orderedPts.combined` / `positions` already computed in `tryReroute` (`evaluate.ts:107-112`), and explicitly strip `departureSocPct` from reversed return copies (or model per-leg resets cleanly).

#### A3. [CRITICAL] Towing (`roof_box` / `trailer_small` / `caravan`) poisons the learned bare-car consumption model
- **Location:** `shared/segmentModel.ts:68-120, 175, 199`, `shared/calibration.ts:87`, `src/components/PlanOptionsModal.tsx:576-577`
- **Root Cause:** Selecting `roof_box`, `trailer_small`, or `caravan` sets `bikeRackMounted: false`. Both `intervalModel` (recording live segments) and `calibration.ts` (post-trip calibration) bucket solely by `bikeRackMounted: boolean` and omit `cargoMode` when calling `calculateSegmentEnergy`.
- **Impact:** One trip towing a caravan records massive unexplained kWh consumption under bare-car driving and pushes `learnedFactors.aero`/`rolling` toward the `1.6` ceiling for all future unloaded drives.
- **Fix:** Key `DrivenSegment`, `TripLog`, and `CalibrationEntry` by `cargoMode: CargoMode` (migrating legacy records via `bikeRackMounted ? 'bike_rack' : 'none'`) and pass `cargoMode` into `intervalModel`.

### 1.2 High-Severity Algorithmic & Sync Issues

#### A4. [HIGH] `speedAdvisor.ts` drops `waypointResets`, runs on alternatives (8–10× DP CPU), and UI hides the 4th speed
- **Location:** `shared/speedAdvisor.ts:13-62`, `server/planning/evaluate.ts:238-247`, `src/components/TripSummary.tsx:588`
- **Diagnosis:** `computeSpeedTradeoffs` ignores `waypointResets` (producing contradictory multi-day recommendations), executes synchronously on *both* primary and alternative routes (up to **8–10 full DP solves per request**), and `TripSummary.tsx:588` slices `.slice(0, 3)`, hiding the user's active speed when set to `140 km/h`.
- **Fix:** Pass `waypointResets` into `computeSpeedTradeoffs`; skip speed tradeoffs on non-primary alternatives; render all returned speed cards (or ensure the active speed is always included in the 3 cards).

#### A5. [HIGH] Cold-battery preconditioning & warm-pack state broken across overnight legs
- **Location:** `shared/optimizer.ts:514-523, 828-843, 881, 1065, 1430`
- **Diagnosis:** (1) `optimizeChargingStops:1430` and `replanStopsOnRoute:1065` pass `alreadyWarmFromPrevCharge: idx > 0` across concatenated multi-day stops — treating Day 2's frozen morning pack as pre-warmed from Day 1, while DP treated it as cold (`u === 0`). (2) `nodeDriveMin[v]` uses cumulative duration from km 0 instead of leg start. (3) `buildSocProfile:828-842` deducts preheat energy up to 40 km before a stop without clamping to `prevResetKm`, bleeding Day 2 preheat energy onto Day 1's arrival SoC.
- **Fix:** Track `legIndex` per stop, reset `alreadyWarmFromPrevCharge` and `driveTimeMin` at each leg boundary, and clamp `preheatStartKm >= prevResetKm`.

#### A6. [HIGH] Locked chargers deadlock DP in 4 edge cases
- **Location:** `shared/optimizer.ts:544, 593, 630, 1341-1347`, `shared/journey.ts:94`
- **Diagnosis:** (1) Locked chargers within `0.5 km` of a leg boundary are excluded from `legLocked`, then fail `routeStatus()` as `'incomplete'`. (2) Locking a charger reached at `>= maxChargeTargetSocPct - 4` hits `depSocV <= arrivalSocV + 4` (`:630`), producing zero outgoing edges. (3) Two locked chargers `< 8 km` apart violate `:544` (`kmV - kmU < 8`) while `hasLockedBetween` forbids skipping — guaranteed infeasible. (4) Round-trip return-leg locks store only `station.id`, snapping back to the outbound leg copy.
- **Fix:** Assign locked chargers inclusively to their nearest leg; bypass `< 8 km` and `+4 %` top-up pruning for locked nodes; carry leg/km disambiguation for round-trip locks.

#### A7. [HIGH] `profileSync.ts` + `useProfileSync` clock-skew tombstone resurrection & in-flight revision overwrite
- **Location:** `server/services/profileSync.ts:87-90, 235-239`, `src/features/profile.ts:311-322`
- **Diagnosis:** (1) `mergeProfiles` clamps `incoming.updatedAt` to `nowMs + 2 min`, but leaves item & tombstone timestamps unclamped — a slow client clock deleting a newer remote item produces `tombMs < itemTsMs`, resurrecting deleted items even when `basedOnLatest === true`. (2) In `useProfileSync`, when `mergedOthers && !unchangedSince(payload)`, `applyRemoteProfile` is skipped yet `saveProfileRevision(res.profile.revision)` still advances local revision — the next upload sends pre-merge state with the new revision and **silently wipes the other device's edits**. (3) `saveProfileDeletions` updates `localStorage` without updating Zustand `profileDeletions`.
- **Fix:** Clamp all item/tombstone timestamps server-side; force `tombMs = Math.max(tombMs, itemTsMs)` when `basedOnLatest` is true; never advance `localProfileRevision` when remote state wasn't merged into React state; sync `res.profile.deleted` into Zustand.

#### A8. [HIGH] DP vs `routeStatus` floor tolerance mismatch & multi-day blind spots across downstream modules
- **Location:** `shared/optimizer.ts:567, 588, 1010-1016, 1112`, `shared/journey.ts:72-76`, `shared/calibration.ts:232`, `shared/dynamicDrive.ts:55, 69-74`, `shared/activeRoute.ts:76-82`, `server/routes/profile.ts:26-59, 285`, `src/lib/exportRoute.ts:58-63`, `src/features/profile.ts:269`
- **Diagnosis:**
  - DP allows `-0.5 %` arrival slack (`:588`) without warning while `routeStatus` enforces strict `<` — locking drivers out of Start/Maps/Car handoff with false `'reserve'` status.
  - `replanStopsOnRoute` hardcodes `reachableWithoutCharging: false` (`:1112`) and skips arrival-reserve warnings at overnight resets.
  - `calibration.ts:232` (`assessTrip`) rejects overnight-charged trips with 0 fast stops; `dynamicDrive.ts:69` omits overnight resets from `averageSocPerKm` & manual SoC shifts; `activeRoute.ts` and `exportRoute.ts` strip `departureSocPct`.
  - **Logic drift:** `server/routes/profile.ts:285` (Android Auto replan) only filters `rating === 'avoid'` and **forgets `healthStatus === 'broken'`**, actively routing drivers to broken chargers; `FALLBACK_TRIP_OPTIONS` has drifted from `DEFAULT_TRIP_OPTIONS` (`startSocPct: 80` vs `90`, missing deep-merge); URL `?bike=1` (`src/features/profile.ts:269`) sets `bikeRackMounted` without syncing `cargoMode`, so `resolveCargoMode` ignores it when `cargoMode: 'none'` is stored.

### 1.3 Frontend State Architecture & Monoliths

- **Zustand Re-Render Boundary Collapse (`src/App.tsx:21`, `src/features/usePlanner.ts:46-57`, `src/features/planning.ts:105-120`):**
  `usePlanner()` subscribes the root `App` component to **~30 of 38 store fields** and recreates a fresh `planner` prop object every render. Worse, `usePlanning` calls `buildEffectivePlanRequest()` synchronously on every render of `App` — running `fitSegmentModel()` (3×3 Gaussian elimination over up to 200 driven segments) + full `JSON.stringify(core)` even when merely opening a modal or dragging the bottom sheet! `ResultPanel.tsx:88-105` recomputes `planningVehicle()` a second time every render.
  - **Fix:** Move `useProfileSync` into a headless `<ProfileSyncBridge />` returning `null`; wrap `planningVehicle` & `buildEffectivePlanRequest` in `useMemo`; move `plan`/`planning`/`error` into Zustand so panels subscribe locally without prop-drilling through `App`.
- **Remaining Codebase Monoliths (Verified LOC):**
  - `shared/optimizer.ts` (**1,489 LOC**) → split into `dpSolver.ts`, `socProfile.ts`, `scoring.ts`, `replan.ts`.
  - `src/bolus/AndroidAutoDemoModal.tsx` (**1,195 LOC**) → separate screen templates from state machine.
  - `src/components/SettingsModal.tsx` (**1,045 LOC**) → extract `ApiKeysTab`, `ChargingWalletTab`, `LiveSocTab`.
  - `src/components/RouteMap.tsx` (**1,040 LOC**) → extract `mapGeoJson.ts`, `mapMarkers.ts` (DOM-safe, zero `innerHTML`), `useRouteDrag.ts`, `DroppedPinCard.tsx`.
  - `src/components/LiveDriveOverlay.tsx` (**1,004 LOC**) → extract `useDriveAvailability`, `LiveChargingCard`, `ChargerSwapCard`, `DriveHudHeader`.
  - `src/components/PlanOptionsModal.tsx` (**996 LOC**) → extract `RoutingOptionsSection` and `ChargingOptionsSection`.
  - `src/components/TripSummary.tsx` (**830 LOC**; already reduced by 609 LOC in v1.6) → extract `TripHeroCard` and `SpeedAdvisorCard`.
  - `src/components/VehicleModal.tsx` (**768 LOC**) & `server/services/chargers.ts` (**724 LOC**).
- **Test Coverage Blind Spots:**
  - `src/features/*` (`profile.ts`, `planning.ts`, `telemetry.ts`, `trip.ts`, `usePlanner.ts`): **0 % direct unit tests**.
  - `server/planning/evaluate.ts`: **0 direct unit tests** (multi-day + round-trip + reroute interactions untested).
  - `server/services/econtrol.ts` (324 LOC), `ocm.ts` (176 LOC), `weatherElevation.ts`, `src/lib/useDrive.ts`, `tripRecorder.ts`: minimal/missing unit tests.
  - Dead/misleading code: `TripOptions.preferSingleFastStops` (`shared/types.ts:366`) is persisted everywhere but never read; `optimizer.ts:570-571` comments an arrival-SoC tie-breaker that isn't implemented; `pricing.ts:255` hardcodes `1.06` instead of `DC_CHARGING_LOSS_FACTOR`; `mealBreak` (`optimizer.ts:237, 652`) uses hardcoded `105 km/h` and can double-credit two rest stops in one window.

---

## 2. Security & Backend Operations Audit

### 2.1 Critical Security & Infrastructure Gaps

#### S1. [CRITICAL] Zero HTTP Security Headers & Missing `Cache-Control: no-store` on Private API Data
- **Locations:** `server/app.ts:15-29`, `server/cf-entry.ts:10-28`, `server/node-entry.ts:28-36`, `wrangler.jsonc:18-23`
- **Diagnosis:** Neither Cloudflare Assets (no `public/_headers` exists, and `"run_worker_first": ["/api/*"]` bypasses `cf-entry.ts` for HTML/JS) nor Node nor `/api/*` responses emit `Content-Security-Policy`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, or `Permissions-Policy`. Private routes (`/api/profile`, `/api/active-route`, `/api/telemetry/latest`, `/api/trips/log/:id`, `/api/live-soc/fetch`) omit `Cache-Control: no-store`. Shared URL coordinates (`?o=...&d=...`) leak via `Referer` on outbound clicks (`Chargeprice`, `PlugShare`, `Google Maps`).
- **Remediation:** Add security header + `Cache-Control: no-store` middleware in `server/app.ts`; ship `public/_headers` for Cloudflare Assets and mirror the exact headers + strict CSP (`default-src 'self'; script-src 'self'; ... frame-ancestors 'none'`) in `server/node-entry.ts`.

#### S2. [CRITICAL] Rate Limiter Dead on Node/Docker, Spoofable, Isolate-Local, and Incomplete
- **Locations:** `server/node-entry.ts:11-26`, `server/middleware/rateLimit.ts:10-54`, `server/app.ts:28-29`, `docker-compose.yml:12-36`
- **Diagnosis:**
  1. `node-entry.ts` never passes `RATE_LIMIT_RPM` into `AppEnv` → **completely dead in Docker/Node**.
  2. `clientIp()` blindly trusts `CF-Connecting-IP` and leftmost `X-Forwarded-For` → trivially spoofed to bypass limits, DoS another user's IP, or evict `MAX_BUCKETS = 2000`. Direct LAN clients collapse into one `'local'` bucket.
  3. In-memory `Map` is per-isolate on Cloudflare Workers (resets on cold starts / scales across PoPs).
  4. **11+ expensive/auth routes are unthrottled:** `POST /api/active-route/replan` (runs full `planTrip()` + KV write), `GET /api/auth/check` (`API_TOKEN` brute-force), `POST /api/telemetry/push` (`WEBHOOK_SECRET` brute-force + KV burn), `GET /api/geocode` & `/api/reverse-geocode` (drains `TOMTOM_API_KEY` / risks Nominatim IP ban), `POST /api/test-tomtom`, `POST /api/test-econtrol`, `POST /api/live-soc/fetch`, `PUT/GET /api/profile`, `PUT/GET /api/trips/log`.
- **Remediation:** Wire `RATE_LIMIT_RPM` in `node-entry.ts` & `docker-compose.yml` with a safe default; gate `CF-Connecting-IP` behind `TRUST_PROXY=cloudflare` and read socket `remoteAddress` via `getConnInfo(c)` in Node; on Cloudflare Workers enforce limits via Cloudflare WAF Rate Limiting Rules or the Workers Rate Limiting Binding; apply tiered rate limits across all `/api/*` endpoints.

#### S3. [CRITICAL] Unauthenticated Mosquitto Broker & Runtime Unpinned `npm install` in Telemetry Stack
- **Location:** `docker-compose.telemetry.yml:16-27, 48-50`
- **Diagnosis:** `mosquitto` binds `0.0.0.0:1883` with `allow_anonymous true` — any LAN/NAS peer can forge `wican/#` / `carconnectivity/#` telemetry that `telemetry-bridge` signs with production `WEBHOOK_SECRET` & Cloudflare Access Service Tokens. `telemetry-bridge` runs unpinned `npm install --no-save mqtt` as `root` on every container start (supply-chain & availability risk).
- **Remediation:** Require Mosquitto authentication (`allow_anonymous false`, `password_file`) + internal-only binding/TLS, and package `telemetry-bridge` as a pinned `npm ci` Docker image running as `USER node`.

### 2.2 High-Severity Security & Reliability Findings

#### S4. [HIGH] Missing Streamed Body-Size Limits & Weak Write Schema Validation
- **Locations:** `server/routes/trips.ts:11-12`, `server/routes/profile.ts:109-174, 222-278`, `server/routes/telemetry.ts:166-215`, `server/routes/stations.ts:18-35`, `server/validation.ts`, `server/services/profileSync.ts:239`
- **Diagnosis:**
  - Zero body-size limits on `PUT /api/profile`, `PUT /api/active-route`, `POST /api/route/plan`, `POST /api/telemetry/push`, `POST /api/active-route/replan`.
  - `PUT /api/trips/log` checks `Number(c.req.header('content-length') ?? 0)`, bypassed by chunked encoding / HTTP/2 streaming, and `isTripLog()` retains unknown multi-MB properties persisted for 2 years.
  - `PUT /api/profile` crashes (`500`) on non-array collection fields and spreads arbitrary keys + unvalidated `vehicle.imageUrl` into KV when `!existing`.
  - Missing coordinate/numeric bounds on `POST /api/telemetry/push`, `POST /api/chargers/nearby` (`radiusM` can be `NaN`), `POST /api/active-route/replan`, and uncapped `options.chargingCards` array length in `validation.ts`.
- **Remediation:** Enforce streamed Hono `bodyLimit` middleware (`64 KB` planning/telemetry/stations, `512 KB` profile/active-route, `1.5 MB` trip logs); add strict allowlisted schema validation stripping unknown keys and restricting `vehicle.imageUrl`/`bikeRackImageUrl` to `/^\/vehicles\/[\w-]+\.webp$/`.

#### S5. [HIGH] Outbound Fetch Redirect Key Leaks, SSRF Hardening & Primary Overpass Mirror
- **Locations:** `server/lib/http.ts:79`, `server/routes/telemetry.ts:40-121`, `server/services/liveSoc.ts:70-174`, `server/services/econtrol.ts:242`, `server/services/ocm.ts:76-90`, `server/services/chargers.ts:326`, `server/services/amenities.ts:8`
- **Diagnosis:**
  - `providerFetch()` defaults to `redirect: 'follow'`: custom headers `Apikey` (`econtrol.ts`) and `X-API-Key` (`ocm.ts`) are NOT stripped on cross-origin redirects.
  - When `ALLOW_CLIENT_TELEMETRY_URLS=true` (or with `API_TOKEN`), `/api/live-soc/fetch` allows arbitrary `http(s)://` URLs including `169.254.169.254` / `127.0.0.1` / LAN services, and doesn't strip query/path (`http://internal/admin?x=` bypasses `/api/state`), with no DNS-rebinding defense.
  - `maps.mail.ru` is listed as the **primary** Overpass mirror in both `chargers.ts:326` and `amenities.ts:8`, sending user route corridors and charging stop locations to Mail.ru by default.
- **Remediation:** Default `redirect: 'manual'` in `providerFetch()`; strip URL path/query/userinfo to `parsed.origin` and validate resolved IPs against loopback/link-local/metadata ranges in `telemetry.ts`; remove `maps.mail.ru` in favor of EU community mirrors (`overpass-api.de`, `overpass.kumi.systems`, `overpass.private.coffee`).

#### S6. [HIGH] Plaintext `localStorage` Credentials + `innerHTML` XSS Surface
- **Locations:** `src/lib/apiClient.ts:20-35`, `src/lib/storage.ts:25-28, 102, 204-226`, `src/components/RouteMap.tsx:467, 528, 558, 572, 579, 803`
- **Diagnosis:** `API_TOKEN`, Home Assistant Long-Lived Access Token (`haToken`), and third-party API keys live in plaintext `localStorage` with zero CSP. Meanwhile `RouteMap.tsx` builds popup HTML via `innerHTML`, and line `572` interpolates `stop.station.congestionRisk.busyPct` **without `escapeHtml()` or `Number()` coercion**.
- **Remediation:** Eliminate all `innerHTML`/`.setHTML()` calls in `RouteMap.tsx` using `document.createElement` + `textContent`; ship strict CSP (`S1`); recommend server-side env credentials / Cloudflare Access over browser-stored `haToken`/`API_TOKEN`; remove dead `webhookSecret` from client storage.

#### S7. [HIGH] Cloudflare Workers KV Write Quota Exhaustion & Corridor Cache Poisoning
- **Locations:** `server/services/stationHealth.ts:23-55`, `server/services/amenities.ts:148-149`, `server/services/liveSoc.ts:17-40`, `server/planning/corridor.ts:12-16, 52-55`, `src/features/planning.ts:183`
- **Diagnosis:**
  - **KV Quota Burn:** Every `POST /api/route/plan` (with 1 alternative) can trigger up to **12 KV writes** in `recordAndEnrichStationHealth`, up to **12 KV writes** in `enrichStopsWithNearbyAmenities`, plus **1 KV write** from `pushRecentPlace` auto-sync — exhausting the 1,000/day Cloudflare Workers KV free-tier limit in ~40–80 route plans! Isolate-local `persistedTelemetry` in `liveSoc.ts` also defeats the 60s write throttle across cold isolates.
  - **Cache Poisoning:** `chargerCacheKey` only hashes truthiness (`tomtomApiKey ? 'tt' : 'osm'`). A client passing an invalid `tomtomApiKey` triggers Overpass fallback and caches degraded Overpass-only results under the `'tt'` key for 300s for all users.
- **Remediation:** Move `amenities` caching to Cloudflare Cache API (`caches.default`); rate-limit `stationHealth` KV writes to at most 1/station/day (or move singleton state + health to a Cloudflare Durable Object / D1); never cache degraded fallback charger responses or client-override-key calls in the shared cache.

### 2.3 Medium & Low Operational Findings

- **S8 [MEDIUM] Key Leakage in Traces & Error Bodies:** `ocm.ts:76` redundantly passes `ocmApiKey` in `?key=` alongside `X-API-Key`; `wrangler.jsonc:27` enables Workers traces recording outbound URLs with `?key=`; `routing.ts:124, 380` & `econtrol.ts:248` echo upstream error snippets to clients; `app.ts:62-63` logs unsanitized `err.message`/`stack`.
- **S9 [MEDIUM] Docker & Node Hardening:** `Dockerfile` runs as `root` with unpinned `node:22-alpine` and no `HEALTHCHECK`; `node-entry.ts:33` calls synchronous `fs.readFileSync('dist/index.html')` on every unmatched `GET` (serving `200` HTML for unknown `/api/*` paths) and lacks `SIGTERM` graceful shutdown.
- **S10 [MEDIUM] Workers Subrequest Limit & App Re-Instantiation:** `cf-entry.ts:12` recreates the entire Hono app on every request; cold plans with an alternative can exceed Workers Free's 50-subrequest limit (`Promise.any` in `chargers.ts:378` doesn't abort losing Overpass mirrors); `ocm.ts:64` outer `AbortController` bypasses `providerFetch` circuit breaking; `liveSoc.ts:38-40` swallows KV write errors while returning `{ ok: true, persistedToKv: true }`.
- **S11 [MEDIUM] Unbounded `breakers` Map & `fileKv.ts` Full-File Rewrites:** `http.ts:30` grows `breakers` without bound; `fileKv.ts` uses plain objects (prototype key hazard) and rewrites the entire multi-MB JSON file on every write.
- **S12 [LOW] Minor Hardening:** Unauthenticated `/api/health` exposes `serverHaConfigured`; `ECONTROL_REFERER` falls back to untrusted `Host` header; `offlineMap.ts:81-94` doesn't verify tile/sprite origin stays `https://tiles.openfreemap.org`; `storage.ts` has unguarded `localStorage` reads; `exportRoute.ts:142` leaves `plan.computedAt` unescaped in GPX XML.

---

## 3. UI/UX, Accessibility & Driver-Workflow Audit

### 3.1 High-Severity Theme, Ergonomics & Workflow Failures

#### U1. [HIGH] Mobile Drive Mode Hides the Live Map & Loses Telemetry When Collapsed
- **Locations:** `src/lib/useSheet.ts:43`, `src/App.tsx:118-142`, `src/components/RouteMap.tsx:850`
- **Diagnosis:** Entering `drive` (and `result`) forces the mobile bottom sheet to `level = 2` (`88dvh`), burying the live GPS map and hiding the `LocateFixed` button (`sheetLevel === 2 ? 'hidden lg:flex' : 'flex'`). Collapsing the sheet (`level = 0`) only shows a KPI strip for `result` — in `drive` mode it shows *"Ortinga Drive · Öffnen ↑"* with **zero live SoC, remaining km, or next-charger distance**. At `level === 1`, `App.tsx:135-137` shows `"Mehr"` with a **downward** `<ChevronDown />` even though tapping expands **upward**.
- **Fix:** Default `result` and `drive` to `level = 1` (`48dvh`); render a high-contrast collapsed live-drive HUD bar at `level = 0`; switch `level === 1` icon to `<ChevronUp />`.

#### U2. [HIGH] Light Mode Contrast, Vanishing Buttons & White-Fog Modal Regressions
- **Locations:** `src/index.css:135-252`, `src/components/VehicleModal.tsx:107`, `src/components/trip/ChargingStopCard.tsx:102, 165-169`, `src/components/TripSummary.tsx:342-360, 602, 756`, `src/components/trip/PhysicsWeatherTab.tsx:41-175`, `src/components/LiveDriveOverlay.tsx:485, 761, 842, 876, 949`
- **Diagnosis:**
  - Unmapped Light Mode tokens cause severe WCAG failures: `text-violet-100` on overnight waypoint badge (**~1.2:1**), `text-emerald-400` (**~1.95:1**) on departure SoC / Reku / PlugShare / map availability, `text-rose-400` / `text-red-400` (**~2.75:1**).
  - Unmapped `bg-white/5|8|15` and `divide-white/5|8` vanish completely in Light Mode — making critical in-car buttons (`"Diesen Lader überspringen"`, `"Hier laden"`) look like floating text and erasing all list dividers.
  - Global `.text-white { color: var(--ink) }` flips white text to near-black on dark brand-colored network pills (`IONITY`, `OMV`, `Tesla`) and `bg-rose-500` avoid pills.
  - `VehicleModal.tsx:107` uses `bg-slate-950/80` (mapped to `#f8fafc` in Light Mode) turning the modal backdrop into a **bright white fog** instead of `bg-black/70`; hardcoded `bg-slate-950/*` tiles inside `ChargingStopCard`, `PhysicsWeatherTab`, `DestinationChargersSection`, and `TripSummary` merge into `bg-field` (`#f6f8fb` vs `#f8fafc` = **1.01:1**).
  - `ElevationSocChart.tsx:180, 240, 248` hardcodes pale SVG strokes/fills (`#7dd3fc`, `#ffffff`) invisible on Light Mode.
- **Fix:** Complete the `.planner[data-theme=light]` token map, add `.text-always-white` for brand-colored pills, switch `VehicleModal` scrim to `bg-black/70`, and replace legacy `bg-slate-950/*` / `bg-white/8` with semantic surface tokens (`bg-surface`, `bg-field`, `bg-card`, `bg-raised`).

#### U3. [HIGH] Conflicting & Redundant Controls + Broken Back-Stack in `PlanOptionsModal.tsx`
- **Locations:** `src/components/PlanOptionsModal.tsx:206, 412-436, 534-589, 744-791, 905-956`, `src/panels/Dialogs.tsx:161-178`, `src/panels/VehicleCard.tsx:60`
- **Diagnosis:**
  1. **Bike rack chaos:** Controlled in **3 places** with **4 different names** (*Gravelbike* preset, *Fahrradträger montiert* switch, *Rad* in 5-way cargo selector, *Rennrad* badge on `VehicleCard`).
  2. **Silent reserve conflict:** Enabling *"Ich lade am Ziel"* forces `8 %` arrival SoC (`CHARGE_AT_DESTINATION_SOC_PCT = 8`), while the *"Am Ziel"* slider and *"Kein Lader am Ziel (40 %)"* chip stay enabled underneath without turning off the switch — drivers click 40 % while the planner silently plans for **8 %**.
  3. **Broken back-stack:** Clicking *"Ladekarten-Wallet"* or *"Bevorzugte Ladenetzwerke"* calls `handleSave()`, triggering an immediate replan AND closing `PlanOptionsModal` (defeating `Dialogs.tsx:161`'s hidden-modal return stack), and both rows open the identical tab.
- **Fix:** Remove the standalone `Fahrradträger montiert` switch (single source of truth = 5-way cargo selector, unified label `Fahrradträger` / `Bike rack`); auto-clear `chargeAtDestination` when the slider/presets change (and show an explicit `8 %`-override lock notice while active); merge the two wallet/network rows and don't unmount `PlanOptionsModal` when jumping to `SettingsModal`; add a sticky bottom Apply footer for thumb ergonomics.

#### U4. [HIGH] `ResultPanel` Buries Charging Stop #1 Below ~1.5–2 Viewports of Chrome
- **Location:** `src/components/TripSummary.tsx:218-710`
- **Diagnosis:** Pre-drive users scroll past 7 stacked blocks — including **post-trip `TripReview` ("Verbrauch nach der Fahrt auswerten")** — before seeing Charging Stop #1.
- **Fix:** Move `TripReview` to the bottom unless `reviewTrip === true` (just ended a drive); tuck Speed Sweet-Spot cleanly below Stop #1 or into a compact toggleable strip so Charging Stop #1 sits above the fold.

#### U5. [HIGH] Touch-Hostile Ergonomics & WCAG Accessibility Gaps
- **Locations:** `src/components/ElevationSocChart.tsx:128-136`, `src/components/TripSummary.tsx:329, 633`, `src/components/LiveDriveOverlay.tsx:433, 578, 842, 966`, `src/panels/HomePanel.tsx:168, 214, 294`, `src/components/PlaceInput.tsx:281, 292`, `src/components/trip/ChargingStopCard.tsx:154, 287`, `src/components/trip/DestinationChargersSection.tsx:78`, `src/panels/SavedPanel.tsx:61`, `src/components/SettingsModal.tsx:730`, `src/components/Controls.tsx:78`, `src/components/UpdatePrompt.tsx:21`
- **Diagnosis:**
  - **Desktop-only `title` tooltips** hide toll prices, IG-L EV exemptions, P10–P90 band explanations, and the overnight `🌙` waypoint chip's purpose from touchscreen users; `ElevationSocChart` only binds `onMouseMove` (unscrubbable on touchscreens).
  - **Hazardous & undersized touch targets:** In `LiveDriveOverlay`, `Auto/Manuell` (`36px`) sits directly beside `Beenden` (`36px`, no confirm) and the banner dismiss `X` is `14×14px`; `PlaceInput` clear/GPS and `HomePanel` delete-recent buttons are `28×28px`; `DestinationChargersSection` Maps link is `14×14px`.
  - **20+ icon-only buttons** lack `aria-label` (2 have *zero* accessible name: `SavedPanel.tsx:61` Back and `SettingsModal.tsx:730` Delete card); `VehicleCard`'s `PillSlider` announces simply `"Slider"`; `UpdatePrompt` overlaps mobile `Toolbar` at `<640px`.

### 3.2 Medium UX, Discoverability & i18n Polish

- **Duplicate `HomePanel` / `VehicleCard` header (`HomePanel.tsx:238-248`, `VehicleCard.tsx:28-76`):** Expanding the vehicle accordion repeats vehicle name, kWh, and SoC twice inside nested cards; `VehicleCard` has 3 redundant buttons all opening `VehicleModal`.
- **Feature Discoverability:** Unlabeled overnight `🌙` chip (`DestinationsPanel.tsx:246`), zero hint for Click-on-Map, desktop-only drag-route hint hidden at `<1000px`, `<details>` summary reading `"Tarife, Status & Alternativen (0)"` even when tariffs & health voting exist inside, and immediate `Defekt` exclusion without undo.
- **i18n & Locale Leaks:** Hardcoded German tooltips in `PhysicsWeatherTab.tsx:113, 118` and `HomePanel.tsx:316`; `'Zuhause'`/`'Arbeit'` saved literally in `PlaceEditorModal.tsx:70-72`; `ResultPanel.tsx:125` omits `serverText(...)` on `'Aktuelle Position'`; `"Scenic"` and `"Reviews"` left untranslated in German mode; inconsistent `.toFixed(1)` (`.` decimal) mixed with `formatDecimal` (`,`) in German UI.

---

## 4. Execution Roadmap & Remediation Status (All 3 Sprints Completed)

### ✅ Sprint A — Correctness & Data Integrity ([#57](https://github.com/punkueberfall/ortinga-drive/issues/57) · PR [#60](https://github.com/punkueberfall/ortinga-drive/pull/60))
1. Fixed `selectDpCandidates` `[startKm, endKm]` slicing (`A1`), round-trip overnight waypoint projection (`A2`), and `cargoMode` isolation in `segmentModel` & `calibration` (`A3`).
2. Wired `waypointResets` into `speedAdvisor`, `calibration`, `dynamicDrive`, `activeRoute`, and `replanStopsOnRoute` (`A4`, `A8`), fixed cold-battery overnight preheating (`A5`), fixed locked-charger DP deadlocks (`A6`), excluded `healthStatus === 'broken'` in Android Auto replan, synced `?bike=1` with `cargoMode`, and replaced hardcoded `1.06` with `DC_CHARGING_LOSS_FACTOR`.
3. Hardened `profileSync` item/tombstone timestamp clamping & `useProfileSync` in-flight revision race (`A7`).

### ✅ Sprint B — Production Security & Workers Ops Hardening ([#58](https://github.com/punkueberfall/ortinga-drive/issues/58) · PR [#61](https://github.com/punkueberfall/ortinga-drive/pull/61))
1. Shipped HTTP security headers + CSP (`public/_headers`, `server/app.ts`, `server/node-entry.ts`) and `Cache-Control: no-store` on private endpoints (`S1`).
2. Wired `RATE_LIMIT_RPM` & `TRUST_PROXY` in `node-entry.ts` / `docker-compose.yml`, hardened `clientIp()`, extended rate limiting across all `/api/*` endpoints (`S2`), and locked down `docker-compose.telemetry.yml` + pinned non-root `telemetry-bridge/` image (`S3`).
3. Enforced streamed `bodyLimit` + strict write schema sanitization (`S4`), defaulted `redirect: 'manual'` + removed `maps.mail.ru` + SSRF loopback/metadata blocking (`S5`), removed all `innerHTML`/`.setHTML()` sinks from `RouteMap.tsx` (`S6`), throttled `stationHealth` KV writes & moved `amenities` to memory + guarded corridor cache (`S7`), and hardened `Dockerfile`, `node-entry.ts`, `ocm.ts`, `fileKv.ts`, `offlineMap.ts`, `storage.ts`, and `exportRoute.ts` (`S8–S12`).

### ✅ Sprint C — UI/UX Polish, Light Mode & Frontend Performance ([#59](https://github.com/punkueberfall/ortinga-drive/issues/59) · PR [#62](https://github.com/punkueberfall/ortinga-drive/pull/62))
1. Completed Light Mode token overrides + `VehicleModal` dark scrim + semantic `bg-card` surfaces + theme-aware `ElevationSocChart` (`U2`).
2. Defaulted mobile `result` & `drive` bottom sheet to `level = 1` (`48 dvh`), added collapsed live-drive HUD bar (`level = 0`), and fixed `ChevronUp` affordance (`U1`).
3. Cleaned up `PlanOptionsModal` (single cargo selector, synced `chargeAtDestination`, merged Wallet/Networks back-stack row, sticky Apply bar, `U3`), promoted Charging Stop #1 above the fold + rendered all speed options + tap-expandable toll advisories (`U4`), added touch scrubbing + 40–44 px targets + missing `aria-label`s + i18n polish (`U5`), and memoized `buildEffectivePlanRequest` + `planningVehicle`.
