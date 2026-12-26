import type { RoutePlanRequest } from '../shared/types.js';

const MAX_WAYPOINTS = 10;
const MAX_CHARGER_ID_LIST = 50;
const VALID_CARGO_MODES = new Set(['none', 'bike_rack', 'roof_box', 'trailer_small', 'caravan']);
const VALID_TIRE_SEASONS = new Set(['summer', 'all_season', 'winter']);
const VALID_TIRE_CLASSES = new Set(['A', 'B', 'C', 'D', 'E']);
const VALID_WHEEL_DELTAS = new Set([0, 1, 2]);

const isFiniteNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const inRange = (v: unknown, min: number, max: number): v is number =>
  isFiniteNumber(v) && v >= min && v <= max;
const optInRange = (v: unknown, min: number, max: number): boolean =>
  v === undefined || inRange(v, min, max);

function isLatLng(v: unknown): boolean {
  if (!v || typeof v !== 'object') return false;
  const p = v as { lat?: unknown; lng?: unknown };
  return (
    isFiniteNumber(p.lat) &&
    isFiniteNumber(p.lng) &&
    Math.abs(p.lat) <= 90 &&
    Math.abs(p.lng) <= 180
  );
}

function isStringList(v: unknown): boolean {
  return (
    v === undefined ||
    (Array.isArray(v) && v.length <= MAX_CHARGER_ID_LIST && v.every((x) => typeof x === 'string'))
  );
}

/**
 * Validates the fields of a route plan request that the physics/optimizer rely on.
 * Bad values here (NaN, out-of-range SoC, huge waypoint lists) would otherwise produce
 * silently wrong plans or very expensive computations. Returns an error message or null.
 */
export function validateRoutePlanRequest(body: unknown): string | null {
  if (!body || typeof body !== 'object') return 'Ungültige Anfrage.';
  const req = body as Partial<RoutePlanRequest>;

  if (!req.origin || !req.destination || !req.vehicle || !req.options) {
    return 'Ungültige Anfrage: Start, Ziel, Fahrzeug und Optionen erforderlich.';
  }
  if (!isLatLng(req.origin) || !isLatLng(req.destination)) {
    return 'Ungültige Koordinaten für Start oder Ziel.';
  }
  if (req.waypoints !== undefined) {
    if (!Array.isArray(req.waypoints) || req.waypoints.length > MAX_WAYPOINTS) {
      return `Maximal ${MAX_WAYPOINTS} Zwischenstopps erlaubt.`;
    }
    if (!req.waypoints.every(isLatLng)) return 'Ungültige Koordinaten bei einem Zwischenstopp.';
    if (!req.waypoints.every((wp) => optInRange(wp.departureSocPct, 10, 100))) {
      return 'Ungültiger Abfahrts-SoC bei einem Zwischenstopp (10–100 %).';
    }
  }

  const usable = req.vehicle.batteryUsableKwh;
  if (!isFiniteNumber(usable) || usable <= 0 || usable > 250) {
    return 'Ungültige nutzbare Akkukapazität des Fahrzeugs.';
  }

  const o = req.options;
  for (const [name, value] of [
    ['Start-SoC', o.startSocPct],
    ['Mindest-SoC am Lader', o.minChargerArrivalSocPct],
    ['Mindest-SoC am Ziel', o.minDestinationSocPct],
    ['Max. Ladeziel', o.maxChargeTargetSocPct],
  ] as const) {
    if (!isFiniteNumber(value) || value < 0 || value > 100) {
      return `Ungültiger Wert für ${name} (0–100 %).`;
    }
  }

  const v = req.vehicle;
  if (
    !optInRange(v.curbWeightKg, 500, 6000) ||
    !optInRange(v.cd, 0.12, 1.2) ||
    !optInRange(v.frontalAreaM2, 1.0, 8.0) ||
    !optInRange(v.rollingResistance, 0.003, 0.05) ||
    !optInRange(v.drivetrainEfficiency, 0.5, 1.0) ||
    !optInRange(v.regenEfficiency, 0, 1.0)
  ) {
    return 'Ungültige physikalische Fahrzeugparameter.';
  }
  if (
    v.chargingCurve !== undefined &&
    (!Array.isArray(v.chargingCurve) ||
      v.chargingCurve.length < 2 ||
      v.chargingCurve.length > 50 ||
      !v.chargingCurve.every(
        (pt) =>
          pt && typeof pt === 'object' && inRange(pt.soc, 0, 100) && inRange(pt.powerKw, 0.5, 1000),
      ))
  ) {
    return 'Ungültige Ladekurve des Fahrzeugs.';
  }
  if (!optInRange(o.maxHighwaySpeedKmh, 50, 220)) {
    return 'Ungültiges Autobahntempo (50–220 km/h).';
  }
  if (!optInRange(o.speedAdjustmentPct, 50, 150)) {
    return 'Ungültige Geschwindigkeitsanpassung (50–150 %).';
  }
  if (!optInRange(o.extraWeightKg, 0, 3500)) {
    return 'Ungültige Zuladung (0–3500 kg).';
  }
  if (!optInRange(o.minChargerPowerKw, 11, 500)) {
    return 'Ungültige Mindest-Ladeleistung (11–500 kW).';
  }
  if (!optInRange(o.homeElectricityPriceEurPerKwh, 0, 2.0)) {
    return 'Ungültiger Heimstrom-Preis (0–2 €/kWh).';
  }
  if (o.cargoMode !== undefined && !VALID_CARGO_MODES.has(o.cargoMode)) {
    return 'Ungültiger Beladungsmodus.';
  }
  if (o.tireProfile !== undefined) {
    const tp = o.tireProfile;
    if (
      !tp ||
      typeof tp !== 'object' ||
      !VALID_TIRE_SEASONS.has(tp.season) ||
      !VALID_TIRE_CLASSES.has(tp.efficiencyClass) ||
      !VALID_WHEEL_DELTAS.has(tp.wheelSizeDelta) ||
      (tp.presetId !== undefined && (typeof tp.presetId !== 'string' || tp.presetId.length > 60))
    ) {
      return 'Ungültiges Reifenprofil.';
    }
  }
  if (
    o.chargingCards !== undefined &&
    (!Array.isArray(o.chargingCards) || o.chargingCards.length > 30)
  ) {
    return 'Ungültige Ladekarten-Liste (max. 30).';
  }

  if (
    !isStringList(req.lockedChargerIds) ||
    !isStringList(req.excludedChargerIds) ||
    !isStringList(req.favoriteChargerIds)
  ) {
    return 'Ungültige Liste fixierter, favorisierter oder ausgeschlossener Lader.';
  }
  if (req.lockedChargerTargets !== undefined) {
    const targets = req.lockedChargerTargets;
    const isPlainObj =
      Boolean(targets) &&
      typeof targets === 'object' &&
      !Array.isArray(targets) &&
      (Object.getPrototypeOf(targets) === Object.prototype ||
        Object.getPrototypeOf(targets) === null);
    if (!isPlainObj) {
      return 'Ungültige Ladeziele für fixierte Ladestopps (20–100 %).';
    }
    const entries = Object.entries(targets);
    if (
      entries.length > 20 ||
      !entries.every(
        ([id, pct]) => typeof id === 'string' && id.length > 0 && inRange(pct, 20, 100),
      )
    ) {
      return 'Ungültige Ladeziele für fixierte Ladestopps (20–100 %).';
    }
  }
  return null;
}
