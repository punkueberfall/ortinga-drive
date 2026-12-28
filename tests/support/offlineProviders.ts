import type { PlanningProviders } from '../../server/planning/providers';
import type { ChargerStation } from '../../shared/types';

/** Real routing, everything else offline: flat road, mild weather, the given chargers. */
export function offlineProviders(chargers: ChargerStation[] = []): Partial<PlanningProviders> {
  return {
    findCorridorChargers: async () => ({
      provider: 'tomtom',
      warnings: [],
      chargers,
      partial: false,
      uncoveredIntervals: [],
    }),
    supplementCorridorChargers: async (_points, _intervals, opts) => ({
      provider: 'none',
      warnings: [],
      chargers: opts?.existingChargers ?? chargers,
      partial: false,
      uncoveredIntervals: [],
    }),
    enrichRouteWithElevationAndWeather: async (points) => ({
      samples: points.map((p) => ({
        ...p,
        elevationM: 300,
        tempC: 20,
        headwindKmh: 0,
        precipitationMm: 0,
      })),
      weather: {
        source: 'manual',
        avgTempC: 20,
        minTempC: 20,
        maxTempC: 20,
        avgHeadwindKmh: 0,
        maxWindKmh: 0,
        precipitationMm: 0,
      },
      warnings: [],
      degraded: false,
    }),
    enrichStopsWithTomTomAvailability: async () => {},
    enrichStopsWithOcpdbAvailability: async () => {},
    enrichStopsWithNearbyAmenities: async () => {},
  };
}
