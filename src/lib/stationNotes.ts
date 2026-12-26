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

/** Whether the planner skips this charger. */
export function isAvoidedStation(note: StationNote): boolean {
  return note.rating === 'avoid' || note.healthStatus === 'broken';
}

/** Text that "Never again" stores when the driver wrote none, in both languages. */
export const AVOIDED_NOTE = { de: 'Dauerhaft gemieden', en: 'Permanently avoided' };

/** The driver's own text, without the default of "Never again". */
export function ownNoteText(note: StationNote): string {
  return Object.values(AVOIDED_NOTE).includes(note.note) ? '' : note.note;
}

/**
 * Takes back "Never again" and "Broken". The driver's own text and a favorite stay; returns null
 * when nothing is left to keep.
 */
export function allowStation(note: StationNote): StationNote | null {
  const text = ownNoteText(note);
  const rating = note.rating === 'avoid' ? 'note' : note.rating;
  const healthStatus = note.healthStatus === 'broken' ? undefined : note.healthStatus;
  if (rating === 'note' && !healthStatus && !text) return null;
  return { ...note, rating, healthStatus, note: text, updatedAt: new Date().toISOString() };
}
