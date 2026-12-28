# Ortinga Drive — Architecture Review & EV Driver Roadmap

> Historical review. See [current build evidence and open limitations](release-and-recovery.md).

> **Audit Date:** 2026-12-26 · **Baseline Commit:** `3e6cb6a` · **Test Suite:** 46 files / 289 tests passing (Vitest 5.1.2)

---

## 1. System Architecture Assessment

Ortinga Drive follows a clean four-layer architecture enforced automatically by [`tests/architecture.test.ts`](../tests/architecture.test.ts) (zero layer violations, zero circular imports):

```mermaid
flowchart LR
  subgraph Client["Client (React + Vite PWA + MapLibre)"]
    UI["src/panels & src/components"]
    State["src/state & src/features"]
    Lib["src/lib (apiClient, storage, offlineMap, i18n)"]
    UI --> State --> Lib
  end

  subgraph Shared["Isomorphic Domain (shared/)"]
    Physics["physics.ts & physicsConstants.ts"]
    Opt["optimizer.ts & speedAdvisor.ts"]
    Drive["dynamicDrive.ts & tracking.ts"]
    Pricing["pricing.ts & tolls.ts & austria.ts"]
    Cal["calibration.ts & segmentModel.ts"]
  end

  subgraph Server["Edge/Node API (Hono)"]
    Routes["server/routes/* & validation.ts"]
    Planning["server/planning/* (plan, evaluate, corridor)"]
    Services["server/services/* (routing, chargers, ocpdb, econtrol, amenities)"]
    KV["Cloudflare KV / FileKV"]
    Routes --> Planning --> Services --> KV
  end

  subgraph Android["Native Android Auto (android/)"]
    AA["SbrpNavigationScreen + CarDynamicPlanner + BleObd2Client"]
  end

  Client --> Shared
  Server --> Shared
  Client -->|HTTPS JSON| Routes
  AA -->|HTTPS JSON| Routes
```

### What Is Already Excellent
- **Strict dependency boundaries:** `shared/` has zero runtime dependencies on `src/` or `server/`; no circular imports exist anywhere in the codebase.
- **Physics-grounded consumption & calibration:** Air density by temperature/altitude, real wind vectors, heat-pump COP vs. PTC, wet/cold tyre rolling resistance, battery preconditioning, temperature-band calibration (`< 5 °C`, `5–20 °C`, `> 20 °C`), and ridge-regressed segment learning (`shared/segmentModel.ts`).
- **Cloudflare Workers & provider budget discipline:** Per-host circuit breaker + 429 pacing (`server/lib/http.ts`), quantized geographic TomTom cell cache (`server/services/chargers.ts`), partial-429 Overpass fallback, OCPDB live German stall status (`server/services/ocpdb.ts`), and E-Control Austrian ad-hoc prices.
- **Resilient PWA & offline capability:** Route-corridor vector tile caching (`src/lib/offlineMap.ts`), Cloudflare Access session-expiry recovery, explicit sync-error diagnostics (`SyncErrorPanel.tsx`), and full DE/EN parity enforced by `tests/serverTexts.test.ts`.

### Concrete Architecture & Code-Health Gaps Found
| Area | Finding | Impact | Tracked Issue |
| --- | --- | --- | --- |
| **API Validation & CORS** | `server/validation.ts` omits bounds for physics/vehicle parameters (`cd`, `frontalAreaM2`, `curbWeightKg`, `drivetrainEfficiency`, `chargingCurve`, `maxHighwaySpeedKmh`, `extraWeightKg`); `security.ts` omits `X-TomTom-Key` & `X-Request-Id` from CORS `allowHeaders`. | Malformed payloads can trigger `NaN`/`Infinity` in physics; cross-origin deployments fail preflight on geocode requests. | #38 |
| **DP Solver Scaling** | `interpolateSampleAtKm` uses linear scan; `solveChargingStopsDp` runs `O(N²·S)` nested loops over route samples. | Unnecessary CPU burn on long European trips and inside Cloudflare Workers' CPU budget. | #47 |
| **Frontend Bundle Size** | Main chunk `dist/assets/index-*.js` is ~537 kB because heavy modals (`SettingsModal`, `PlanOptionsModal`, `VehicleModal`, `LiveDriveOverlay`) load eagerly. | Slower cold start on mobile PWA + Rollup >500 kB warning. | #39 |
| **Component Monoliths & Public Rate Limiting** | `TripSummary.tsx` (1,304 LOC), `SettingsModal.tsx` (1,002 LOC), `LiveDriveOverlay.tsx` (972 LOC), `RouteMap.tsx` (945 LOC); no optional per-IP rate limiter for public deployments. | Harder code reviews; public self-hosted servers rely solely on `API_TOKEN`. | #46 |

---

## 2. In-Depth EV Driver Community Research (2025–2026)

Synthesizing recurring real-world pain points across European and international EV communities (`r/Elektroautos`, `r/electricvehicles`, long-distance road-trip reports):

1. **Tariff & Card Transparency:** Drivers hate arriving at expensive ad-hoc chargers when they carry subscription/roaming cards — and want full side-by-side price clarity across their wallet at every stop, plus a strict "my cards only" filter.
2. **Speed vs. Charging Time Trade-Off ("Sweet-Spot"):** Drivers constantly wonder whether cruising at 110–115 km/h instead of 130 km/h skips a charging stop and arrives *faster* and *cheaper* overall.
3. **Trailer, Caravan & Roof-Box Physics:** Towing a caravan or carrying a roof box increases drag by 15%–90% and demands multi-stall / pull-through highway hubs — yet almost no route planner models realistic towing physics cleanly.
4. **Night-Time Safety, 24/7 Amenities & Lighting:** Being routed at 22:30 to a dark industrial lot with locked restrooms is a top family road-trip complaint. Real OSM `opening_hours=24/7` and `lit=yes` signals directly address this.
5. **Multi-Day / Overnight Hotel Charging:** Setting a per-waypoint overnight departure SoC (e.g. 80%–100% after hotel AC charging) avoids artificial fast-charging stops right before or after an overnight stay.
6. **Station Reliability & Outage Memory:** Marking throttled/broken sites and tracking recurring congestion builds trust over time.

---

## 3. Issue Backlog & Delivery Plan

### Delivered Immediately in Phase 1 PR
- **#38** `arch(validation)` — Full physics/vehicle/option input validation + CORS `X-TomTom-Key` / `X-Request-Id` headers
- **#47** `perf(optimizer)` — Binary search interpolation + `O(N·(N+S))` single-pass DP leg-energy precomputation
- **#39** `perf(web)` — Code-splitting heavy modals & `LiveDriveOverlay` (main chunk well under 500 kB)
- **#40** `feat(ev)` — Aerodynamic cargo & towing physics profiles (`none`, `bike_rack`, `roof_box`, `trailer_small`, `caravan`)
- **#41** `feat(ev)` — Physics-backed Highway Speed Sweet-Spot Advisor (`shared/speedAdvisor.ts`, 0 extra API calls, 1-tap speed apply)
- **#42** `feat(chargers)` — OSM `24/7` & lighting amenity detection + collapsible all-card tariff breakdown per charging stop

### Tracked Roadmap Issues (Next Iterations)
- **#43** `feat(ev)` — Multi-day trips with per-waypoint overnight departure SoC
- **#44** `feat(chargers)` — Strict "my wallet networks only" toggle + pull-through stall metadata
- **#45** `feat(reliability)` — Charger health score, quick failure reporting & stall availability history
- **#46** `arch(ops)` — Optional per-IP API rate limiting + decomposing large UI monoliths
