import type { ChargerAvailability } from '../../shared/types';
import { localized } from './i18n';

const MAX_AGE_MIN = 60;

export interface AvailabilityInfo {
  /** No stall is free, and that is certain. */
  full: boolean;
  text: string;
  /** Age and, for open data, the source that has to be credited. */
  detail: string;
}

/** What may be shown as live stall status; null when it is old or says nothing. */
export function availabilityInfo(
  availability: ChargerAvailability | null | undefined,
  nowMs = Date.now(),
): AvailabilityInfo | null {
  if (!availability || availability.total <= 0) return null;
  const { available, total, unknown, updatedAt, source } = availability;
  // Stalls without a reading are neither free nor busy.
  if (available === 0 && unknown > 0) return null;
  const ageMin = updatedAt ? Math.floor((nowMs - Date.parse(updatedAt)) / 60_000) : NaN;
  if (!(ageMin <= MAX_AGE_MIN)) return null;
  const count = `${available}/${total}`;
  const age =
    ageMin < 1
      ? localized('gerade eben', 'just now')
      : localized(`vor ${ageMin} Min`, `${ageMin} min ago`);
  return {
    full: available === 0,
    text:
      unknown > 0
        ? localized(`mind. ${count} frei`, `at least ${count} free`)
        : localized(`${count} frei`, `${count} free`),
    detail: source ? `${age} · ${source}` : age,
  };
}
