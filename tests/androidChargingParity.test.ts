import { describe, expect, it } from 'vitest';
import { simulateChargingSession } from '../shared/physics';
import { VEHICLE_CATALOG } from '../shared/vehicleCatalog';
import vectors from './fixtures/charging-parity.json';

describe('Android charging model parity', () => {
  it.each(vectors.cases)('matches reference for $vehicle.id', (entry) => {
    const vehicle = VEHICLE_CATALOG.find((v) => v.id === entry.vehicle.id)!;
    expect(vehicle).toMatchObject(entry.vehicle);
    for (const session of entry.sessions) {
      const web = simulateChargingSession(
        vehicle,
        vectors.startSocPct,
        vectors.endSocPct,
        vectors.stationKw,
        session.batteryTempC,
        false,
      );
      expect(web.energyAddedKwh).toBeCloseTo(session.energyKwh, 6);
      // The car is already connected. It omits the web planner's 1.5-minute DC handshake.
      expect(web.chargeTimeMin - 1.5).toBeCloseTo(session.remainingMinutes, 6);
    }
  });
});
