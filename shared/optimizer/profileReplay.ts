import type { PlannedChargingStop, RouteProfilePoint, WaypointChargeReset } from '../types.js';
import { interpolateSampleAtKm, overnightDepartureSoc } from './routeEnergy.js';
import type { EvaluatedSample } from './types.js';

/**
 * Builds the SoC sawtooth profile along the evaluated samples, including both en-route
 * fast-charging stops and optional multi-day overnight AC recharges at waypoints.
 * `detourReturnKwh` is the extra energy for leaving a stop back to the route
 * (0 when the geometry already runs through the charger).
 */
export function buildSocProfile(
  evaluated: EvaluatedSample[],
  plannedStops: PlannedChargingStop[],
  stopKms: number[],
  startSocPct: number,
  usableKwh: number,
  detourReturnKwh: (stop: PlannedChargingStop) => number,
  waypointResets: WaypointChargeReset[] = [],
): RouteProfilePoint[] {
  const profile: RouteProfilePoint[] = [];
  let runningSoc = startSocPct;
  let stopIdx = 0;
  let resetIdx = 0;
  let prevResetKm = 0;
  let previous = evaluated[0];

  function advanceTo(point: EvaluatedSample) {
    const upcomingStop = plannedStops[stopIdx];
    const preheatKwh = upcomingStop?.preconditioningEnergyKwh ?? 0;
    let preheatSegKwh = 0;
    if (preheatKwh > 0) {
      const preheatEndKm = stopKms[stopIdx];
      const pendingReset = waypointResets[resetIdx];
      const preheatSpanKm = Math.max(10, Math.min(40, preheatEndKm - prevResetKm));
      let preheatStartKm = Math.max(prevResetKm, preheatEndKm - preheatSpanKm);
      if (pendingReset && pendingReset.km <= preheatEndKm) {
        preheatStartKm = Math.max(preheatStartKm, pendingReset.km);
      }
      const overlapStart = Math.max(previous.distanceKm, preheatStartKm);
      const overlapEnd = Math.min(point.distanceKm, preheatEndKm);
      if (overlapEnd > overlapStart) {
        preheatSegKwh =
          preheatKwh * ((overlapEnd - overlapStart) / Math.max(1, preheatEndKm - preheatStartKm));
      }
    }
    const energyKwh = point.cumEnergyKwh - previous.cumEnergyKwh + preheatSegKwh;
    runningSoc = Math.min(100, runningSoc - (energyKwh / usableKwh) * 100);
    previous = point;
  }

  function addMarkers(
    sample: EvaluatedSample,
    lat: number,
    lng: number,
    label: string,
    socValues: number[],
  ) {
    for (const socPct of socValues) {
      profile.push({
        lat,
        lng,
        distanceKm: Number(sample.distanceKm.toFixed(1)),
        elevationM: Math.round(sample.elevationM),
        socPct: Number(socPct.toFixed(1)),
        speedKmh: Math.round(sample.speedKmh),
        tempC: Number(sample.tempC.toFixed(1)),
        headwindKmh: Number(sample.headwindKmh.toFixed(1)),
        consumptionKwhPer100: Number(sample.consumptionKwhPer100.toFixed(1)),
        isChargingStop: true,
        stopName: label,
      });
    }
  }

  for (const pt of evaluated) {
    // Split the sample interval at visits so regeneration and preconditioning stay on the correct leg.
    while (true) {
      const stopKm = stopKms[stopIdx] ?? Infinity;
      const reset = waypointResets[resetIdx];
      const resetKm = reset?.km ?? Infinity;
      if (Math.min(stopKm, resetKm) > pt.distanceKm) break;

      if (stopKm < resetKm) {
        const stop = plannedStops[stopIdx];
        const sample = interpolateSampleAtKm(evaluated, stopKm);
        addMarkers(sample, stop.station.lat, stop.station.lng, stop.station.name, [
          stop.arrivalSocPct,
          stop.departureSocPct,
        ]);
        runningSoc = Math.min(
          100,
          stop.departureSocPct - (detourReturnKwh(stop) / usableKwh) * 100,
        );
        previous = sample;
        stopIdx++;
      } else {
        const sample = interpolateSampleAtKm(evaluated, resetKm);
        advanceTo(sample);
        const departureSocPct = overnightDepartureSoc(runningSoc, reset);
        addMarkers(sample, sample.lat, sample.lng, `🌙 ${reset.label}`, [
          runningSoc,
          departureSocPct,
        ]);
        runningSoc = departureSocPct;
        prevResetKm = resetKm;
        resetIdx++;
      }
    }

    advanceTo(pt);
    profile.push({
      lat: pt.lat,
      lng: pt.lng,
      distanceKm: Number(pt.distanceKm.toFixed(2)),
      elevationM: Math.round(pt.elevationM),
      socPct: Number(runningSoc.toFixed(1)),
      speedKmh: Math.round(pt.speedKmh),
      tempC: Number(pt.tempC.toFixed(1)),
      headwindKmh: Number(pt.headwindKmh.toFixed(1)),
      consumptionKwhPer100: Number(pt.consumptionKwhPer100.toFixed(1)),
    });
  }
  return profile;
}
