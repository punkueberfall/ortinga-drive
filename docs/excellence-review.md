# Ortinga Drive engineering review

**28 December 2026 · [Reviewed revision 34a2fdf](https://github.com/punkueberfall/ortinga-drive/tree/34a2fdf6557868eb768fe81a051c5e3e5610e2a1) · 7.2/10**

## Follow-up · 28 December 2026

The score and release recommendation below describe the reviewed revision. The following changes address the seven P1 and five P2 findings. Automated regression tests cover the reported scenarios. Real vehicle measurements remain outstanding in [#117](https://github.com/punkueberfall/ortinga-drive/issues/117). No new field-based score has been assigned.

| Issues | Change | Regression evidence |
| --- | --- | --- |
| #133, #137 | [Departure advice and GPS](https://github.com/punkueberfall/ortinga-drive/pull/149) | Missing, distant or stale fixes suppress readiness. A matching stop allows a cue. Android tests cover recovery and fix order. |
| #134, #136, #144 | [Planning](https://github.com/punkueberfall/ortinga-drive/pull/148) | Changed forecast hours, provider outages, oscillation, viable and infeasible detours, and route promotion. |
| #135 | [Active route](https://github.com/punkueberfall/ortinga-drive/pull/146) | Delayed Node replan and concurrent Workers writes preserve the winning route. Read the [cutover notes](workers-profile-sync.md#active-route-handoff) before deployment. |
| #138–140 | [Profile sync](https://github.com/punkueberfall/ortinga-drive/pull/147) | Replayed deletions, concurrent fields and edits during three startup responses. |
| #141–142 | [Saved plans and telemetry](https://github.com/punkueberfall/ortinga-drive/pull/145) | Reopening a synced route retains its target. A failed write is distinguishable from a skipped one. |
| #143 | [Itinerary time](https://github.com/punkueberfall/ortinga-drive/issues/143) | Expanded and collapsed mobile totals, legacy plans, round-trip handoff and Android progress before, during and after a stay. |

## Original assessment

**Release recommendation for 34a2fdf.** Hold wider use of automatic departure advice and unattended replanning until the P1 cases below pass regression tests. The most important failure is a positive departure cue at a charger 130 km before the planned one. The profile sync findings also matter for users who switch between phone and desktop.

[Previous audit, 26 December](https://github.com/punkueberfall/ortinga-drive/blob/34a2fdf6557868eb768fe81a051c5e3e5610e2a1/docs/excellence-review.md) · [CI at the reviewed revision](https://github.com/punkueberfall/ortinga-drive/actions/runs/52279657748) · [Change history](ROADMAP.md) · [Open issues](https://github.com/punkueberfall/ortinga-drive/issues)

## Scorecard

The overall score is the arithmetic mean of ten equally weighted engineering judgments. A 6 indicates a working primary flow with a material failure in a realistic scenario. An 8 requires regression coverage and bounded failure behavior across the main paths. A 9 or higher requires comparable evidence on edge cases and representative deployments or devices where relevant. A release blocker remains a blocker regardless of the mean.

| Criterion | /10 | Evidence and limiting factor |
| --- | ---: | --- |
| Route selection and charging | 6.5 | Reserve checks and overnight charge preservation work in covered cases. Detour removal can discard a reachable itinerary. |
| Energy and forecast model | 7.0 | Temperature, elevation and regeneration are modeled. The final weather can disagree with the energy profile. Field accuracy remains unmeasured. |
| Live Drive | 6.0 | Both phone views share progress and handle expired telemetry. Charging advice can still use a distant stop. |
| Android Auto | 6.0 | Vehicle-specific handoff and charging fixtures improved parity. Coordinates and route revisions can become stale. |
| Profile integrity | 6.0 | Transactional Workers writes and staged FileKV commits protect storage. Profile merge and startup can still discard edits. |
| Usability and accessibility | 7.5 | Keyboard focus and mobile dialogs have browser tests. Saved target loss and inconsistent time labels reduce predictability. |
| Architecture | 8.0 | The optimizer entry point is 211 lines with eight internal modules and import checks. LiveDriveOverlay, TripSummary and VehicleModal still span 912, 891 and 768 lines. |
| Performance and offline behavior | 8.0 | Deferred results and offline reload are tested. MapLibre remains a 1.06 MB eager dependency and device timings are missing. |
| Tests and CI | 8.5 | The suite covers multiple runtimes and deterministic fixtures. It misses several cross-request orderings and Firefox checks only selected interactions. |
| Operations and documentation | 8.5 | Recovery tests, build identification and the migration guide are useful. Telemetry acknowledgements can overstate durability. Production configuration was not inspected. |

The earlier 8.4/10 assessment covered the same application code. Only README and redeploy instructions changed between [53ad6ae and this baseline](https://github.com/punkueberfall/ortinga-drive/compare/53ad6ae...34a2fdf). The lower rating reflects additional evidence and stricter criteria. It does not measure a decline between builds.

## Evidence

Three parallel explorers reviewed routing, synchronization and mobile behavior. The integrator checked source paths, ran the repository checks and added temporary offline probes. No production data was used.

| Check | Result |
| --- | --- |
| Local type checking, lint and formatting | Passed |
| Vitest | 398 passed in 60 files. Coverage was 64.63% of statements, 58.53% of branches, 63.34% of functions and 66.33% of lines. |
| Workers | The separate workerd integration passed against disposable storage. This tests concurrent collection changes and migration, not all merge semantics. |
| Production build | [Budgets](build-budget.md) passed. Entry 443,100 bytes, non-map static JavaScript 151,212 gzip bytes, MapLibre 1,058,988 raw bytes. These are build sizes. |
| Browser | Local Chromium passed 19/19 after replacing a missing system browser binary. The pinned CI run passed 22/22 across Chromium and the selected Firefox cases. |
| Android | The pinned CI run passed lint, JVM tests and builds. Kotlin control flow was reviewed without a physical head unit. |
| Additional probes | The scenarios below are separate from CI. The saved-route probe intentionally asserted retention of a 90% target and failed. Numerical results are synthetic fixtures. |

## What held up from the previous fixes

- **#100–104.** Rejected replans keep the current trip in the covered failure paths. Mobile progress advances past stops. The car receives the trip vehicle. A successful but obsolete response still needs a separate guard.
- **#105–110.** FileKV commit failures, overlapping Workers collection edits, stale search results, overnight surplus, arrival dates and desktop focus have regression coverage. Server-side serialization alone cannot resolve stale client intent.
- **#111–116.** The entry bundle is below 500 kB. Recovery is rehearsed against disposable data. The optimizer, dialogs and map lifecycle have separate modules and the browser suite covers offline recovery.
- **[#117](https://github.com/punkueberfall/ortinga-drive/issues/117).** The [measurement procedure](field-validation.md) and cross-platform charging vectors exist. Keep this open pending consented real journeys across vehicles, terrain and temperatures. No field accuracy percentage is justified.

## Findings and acceptance tests

P1 indicates incorrect travel advice, loss of a usable plan or loss of user data. P2 indicates a narrower consistency or observability defect. Each issue records the evidence type so a static finding can be distinguished from an executed test.

### P1 · [#133](https://github.com/punkueberfall/ortinga-drive/issues/133) · Require a matching stop before suggesting departure

**Web fixture and Android source.** At km 20, charging at 45% matched a stop at km 150 with a 40% departure target. Web reported ready. With no planned stops it also returned ready at 45% by using current charge as the target. Kotlin reads the next target without checking proximity.

**Acceptance.** Show an unknown state for unmatched sessions unless remaining energy and reserve have been verified. Cover a far stop, missing location, no stops and a valid stop on both platforms. Suppress sound and haptics for unknown readiness.

[dynamicDrive.ts L416-435](https://github.com/punkueberfall/ortinga-drive/blob/34a2fdf6557868eb768fe81a051c5e3e5610e2a1/shared/dynamicDrive.ts#L416-L435) · [LiveDriveOverlay.tsx L235-244](https://github.com/punkueberfall/ortinga-drive/blob/34a2fdf6557868eb768fe81a051c5e3e5610e2a1/src/components/LiveDriveOverlay.tsx#L235-L244) · [CarDynamicPlanner.kt L240-273](https://github.com/punkueberfall/ortinga-drive/blob/34a2fdf6557868eb768fe81a051c5e3e5610e2a1/android/app/src/main/java/com/ortinga/sbrp/route/CarDynamicPlanner.kt#L240-L273)

### P1 · [#134](https://github.com/punkueberfall/ortinga-drive/issues/134) · Keep the forecast, energy profile and route status consistent

**Offline provider fixture.** On a synthetic 180 km route, limiting 130 km/h to 80 moved the forecast time from 83 to 135 minutes. The stub changed from calm and 22 °C to wet, 0 °C and 35 km/h headwind. At 60% start the response showed the new wind but the calm profile and ready at 17.9%. Replay with the updated samples yielded −9.7%.

**Acceptance.** Use a bounded replay when forecast anchors change. Return one consistent forecast, profile, stop plan and feasibility decision. Test a changed hour, unchanged hour and provider failure.

[evaluate.ts L369-384](https://github.com/punkueberfall/ortinga-drive/blob/34a2fdf6557868eb768fe81a051c5e3e5610e2a1/server/planning/evaluate.ts#L369-L384) · [evaluate.ts L424-452](https://github.com/punkueberfall/ortinga-drive/blob/34a2fdf6557868eb768fe81a051c5e3e5610e2a1/server/planning/evaluate.ts#L424-L452)

### P1 · [#135](https://github.com/punkueberfall/ortinga-drive/issues/135) · Prevent a late car replan from replacing a newer handoff

**Offline API interleaving.** Pause the routing provider during a replan for trip A. Send trip B and verify GET returns B. Releasing the provider returned 200 for A and switched GET back to A. The server checks sentAt before awaiting planning and saves without checking the active revision at commit.

**Acceptance.** Coordinate handoff and replan writes. Atomically reject stale revisions on Node and Workers. Assert a third reader still sees B after the late response, including simultaneous replans.

[profile.ts L387-411](https://github.com/punkueberfall/ortinga-drive/blob/34a2fdf6557868eb768fe81a051c5e3e5610e2a1/server/routes/profile.ts#L387-L411) · [profile.ts L491-522](https://github.com/punkueberfall/ortinga-drive/blob/34a2fdf6557868eb768fe81a051c5e3e5610e2a1/server/routes/profile.ts#L491-L522) · [activeRoute.ts L24-42](https://github.com/punkueberfall/ortinga-drive/blob/34a2fdf6557868eb768fe81a051c5e3e5610e2a1/server/services/activeRoute.ts#L24-L42)

### P1 · [#136](https://github.com/punkueberfall/ortinga-drive/issues/136) · Preserve reachable multi-day plans when avoiding charger detours

**Offline provider fixture.** On a synthetic 360 km route at 130 km/h, start at 50%, overnight at km 180 with a 65% target, chargers at km 60 and 250. A 25 km detour to the first charger triggered its removal. The remaining second-day stop satisfied the nonempty check, but minimum SoC fell to −25.7%. Keeping the first stop produced a ready plan with 13% minimum.

**Acceptance.** Replay both candidates on routed geometry before preferring a shorter detour. Preserve feasibility, locks and reserves on every leg. Include an actually viable shorter replacement as a control.

[evaluate.ts L184-217](https://github.com/punkueberfall/ortinga-drive/blob/34a2fdf6557868eb768fe81a051c5e3e5610e2a1/server/planning/evaluate.ts#L184-L217) · [legPlanner.ts L125-142](https://github.com/punkueberfall/ortinga-drive/blob/34a2fdf6557868eb768fe81a051c5e3e5610e2a1/shared/optimizer/legPlanner.ts#L125-L142)

### P1 · [#137](https://github.com/punkueberfall/ortinga-drive/issues/137) · Gate manual and automatic replans on a fresh accepted GPS fix

**Static Kotlin control flow.** The screen stores raw coordinates before track validation and accepts last-known coordinates without an age limit. A rejected fix or GPS loss can leave usable-looking coordinates alongside older progress. Fresh battery data can then trigger a replan from the wrong position. No physical head unit was used.

**Acceptance.** Derive position and progress from one accepted fix. Exercise stale, inaccurate and out-of-order locations, both replan paths, then recovery with fresh GPS. Keep the existing route while waiting.

[SbrpNavigationScreen.kt L87-96](https://github.com/punkueberfall/ortinga-drive/blob/34a2fdf6557868eb768fe81a051c5e3e5610e2a1/android/app/src/main/java/com/ortinga/sbrp/car/SbrpNavigationScreen.kt#L87-L96) · [SbrpNavigationScreen.kt L259-283](https://github.com/punkueberfall/ortinga-drive/blob/34a2fdf6557868eb768fe81a051c5e3e5610e2a1/android/app/src/main/java/com/ortinga/sbrp/car/SbrpNavigationScreen.kt#L259-L283) · [SbrpNavigationScreen.kt L552-580](https://github.com/punkueberfall/ortinga-drive/blob/34a2fdf6557868eb768fe81a051c5e3e5610e2a1/android/app/src/main/java/com/ortinga/sbrp/car/SbrpNavigationScreen.kt#L552-L580) · [CarDynamicPlanner.kt L91-92](https://github.com/punkueberfall/ortinga-drive/blob/34a2fdf6557868eb768fe81a051c5e3e5610e2a1/android/app/src/main/java/com/ortinga/sbrp/route/CarDynamicPlanner.kt#L91-L92)

### P1 · [#138](https://github.com/punkueberfall/ortinga-drive/issues/138) · Stop replayed clear markers from deleting newer recent places

**Direct mergeProfiles fixture.** Clear history at 10:01, add Graz at 10:02, save again at 10:03 on the latest revision. The count changed from one to zero. The server advanced the old clear marker to 10:02 and treated the new entry as deleted.

**Acceptance.** Distinguish a new delete from a replayed marker. Repeat saves after a clear and after re-creating an ID. Verify later intentional deletes still work with clock skew.

[profileSync.ts L95-125](https://github.com/punkueberfall/ortinga-drive/blob/34a2fdf6557868eb768fe81a051c5e3e5610e2a1/server/services/profileSync.ts#L95-L125) · [profileSync.ts L469-481](https://github.com/punkueberfall/ortinga-drive/blob/34a2fdf6557868eb768fe81a051c5e3e5610e2a1/server/services/profileSync.ts#L469-L481) · [profile.ts L301-318](https://github.com/punkueberfall/ortinga-drive/blob/34a2fdf6557868eb768fe81a051c5e3e5610e2a1/src/features/profile.ts#L301-L318)

### P1 · [#139](https://github.com/punkueberfall/ortinga-drive/issues/139) · Keep user changes made during the initial profile load

**Isolated Chromium hook harness.** Start from a previously synced browser. Delay the initial profile GET, save a favorite through the real save handler, then return a profile without the favorite. Before the response the favorite existed locally and dirty was false. Afterwards the list was empty and no PUT occurred.

**Acceptance.** Track local edits from the start of loading. Merge or rebase them when the remote profile arrives. Verify success, empty and failed GET responses and persistence after reload.

[profile.ts L227-252](https://github.com/punkueberfall/ortinga-drive/blob/34a2fdf6557868eb768fe81a051c5e3e5610e2a1/src/features/profile.ts#L227-L252) · [profile.ts L371-384](https://github.com/punkueberfall/ortinga-drive/blob/34a2fdf6557868eb768fe81a051c5e3e5610e2a1/src/features/profile.ts#L371-L384) · [places.ts L99-107](https://github.com/punkueberfall/ortinga-drive/blob/34a2fdf6557868eb768fe81a051c5e3e5610e2a1/src/features/places.ts#L99-L107)

### P2 · [#140](https://github.com/punkueberfall/ortinga-drive/issues/140) · Preserve independent profile edits made from stale snapshots

**Direct two-device merge fixture.** Two devices read revision 1. A saves Work as Office at revision 2. B only adds a favorite to its older snapshot and uploads later. The favorite survives but Work becomes null. A new upload timestamp selects all profile-wide fields together.

**Acceptance.** Preserve untouched fields or return a conflict for a stale snapshot. Test independent changes to places, vehicle selection and options in both upload orders, plus genuine same-field conflicts.

[profileSync.ts L469-498](https://github.com/punkueberfall/ortinga-drive/blob/34a2fdf6557868eb768fe81a051c5e3e5610e2a1/server/services/profileSync.ts#L469-L498) · [profile.ts L301-318](https://github.com/punkueberfall/ortinga-drive/blob/34a2fdf6557868eb768fe81a051c5e3e5610e2a1/src/features/profile.ts#L301-L318)

### P2 · [#141](https://github.com/punkueberfall/ortinga-drive/issues/141) · Retain per-stop charging targets when reopening saved routes

**Extra Chromium scenario.** In the Graz–Munich fixture, set Radstadt to 90%, save with the heart, return home and open Saved routes. The next request retained chg-ionity-radstadt in the lock list but omitted its 90% target. The existing reload test covers session recovery, a different path.

**Acceptance.** Persist target overrides with saved routes and restore them when replanning. Check save, sync and reopen, legacy plans and excluded stations. Keep current global preferences.

[trip.ts L117-133](https://github.com/punkueberfall/ortinga-drive/blob/34a2fdf6557868eb768fe81a051c5e3e5610e2a1/src/features/trip.ts#L117-L133) · [types.ts L336-348](https://github.com/punkueberfall/ortinga-drive/blob/34a2fdf6557868eb768fe81a051c5e3e5610e2a1/shared/types.ts#L336-L348) · [SavedPanel.tsx L103-114](https://github.com/punkueberfall/ortinga-drive/blob/34a2fdf6557868eb768fe81a051c5e3e5610e2a1/src/panels/SavedPanel.tsx#L103-L114)

### P2 · [#142](https://github.com/punkueberfall/ortinga-drive/issues/142) · Report actual persistence outcomes for webhook readings

**Injected KV failure.** A telemetry push with a throwing KV put returned HTTP 200 and persistedToKv=true. The service retained the reading in memory. Throttled writes also report success from the presence of the binding alone.

**Acceptance.** Distinguish accepted in memory, skipped, persisted and failed writes. Test a fresh reader, quota throttling, failure and retry without removing throttling.

[telemetry.ts L301-302](https://github.com/punkueberfall/ortinga-drive/blob/34a2fdf6557868eb768fe81a051c5e3e5610e2a1/server/routes/telemetry.ts#L301-L302) · [liveSoc.ts L30-44](https://github.com/punkueberfall/ortinga-drive/blob/34a2fdf6557868eb768fe81a051c5e3e5610e2a1/server/services/liveSoc.ts#L30-L44)

### P2 · [#143](https://github.com/punkueberfall/ortinga-drive/issues/143) · Distinguish active and elapsed time across multi-day views

**Static data-flow comparison.** The expanded summary uses scheduled elapsed minutes. The collapsed result and car handoff use active travel minutes without the overnight interval. A six-hour drive with a twelve-hour stay therefore has two unlabeled totals depending on the view.

**Acceptance.** Use elapsed time for itinerary totals or explicitly label active travel time. Check expanded, collapsed and Android presentation for same-day and overnight plans, including legacy payloads.

[TripSummary.tsx L259-277](https://github.com/punkueberfall/ortinga-drive/blob/34a2fdf6557868eb768fe81a051c5e3e5610e2a1/src/components/TripSummary.tsx#L259-L277) · [App.tsx L170-176](https://github.com/punkueberfall/ortinga-drive/blob/34a2fdf6557868eb768fe81a051c5e3e5610e2a1/src/App.tsx#L170-L176) · [activeRoute.ts L182](https://github.com/punkueberfall/ortinga-drive/blob/34a2fdf6557868eb768fe81a051c5e3e5610e2a1/shared/activeRoute.ts#L182)

### P2 · [#144](https://github.com/punkueberfall/ortinga-drive/issues/144) · Compute speed options for the route that wins ranking

**Offline provider fixture.** Given a 180 km first route at 95 km/h and a faster 190 km alternate at 130, the promoted winner had no speed options. The same 190 km route planned alone had three. Comparison work is skipped before final ranking.

**Acceptance.** Compute the comparison once for the winning eligible route after ranking. Cover promotion by time, cost and feasibility, retaining the existing CPU guard for losing routes.

[evaluate.ts L391-405](https://github.com/punkueberfall/ortinga-drive/blob/34a2fdf6557868eb768fe81a051c5e3e5610e2a1/server/planning/evaluate.ts#L391-L405) · [plan.ts L62-83](https://github.com/punkueberfall/ortinga-drive/blob/34a2fdf6557868eb768fe81a051c5e3e5610e2a1/server/planning/plan.ts#L62-L83)

## Recommended order

1. Address #133–137 first. Verify positive departure cues, changed forecasts, late responses, detours and GPS expiry against deliberately adverse inputs.
2. Run #138–140 together against the same three-device fixtures. Independently test startup edits, deletion replay and stale full snapshots on both storage paths.
3. Close #141–144 with save/reopen, telemetry failure, multi-day presentation and promotion tests. Repeat the scorecard against the merged revision. Keep field measurements separate from automated test counts.
