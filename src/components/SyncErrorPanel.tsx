import { X } from 'lucide-react';
import { isSessionExpiredMessage, LOGIN_PATH } from '../lib/apiClient';
import { useI18n } from '../lib/i18n';

/** Why the sync failed and what to do about it. `error` is null while a retry is running. */
export function SyncErrorPanel({
  error,
  onRetry,
  onClose,
}: {
  error: string | null;
  onRetry: () => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  return (
    <div
      role="status"
      className="fixed right-3 top-[calc(env(safe-area-inset-top)+4rem)] sm:right-4 z-30 w-80 max-w-[calc(100%-1.5rem)] rounded-2xl border border-white/10 bg-surface p-3 text-sm text-slate-100 shadow-2xl"
    >
      <div className="flex items-start justify-between gap-2">
        <p className="py-2 pl-1">
          {error ?? t('Synchronisierung läuft …', 'Syncing …')}
          {error && (
            <span className="mt-1 block text-xs text-slate-300">
              {t(
                'Deine Änderungen bleiben auf diesem Gerät gespeichert.',
                'Your changes stay saved on this device.',
              )}
            </span>
          )}
        </p>
        <button
          type="button"
          onClick={onClose}
          aria-label={t('Schließen', 'Close')}
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-slate-300 hover:bg-card-hover cursor-pointer"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
      {error && (
        <div className="mt-2 flex flex-wrap gap-2">
          {isSessionExpiredMessage(error) && (
            <a
              href={LOGIN_PATH}
              className="flex min-h-11 items-center rounded-xl bg-brand-fill px-4 font-bold text-on-brand-fill hover:bg-brand-fill-hover"
            >
              {t('Neu anmelden', 'Sign in again')}
            </a>
          )}
          <button
            type="button"
            onClick={onRetry}
            className="min-h-11 rounded-xl border border-white/10 bg-card px-4 font-bold hover:bg-card-hover cursor-pointer"
          >
            {t('Erneut versuchen', 'Try again')}
          </button>
        </div>
      )}
    </div>
  );
}
