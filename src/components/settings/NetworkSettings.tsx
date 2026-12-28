import type { SettingsModalProps } from './types';
import type { useNetworkSettings } from './useNetworkSettings';
import { Plus, Trash2, Zap } from 'lucide-react';
import { useI18n } from '../../lib/i18n';
import { serverText } from '../../lib/serverTexts';
import { CHARGING_NETWORKS } from '../../../shared/networks';
import { PRICES_AS_OF } from '../../../shared/pricing';
import { Switch } from '../Controls';
import { AvoidedChargersSection } from './AvoidedChargersSection';

export function NetworkSettings({
  model,
  options,
  onUpdateOptions,
  stationNotes,
  onAllowCharger,
}: { model: ReturnType<typeof useNetworkSettings> } & Pick<
  SettingsModalProps,
  'options' | 'onUpdateOptions' | 'stationNotes' | 'onAllowCharger'
>) {
  const { setNetworkPref, updateCard, addCustomCard, deleteCard } = model;
  const { t } = useI18n();
  return (
    <div className="space-y-5 text-xs">
      {/* Heimstrom-Preis für Gesamtkosten-Schätzung */}
      <div className="rounded-2xl border border-white/10 bg-card p-3.5 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="text-sm font-bold text-white">
              {t('Heimstrom-Preis (€/kWh)', 'Home electricity rate (€/kWh)')}
            </div>
            <p className="text-slate-400">
              {t(
                'Für die Gesamtkosten-Schätzung aus Start-Akku, DC-Laden & Streckenmaut.',
                'Used for total trip cost including start battery, DC charging & section tolls.',
              )}
            </p>
          </div>
          <label className="flex h-9 items-center gap-1 rounded-xl border border-white/10 bg-field px-2.5 text-xs text-slate-300">
            <input
              type="number"
              step="0.01"
              min="0"
              max="2"
              aria-label={t('Heimstrom-Preis (€/kWh)', 'Home electricity rate (€/kWh)')}
              value={options.homeElectricityPriceEurPerKwh ?? 0.22}
              onChange={(e) => {
                const val = Number(e.target.value);
                if (!Number.isFinite(val)) return;
                onUpdateOptions({
                  ...options,
                  homeElectricityPriceEurPerKwh: Math.max(0, Math.min(2, val)),
                });
              }}
              className="w-14 bg-transparent text-right font-bold text-brand outline-none num"
            />
            <span>€/kWh</span>
          </label>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {[
            { value: 0.08, labelDe: 'PV 0,08 €', labelEn: 'PV €0.08' },
            { value: 0.22, labelDe: '0,22 €', labelEn: '€0.22' },
            { value: 0.35, labelDe: '0,35 €', labelEn: '€0.35' },
          ].map((preset) => {
            const active =
              Math.abs((options.homeElectricityPriceEurPerKwh ?? 0.22) - preset.value) < 0.005;
            return (
              <button
                key={preset.value}
                type="button"
                aria-pressed={active}
                onClick={() =>
                  onUpdateOptions({
                    ...options,
                    homeElectricityPriceEurPerKwh: preset.value,
                  })
                }
                className={`rounded-full px-3 py-1 text-[11px] font-semibold transition cursor-pointer num ${
                  active
                    ? 'bg-brand-fill text-on-brand-fill'
                    : 'bg-field text-slate-300 hover:text-white'
                }`}
              >
                {t(preset.labelDe, preset.labelEn)}
              </button>
            );
          })}
        </div>
      </div>

      {/* Ladekarten-Wallet */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between">
          <div>
            <div className="text-sm font-bold text-white">
              {t('Dein Ladekarten-Wallet', 'Your Charging Card Wallet')}
            </div>
            <p className="text-slate-400">
              {t(
                'Aktivierte Karten werden an jedem Stopp automatisch verglichen (kWh- & AT-Minutentarife anhand der echten Fahrzeug-Ladezeit!).',
                'Enabled cards are automatically compared at every stop (kWh & per-minute tariffs using actual vehicle charge duration).',
              )}
            </p>
            <p className="text-slate-500">
              {t(
                `Zuletzt geprüft: IONITY ${PRICES_AS_OF}. Andere Tarife bitte selbst abgleichen.`,
                `Last checked: IONITY ${PRICES_AS_OF}. Please verify the other tariffs yourself.`,
              )}
            </p>
          </div>
          <button
            type="button"
            onClick={addCustomCard}
            className="flex h-8 shrink-0 items-center gap-1 rounded-full bg-card px-3 font-semibold text-brand hover:bg-card-hover cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" /> {t('Karte', 'Card')}
          </button>
        </div>

        <div className="space-y-2">
          {(options.chargingCards ?? []).map((card) => (
            <div
              key={card.id}
              className={`rounded-2xl border p-3 space-y-2 transition ${
                card.enabled ? 'border-white/10 bg-card' : 'border-white/5 bg-field opacity-60'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 flex-1 min-w-0">
                  <span
                    className="h-3 w-3 shrink-0 rounded-full"
                    style={{ backgroundColor: card.color }}
                  />
                  <input
                    type="text"
                    value={card.name}
                    onChange={(e) => updateCard(card.id, { name: e.target.value })}
                    className="w-full bg-transparent text-sm font-bold text-white outline-none"
                  />
                </div>
                <div className="flex items-center gap-2">
                  <Switch
                    checked={card.enabled}
                    ariaLabel={card.name}
                    onChange={(enabled) => updateCard(card.id, { enabled })}
                  />
                  {card.id.startsWith('custom-') && (
                    <button
                      type="button"
                      aria-label={t(`${card.name} löschen`, `Delete ${card.name}`)}
                      onClick={() => deleteCard(card.id)}
                      className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-400 hover:bg-rose-500/15 hover:text-rose-400 cursor-pointer"
                    >
                      <Trash2 aria-hidden="true" className="h-4 w-4" />
                    </button>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={card.billingMode}
                  onChange={(e) =>
                    updateCard(card.id, {
                      billingMode: e.target.value as 'kwh' | 'minute',
                    })
                  }
                  className="h-8 rounded-lg border border-white/10 bg-field px-2 text-[11px] font-semibold text-slate-200"
                >
                  <option value="kwh">€/kWh</option>
                  <option value="minute">{t('€/Min (AT Zeittarif)', '€/min (time tariff)')}</option>
                </select>

                <label className="flex h-8 items-center gap-1 rounded-lg border border-white/10 bg-field px-2 text-[11px] text-slate-300">
                  <span className="text-slate-500">{t('Eigennetz:', 'Own network:')}</span>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    max="2"
                    value={card.ownRateEur}
                    onChange={(e) =>
                      updateCard(card.id, { ownRateEur: Number(e.target.value) || 0 })
                    }
                    className="w-12 bg-transparent text-right font-bold text-brand outline-none num"
                  />
                  <span>€</span>
                </label>

                <label className="flex h-8 items-center gap-1 rounded-lg border border-white/10 bg-field px-2 text-[11px] text-slate-300">
                  <span className="text-slate-500">Roaming:</span>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    max="2"
                    placeholder="—"
                    value={card.roamingRateEur ?? ''}
                    onChange={(e) =>
                      updateCard(card.id, {
                        roamingRateEur: e.target.value === '' ? undefined : Number(e.target.value),
                      })
                    }
                    className="w-12 bg-transparent text-right font-bold text-slate-200 outline-none num"
                  />
                  <span>€</span>
                </label>
              </div>

              {card.notes && (
                <div className="text-[11px] text-slate-400">{serverText(card.notes)}</div>
              )}
            </div>
          ))}
        </div>
      </div>

      {/* Network Preferences */}
      <div className="space-y-2 border-t border-white/8 pt-4">
        <div className="flex items-center gap-1.5 text-sm font-bold text-white">
          <Zap className="h-4 w-4 text-amber-400" />
          {t('Ladenetzwerk-Priorisierung (AT & DACH)', 'Charging Network Priority')}
        </div>
        <div className="space-y-1.5">
          {CHARGING_NETWORKS.map((net) => {
            const pref = options.networkPreferences[net.id] ?? 'neutral';
            return (
              <div
                key={net.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-card px-3 py-2"
              >
                <div className="flex items-center gap-2">
                  <span
                    className="h-2.5 w-2.5 rounded-full"
                    style={{ backgroundColor: net.color }}
                  />
                  <span className="font-medium text-slate-100">{net.name}</span>
                  <span className="rounded bg-field px-1.5 py-0.5 text-[10px] text-slate-400">
                    {net.region}
                  </span>
                </div>
                <div className="flex rounded-full bg-field p-0.5">
                  {(
                    [
                      ['prefer', t('Bevorzugen', 'Prefer'), 'bg-brand-fill text-on-brand-fill'],
                      ['neutral', 'Neutral', 'bg-raised text-white'],
                      ['avoid', t('Meiden', 'Avoid'), 'bg-rose-500 text-white'],
                    ] as const
                  ).map(([val, lbl, activeCls]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setNetworkPref(net.id, val)}
                      className={`rounded-full px-2.5 py-1 text-[11px] font-semibold transition cursor-pointer ${
                        pref === val ? activeCls : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <AvoidedChargersSection stationNotes={stationNotes} onAllow={onAllowCharger} />
    </div>
  );
}
