import { Ban } from 'lucide-react';
import type { StationNote } from '../../../shared/types';
import { useI18n } from '../../lib/i18n';
import { serverText } from '../../lib/serverTexts';
import { isAvoidedStation, ownNoteText } from '../../lib/stationNotes';

/** Chargers the planner skips because of a synced mark, each with a way back. */
export function AvoidedChargersSection({
  stationNotes,
  onAllow,
}: {
  stationNotes: StationNote[];
  onAllow: (stationId: string) => void;
}) {
  const { t } = useI18n();
  const avoided = stationNotes.filter(isAvoidedStation);

  return (
    <section className="space-y-2 border-t border-white/8 pt-4">
      <h3 className="flex items-center gap-1.5 text-sm font-bold text-white">
        <Ban aria-hidden="true" className="h-4 w-4 text-rose-400" />
        {t('Gemiedene Lader', 'Avoided chargers')}
        {avoided.length > 0 && ` (${avoided.length})`}
      </h3>
      {avoided.length === 0 ? (
        <p className="text-slate-400">
          {t(
            'Keine. Mit „Nie wieder“ oder „Defekt“ markierte Lader erscheinen hier.',
            'None. Chargers marked “Never again” or “Broken” appear here.',
          )}
        </p>
      ) : (
        <ul className="space-y-1.5">
          {avoided.map((note) => (
            <li
              key={note.stationId}
              className="flex items-center justify-between gap-2 rounded-xl bg-card px-3 py-2"
            >
              <div className="min-w-0">
                <div className="truncate font-medium text-slate-100">{serverText(note.name)}</div>
                <div className="text-[11px] text-slate-400">
                  {[
                    note.healthStatus === 'broken' && t('Defekt', 'Broken'),
                    note.rating === 'avoid' && t('Nie wieder', 'Never again'),
                    ownNoteText(note),
                  ]
                    .filter(Boolean)
                    .join(' • ')}
                </div>
              </div>
              <button
                type="button"
                aria-label={t(`${note.name} wieder erlauben`, `Allow ${note.name} again`)}
                onClick={() => onAllow(note.stationId)}
                className="h-9 shrink-0 rounded-lg bg-field px-3 font-semibold text-slate-200 hover:text-white cursor-pointer"
              >
                {t('Wieder erlauben', 'Allow again')}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
