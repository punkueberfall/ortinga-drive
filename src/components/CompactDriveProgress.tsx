import { formatDuration } from '../lib/exportRoute';
import { useI18n } from '../lib/i18n';
import type { TripProgress } from '../lib/useTripProgress';

export function CompactDriveProgress({ progress }: { progress: TripProgress }) {
  const { t } = useI18n();
  const { actualSoc, estimatedSoc, remainingKm, remainingTimeMin, kmToNextStop, arrived } =
    progress;
  return (
    <span className="flex min-w-0 items-center gap-2 text-xs num">
      <span className="inline-flex shrink-0 rounded-full bg-brand-fill px-2 py-0.5 font-extrabold text-on-brand-fill">
        {actualSoc !== undefined
          ? `${Math.round(actualSoc)}%`
          : estimatedSoc !== undefined
            ? `≈${Math.round(estimatedSoc)}%`
            : '—'}
      </span>
      <span className="shrink-0 text-sm font-extrabold text-white">
        {formatDuration(remainingTimeMin)}
      </span>
      <span className="truncate text-slate-300">
        {arrived
          ? t('Ziel in der Nähe', 'Near destination')
          : kmToNextStop !== null
            ? `⚡ ${Math.round(kmToNextStop)} km`
            : `${t('Ziel', 'Dest')} ${Math.round(remainingKm)} km`}
      </span>
    </span>
  );
}
