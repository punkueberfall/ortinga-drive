import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApiApp } from '../server/app';
import { resetProviderBreakers } from '../server/lib/http';
import { enrichStopsWithOcpdbAvailability, fetchOcpdbAvailability } from '../server/services/ocpdb';
import type { PlannedChargingStop } from '../shared/types';

const NOW = Date.parse('2026-12-25T12:00:00Z');
const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();
const evse = (id: string, status: string, minutes = 5, standard = 'IEC_62196_T2_COMBO') => ({
  evse_id: id,
  status,
  last_updated: ago(minutes),
  connectors: [{ standard }],
});
const location = (source: string, operator: string, evses: ReturnType<typeof evse>[]) => ({
  source,
  operator: { name: operator },
  evses,
});

let items: unknown[] = [];
const fetchMock = vi.fn(async (_url: string) => Response.json({ items }));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW });
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockClear();
  items = [
    location('datex2_a', 'IONITY', [
      evse('DE*IOY*E1', 'AVAILABLE', 5),
      evse('DE*IOY*E2', 'CHARGING', 40),
      evse('DE*IOY*E3', 'OUTOFORDER', 10),
      evse('DE*IOY*E4', 'AVAILABLE', 600),
      evse('DE*IOY*AC', 'AVAILABLE', 5, 'IEC_62196_T2'),
    ]),
    // The same EVSE from a second source, older and written differently.
    location('datex2_b', 'Ionity GmbH', [evse('DEIOYE2', 'AVAILABLE', 50)]),
    location('bnetza_api', 'IONITY', [evse('BNETZA*1*1', 'STATIC')]),
    location('datex2_c', 'Tesla, Inc.', [evse('DE*TSL*E1', 'AVAILABLE')]),
  ];
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  resetProviderBreakers();
});

const stop = (lat: number, lng: number, operator = 'IONITY') =>
  ({
    station: { lat, lng, operator, name: operator, networkId: operator.toLowerCase() },
  }) as PlannedChargingStop;

describe('OCPDB live status for Germany', () => {
  it('counts fresh CCS stalls of the stop operator once', async () => {
    expect(await fetchOcpdbAvailability(48.7, 9.03, 'IONITY', 'ionity')).toEqual({
      total: 4,
      available: 1,
      occupied: 1,
      outOfService: 1,
      unknown: 1,
      updatedAt: ago(40),
      source: 'MobiData BW',
    });
    const url = fetchMock.mock.calls[0][0];
    expect(url).toContain('lat=48.70000&lon=9.03000&radius=150');
  });

  it('leaves availability empty for old readings, "full" guesses and unknown operators', async () => {
    expect(await fetchOcpdbAvailability(48.7, 9.03, 'EnBW', 'smatrics')).toBeUndefined();
    // Two operators on site and none named: the stalls cannot be told apart.
    expect(await fetchOcpdbAvailability(48.7, 9.03)).toBeUndefined();

    items = [location('a', 'IONITY', [evse('E1', 'AVAILABLE', 61)])];
    expect(await fetchOcpdbAvailability(48.7, 9.03)).toBeUndefined();
    items = [location('a', 'IONITY', [evse('E1', 'CHARGING'), evse('E2', 'AVAILABLE', 61)])];
    expect(await fetchOcpdbAvailability(48.7, 9.03)).toBeUndefined();
  });

  it('asks only for German stops without availability and survives failures', async () => {
    const german = stop(48.7, 9.03);
    const austrian = stop(47.0, 15.4);
    const known = stop(48.8, 9.1);
    known.station.availability = {
      total: 2,
      available: 2,
      occupied: 0,
      outOfService: 0,
      unknown: 0,
    };
    await enrichStopsWithOcpdbAvailability([german, austrian, known]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(german.station.availability?.available).toBe(1);
    expect(austrian.station.availability).toBeUndefined();

    fetchMock.mockRejectedValueOnce(new Error('offline'));
    const failing = stop(48.7, 9.03);
    await expect(enrichStopsWithOcpdbAvailability([failing])).resolves.toBeUndefined();
    expect(failing.station.availability).toBeUndefined();
  });

  it('answers POST /api/chargers/availability for coordinates', async () => {
    const app = createApiApp(() => ({}));
    const post = (body: object) =>
      app.request('/api/chargers/availability', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });

    const res = await post({ lat: 48.7, lng: 9.03, operator: 'IONITY' });
    expect(await res.json()).toMatchObject({ ok: true, availability: { total: 4, available: 1 } });
    expect((await post({ lat: 200, lng: 9 })).status).toBe(400);
    expect((await post({ lat: 48.7 })).status).toBe(400);
    expect(await (await post({})).json()).toEqual({ ok: false, availability: null });
  });
});
