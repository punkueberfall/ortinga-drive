import type { StationHealthStatus, StationNote } from '../../shared/types';

/**
 * Sets a charger's health status, or clears it when it is already set. The planner skips broken
 * chargers by their status, so the driver's own rating stays as it is.
 */
export function toggleStationHealth(
  note: StationNote | null,
  station: { id: string; name: string },
  status: StationHealthStatus,
): StationNote {
  // Older versions stored "avoid" without a text along with "broken"; "Never again" always has one.
  const ratedByOldVersion =
    note?.healthStatus === 'broken' && note.rating === 'avoid' && !note.note;
  return {
    stationId: station.id,
    name: station.name,
    rating: note && !ratedByOldVersion ? note.rating : 'note',
    healthStatus: note?.healthStatus === status ? undefined : status,
    note: note?.note ?? '',
    updatedAt: new Date().toISOString(),
  };
}
