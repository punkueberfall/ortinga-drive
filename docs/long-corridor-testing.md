# Long-Corridor and International (> 3,000 km) CI Testing

This document describes the deterministic, offline CI test suite added for Issue #157 to cover multi-thousand-kilometre and cross-border EV route planning across the real provider adapters and trip optimizer (Issues #152, #153, #154, and #156).

## Separation from Real-World Field Validation (#117)

All corridors, terrain profiles, weather forecasts, and charging station catalogs in this CI suite are **100 % synthetic and anonymized** (coarse `>= 0.05°` continental control coordinates, zero private addresses, zero recorded GPS traces, and zero live API keys or network calls).

They verify **software integration, algorithmic invariants, provider fallback budgets, cache-poisoning safeguards, and UI safety gates** — they do **not** claim or substitute for real-world on-road energy, arrival-SoC, or charging-time accuracy. Real-world field measurements and paired prediction-vs-measurement reporting remain tracked separately in **Issue #117** and [docs/field-validation.md](./field-validation.md).

## Synthetic Fixtures

Defined in [`tests/fixtures/internationalCorridors.ts`](../tests/fixtures/internationalCorridors.ts):

- **`SHORT_CONTROL_CORRIDOR` (~180 km, 4 km sample spacing)**: Regional control route verifying that short trips stay single-leg with `<= 3` TomTom anchor calls, zero supplementary Overpass retries, and `1 + 1` Open-Meteo elevation/forecast requests.
- **`CORRIDOR_2700KM` (2,700 km, 8 km sample spacing)**: Multi-stop continental corridor exercising anchor scaling (#152), cross-provider station merging (#153), and reserve compliance across 8+ charging stops.
- **`INTERNATIONAL_CORRIDOR_3250KM` (3,250 km, 8 km sample spacing, > 400 route points)**: Cross-border synthetic corridor traversing DE → AT → IT → FR → ES latitude/longitude bands (crossing `0°` Prime Meridian from `+13.4°E` to `-9.15°W`), exercising 270-point elevation downsampling & interpolation (#156), bounded provider anchor caps, and 10+ ordered DC charging stops.
- **`createSyntheticProviderFetch`**: Deterministic offline `fetch` router that emulates TomTom Nearby Search & Charging Availability, Overpass QL bounding-box queries across mirrors, Open Charge Map v3 POIs, Open-Meteo `/v1/elevation`, and Open-Meteo `/v1/forecast` while rejecting any unhandled external URL.

## Scenarios Covered

Executed end-to-end through the real `findCorridorChargers`, `supplementCorridorChargers`, `enrichRouteWithElevationAndWeather`, and `planTrip` / `evaluateRoute` pipeline in [`tests/internationalCorridor.test.ts`](../tests/internationalCorridor.test.ts) and verified in the browser in [`e2e/long-corridor.spec.ts`](../e2e/long-corridor.spec.ts):

1. **Feasible multi-stop charging chain (180 km control, 2,700 km corridor, and 3,250 km cross-border corridor)**: Asserts `routeStatus === 'ready'`, strictly increasing `distanceFromStartKm`, stop arrival reserves (`arrivalSocPct >= minChargerArrivalSocPct`), destination reserve (`summary.arrivalSocPct >= minDestinationSocPct`), non-negative profile SoC, and bounded per-provider HTTP call counts.
2. **Sparse HTTP 200 primary response & reachability gap repair (#153 + #154)**: Verifies both (a) automatic Overpass supplementation when TomTom returns HTTP 200 with a > 1,000 km sparse hole and (b) planner-level `unresolvedGap` detection triggering targeted `supplementCorridorChargers` retries only on the broken `[startKm, endKm]` section.
3. **Missing elevation & live weather + non-poisoning cache recovery (#156)**: Verifies graceful fallback warnings under full (`HTTP 500`) and partial Open-Meteo outages on > 3,000 km routes, confirms degraded `wx:` entries are never written to cache, and verifies immediate live `open-meteo` recovery on the next run.
4. **Restrictive charger filters without silent relaxation**: Exercises `minChargerPowerKw`, `preferWalletNetworksOnly`, and `excludedChargerIds` across an 880 km cross-border stretch, asserting `diagnostics.reason === 'excluded_or_filtered_stations'`, `filteredOutCount > 0`, and zero excluded stations in the result.
5. **Genuinely unreachable leg vs. incomplete provider coverage**: Asserts `diagnostics.reason === 'infeasible_leg'` with approximate `gapIntervalKm` and bounded `supplementRetries <= 2` when provider coverage is complete, versus `diagnostics.reason === 'incomplete_charger_data'` with `uncoveredIntervalsKm` when Overpass suffers an `HTTP 504` outage beyond TomTom's 18-anchor cap.
6. **Playwright user-facing UI verification (`e2e/long-corridor.spec.ts`)**: Verifies that a > 3,000 km feasible plan renders `3250 km`, ordered charging stop cards in the DOM timeline, reserve badges, route warnings, and an active start-drive action, while an unreachable > 3,000 km plan renders an alert, blocks starting navigation, and exposes filter-adjustment recovery controls.

## Running Locally and in CI

Run the Vitest unit/integration suite:

```bash
npx vitest run tests/internationalCorridor.test.ts
```

Build the production bundle and run the Playwright browser E2E verification (100 % offline, no API keys required):

```bash
npm run build
npx playwright test e2e/long-corridor.spec.ts
```
