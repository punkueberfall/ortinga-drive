import { matchNetworkId } from '../../shared/networks.js';
import type { ChargerAvailability, PlannedChargingStop } from '../../shared/types.js';
import { providerFetch } from '../lib/http.js';
import { errorName, logEvent } from '../lib/log.js';

/** Open charge point data of MobiData BW (licence dl-de/by-2-0, credited in the README). */
const OCPDB_URL = 'https://api.mobidata-bw.de/ocpdb/api/public/v1/locations';
const SEARCH_RADIUS_M = 150;
const TIMEOUT_MS = 2500;
const MAX_READING_AGE_MS = 60 * 60_000;

/** Words that say nothing about who runs a site. */
const GENERIC_WORDS = new Set(
  'gmbh inc und the energie energy stadtwerke charge charging charger mobility ladestation ladestationen lade solutions drive infrastructure deutschland germany power service services strom supercharger'.split(
    ' ',
  ),
);

interface OcpdbEvse {
  uid?: string;
  evse_id?: string;
  status: string;
  last_updated: string;
  connectors?: Array<{ standard?: string }>;
}

interface OcpdbLocation {
  operator?: { name?: string };
  evses?: OcpdbEvse[];
}

const inGermany = (lat: number, lng: number) =>
  lat >= 47.27 && lat <= 55.06 && lng >= 5.87 && lng <= 15.04;

const words = (text: string) =>
  text
    .toLowerCase()
    .split(/[^\p{L}\p{N}.]+/u)
    .filter((w) => w.length >= 3 && !GENERIC_WORDS.has(w));

/** Several operators often share a car park; their stalls must not be added up. */
function locationsOfOperator(
  locations: OcpdbLocation[],
  operator?: string,
  networkId?: string | null,
): OcpdbLocation[] {
  if (operator) {
    const wanted = new Set(words(operator));
    return locations.filter((loc) => {
      const name = loc.operator?.name ?? '';
      return (
        (networkId && matchNetworkId(name) === networkId) || words(name).some((w) => wanted.has(w))
      );
    });
  }
  const names = new Set(locations.map((loc) => loc.operator?.name));
  return names.size === 1 ? locations : [];
}

function summarize(locations: OcpdbLocation[], nowMs: number): ChargerAvailability | undefined {
  // Several sources may list the same EVSE: keep its newest reading.
  const evses = new Map<string, OcpdbEvse>();
  for (const evse of locations.flatMap((loc) => loc.evses ?? [])) {
    const id = (evse.evse_id || evse.uid || '').replace(/\*/g, '').toUpperCase();
    const prev = evses.get(id);
    if (!prev || Date.parse(evse.last_updated) > Date.parse(prev.last_updated)) evses.set(id, evse);
  }

  const count = { available: 0, occupied: 0, outOfService: 0, unknown: 0 };
  let oldestMs = nowMs;
  for (const evse of evses.values()) {
    const readingMs = Date.parse(evse.last_updated);
    const status = nowMs - readingMs <= MAX_READING_AGE_MS ? evse.status : 'UNKNOWN';
    if (status === 'AVAILABLE') count.available++;
    else if (['CHARGING', 'OCCUPIED', 'BLOCKED', 'RESERVED'].includes(status)) count.occupied++;
    else if (status === 'OUTOFORDER' || status === 'INOPERATIVE') count.outOfService++;
    else {
      count.unknown++;
      continue;
    }
    oldestMs = Math.min(oldestMs, readingMs);
  }

  // "Nothing free" is only claimed when every stall has a current reading.
  if (evses.size === 0 || (count.available === 0 && count.unknown > 0)) return undefined;
  return {
    total: evses.size,
    ...count,
    updatedAt: new Date(oldestMs).toISOString(),
    source: 'MobiData BW',
  };
}

/** Live CCS stall status at a German site, or undefined when there is nothing current. */
export async function fetchOcpdbAvailability(
  lat: number,
  lng: number,
  operator?: string,
  networkId: string | null = operator ? matchNetworkId(operator) : null,
): Promise<ChargerAvailability | undefined> {
  if (!inGermany(lat, lng)) return undefined;
  try {
    const res = await providerFetch(
      `${OCPDB_URL}?lat=${lat.toFixed(5)}&lon=${lng.toFixed(5)}&radius=${SEARCH_RADIUS_M}&limit=100`,
      {
        provider: 'ocpdb',
        timeoutMs: TIMEOUT_MS,
        retries: 0,
        headers: { 'User-Agent': 'OrtingaDrive/1.0' },
      },
    );
    if (!res.ok) return undefined;
    const data = (await res.json()) as { items?: OcpdbLocation[] };
    // CCS only, and only sources with live states ("STATIC" is the register without any).
    const live = (data.items ?? [])
      .map((loc) => ({
        ...loc,
        evses: (loc.evses ?? []).filter(
          (e) =>
            !['STATIC', 'PLANNED', 'REMOVED'].includes(e.status) &&
            e.connectors?.some((c) => c.standard === 'IEC_62196_T2_COMBO'),
        ),
      }))
      .filter((loc) => loc.evses.length > 0);
    return summarize(locationsOfOperator(live, operator, networkId), Date.now());
  } catch (err) {
    logEvent('warn', 'ocpdb_failed', { error: errorName(err) });
    return undefined;
  }
}

/** Fills the planned stops that have no availability yet (see the TomTom enrichment). */
export async function enrichStopsWithOcpdbAvailability(
  stops: PlannedChargingStop[],
): Promise<void> {
  await Promise.all(
    stops
      .filter((s) => !s.station.availability)
      .slice(0, 6)
      .map(async ({ station }) => {
        const availability = await fetchOcpdbAvailability(
          station.lat,
          station.lng,
          station.operator,
          station.networkId,
        );
        if (availability) station.availability = availability;
      }),
  );
}
