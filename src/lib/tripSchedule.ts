/** Include the date when a planned time falls on a different local calendar day. */
export function formatTripTime(
  at: Date,
  departure: Date,
  locale: string,
  timeZone?: string,
): string {
  if (!Number.isFinite(at.getTime())) return '';
  const date = new Intl.DateTimeFormat(locale, {
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    timeZone,
  });
  const anotherDay =
    !Number.isFinite(departure.getTime()) || date.format(at) !== date.format(departure);
  return new Intl.DateTimeFormat(locale, {
    ...(anotherDay ? { month: 'short', day: 'numeric' } : {}),
    hour: '2-digit',
    minute: '2-digit',
    timeZone,
  }).format(at);
}
