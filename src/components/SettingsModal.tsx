import { ApiSettings } from './settings/ApiSettings';
import { useApiSettings } from './settings/useApiSettings';
import { NetworkSettings } from './settings/NetworkSettings';
import { useNetworkSettings } from './settings/useNetworkSettings';
import { TelemetrySettings } from './settings/TelemetrySettings';
import { useTelemetrySettings } from './settings/useTelemetrySettings';

import { CreditCard, KeyRound, Radio, Settings, X } from 'lucide-react';
import { useState } from 'react';
import { useI18n } from '../lib/i18n';
import { useDialog } from '../lib/useDialog';
import type { SettingsModalProps } from './settings/types';

export function SettingsModal(props: SettingsModalProps) {
  const { initialTab = 'tomtom', onClose } = props;
  const { t } = useI18n();
  const dialogRef = useDialog(onClose);
  const [tab, setTab] = useState<'tomtom' | 'networks' | 'livesoc'>(initialTab);

  const tomtom = useApiSettings(props);
  const networks = useNetworkSettings(props);
  const livesoc = useTelemetrySettings(props);
  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 p-0 sm:p-3 backdrop-blur-sm">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={t('Einstellungen', 'Settings')}
        tabIndex={-1}
        className="max-h-[calc(92dvh-env(safe-area-inset-top))] w-full max-w-2xl overflow-y-auto rounded-t-[28px] sm:rounded-[28px] border border-white/10 bg-surface shadow-2xl"
      >
        {/* Header */}
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-white/8 bg-surface/95 px-5 py-4 backdrop-blur-md">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-sky-500/15 text-sky-400">
              <Settings className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-white">
                {t('Einstellungen & Live-APIs', 'Settings & Live APIs')}
              </h2>
              <p className="text-xs text-slate-400">Web-Build {import.meta.env.VITE_APP_BUILD}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-9 w-9 items-center justify-center rounded-full bg-card text-slate-300 hover:bg-card-hover hover:text-white cursor-pointer"
            aria-label={t('Schließen', 'Close')}
          >
            <X aria-hidden="true" className="h-5 w-5" />
          </button>
        </div>

        {/* Tabs */}
        <div className="flex border-b border-white/8 px-5 pt-2 gap-1">
          {[
            {
              id: 'tomtom',
              label: t('Live-APIs (TomTom & E-Control)', 'Live APIs (TomTom & E-Control)'),
              icon: KeyRound,
            },
            {
              id: 'networks',
              label: t('Ladekarten & Netze', 'Charging Cards & Networks'),
              icon: CreditCard,
            },
            { id: 'livesoc', label: 'Live-SoC', icon: Radio },
          ].map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id as typeof tab)}
                className={`flex items-center gap-1.5 border-b-2 px-3 py-2.5 text-xs font-semibold transition cursor-pointer ${
                  tab === item.id
                    ? 'border-brand text-brand'
                    : 'border-transparent text-slate-400 hover:text-slate-200'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {item.label}
              </button>
            );
          })}
        </div>

        <div className="p-5 space-y-5">
          {tab === 'tomtom' && (
            <ApiSettings
              model={tomtom}
              tomtomKey={props.tomtomKey}
              onSaveTomTomKey={props.onSaveTomTomKey}
              econtrolKey={props.econtrolKey}
              onSaveEControlKey={props.onSaveEControlKey}
              onSaveOcmKey={props.onSaveOcmKey}
              serverTomTomActive={props.serverTomTomActive}
              serverEControlActive={props.serverEControlActive}
              serverOcmActive={props.serverOcmActive}
            />
          )}
          {tab === 'networks' && (
            <NetworkSettings
              model={networks}
              options={props.options}
              onUpdateOptions={props.onUpdateOptions}
              stationNotes={props.stationNotes}
              onAllowCharger={props.onAllowCharger}
            />
          )}
          {tab === 'livesoc' && (
            <TelemetrySettings model={livesoc} onSaveLiveSocConfig={props.onSaveLiveSocConfig} />
          )}
        </div>
      </div>
    </div>
  );
}
