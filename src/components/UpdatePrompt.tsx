import { useRegisterSW } from 'virtual:pwa-register/react';
import { applyUpdate } from '../lib/applyUpdate';
import { useI18n } from '../lib/i18n';
import { useFields } from '../state/planner';

/**
 * A new app version is only activated when the user agrees, and never offered while
 * driving: an automatic reload mid-drive would interrupt navigation.
 * Has to be rendered inside `.planner`, which defines the theme colours.
 */
export function UpdatePrompt() {
  const { t } = useI18n();
  const { cardView } = useFields('cardView');
  const {
    needRefresh: [needRefresh, setNeedRefresh],
  } = useRegisterSW();
  if (!needRefresh || cardView === 'drive') return null;
  return (
    <div
      role="status"
      className="fixed left-1/2 bottom-24 sm:bottom-auto sm:top-[calc(env(safe-area-inset-top)+0.75rem)] z-[60] flex w-max max-w-[calc(100%-1.5rem)] -translate-x-1/2 items-center gap-2 rounded-2xl border-2 border-brand bg-surface py-2 pl-4 pr-2 text-base font-semibold text-slate-100 shadow-2xl"
    >
      <span>{t('Neue Version verfügbar', 'New version available')}</span>
      <button
        type="button"
        onClick={() => void applyUpdate()}
        className="min-h-11 shrink-0 rounded-xl bg-brand-fill px-4 font-bold text-on-brand-fill hover:bg-brand-fill-hover cursor-pointer"
      >
        {t('Aktualisieren', 'Update')}
      </button>
      <button
        type="button"
        onClick={() => setNeedRefresh(false)}
        className="min-h-11 shrink-0 rounded-xl px-3 text-slate-300 hover:bg-card-hover cursor-pointer"
        aria-label={t('Später aktualisieren', 'Update later')}
      >
        {t('Später', 'Later')}
      </button>
    </div>
  );
}
