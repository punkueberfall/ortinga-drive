import type { DraftProps } from './usePlanDraft';
import type { PlanOptionsModalProps } from './types';
import { SwitchRow } from './SwitchRow';

import { ChevronRight, PlugZap, Utensils, X } from 'lucide-react';
import { CHARGING_NETWORKS } from '../../../shared/networks';
import { PillSlider, Switch } from '../Controls';
import { useI18n } from '../../lib/i18n';
import { CHARGE_AT_DESTINATION_SOC_PCT, placeKey } from '../../lib/tripOptions';

export function ChargingPreferences({
  draft,
  setDraft,
  origin,
  destination,
  excludedChargerCount,
  onClearExcludedChargers,
  onEditNetworks,
}: DraftProps &
  Pick<
    PlanOptionsModalProps,
    'origin' | 'destination' | 'excludedChargerCount' | 'onClearExcludedChargers' | 'onEditNetworks'
  >) {
  const { t } = useI18n();
  const tripEnd = draft.roundTrip ? origin : destination;
  const chargeAtDestination = Boolean(tripEnd && draft.chargeAtDestination === placeKey(tripEnd));
  const preferServiceAreas = Object.values(draft.amenities).some(Boolean);
  const preferredCount = CHARGING_NETWORKS.filter(
    (n) => draft.networkPreferences[n.id] === 'prefer',
  ).length;
  const activeCardsCount = (draft.chargingCards ?? []).filter((c) => c.enabled).length;
  return (
    <>
      <div className="space-y-6 px-5 pb-6">
        {/* Charger preferences grouped list */}
        <div className="space-y-2.5">
          <div className="text-sm font-semibold text-white">
            {t('Ladepräferenzen', 'Charger preferences')}
          </div>
          <div className="divide-y divide-white/8 rounded-2xl bg-card px-4">
            <button
              type="button"
              onClick={() => onEditNetworks()}
              className="flex min-h-[54px] w-full items-center justify-between gap-2 text-sm text-slate-100 hover:text-emerald-300 transition cursor-pointer"
            >
              <span>{t('Ladekarten & Ladenetzwerke', 'Charging cards & networks')}</span>
              <span className="flex items-center gap-1.5 text-xs text-slate-400 num">
                {activeCardsCount} {t('Karten', 'cards')} · {preferredCount}{' '}
                {t('Netze', 'networks')} <ChevronRight className="h-4 w-4" />
              </span>
            </button>

            <div className="flex min-h-[58px] items-center justify-between gap-3 py-2">
              <div>
                <div className="text-sm font-medium text-slate-100">
                  {t('Nur meine Ladekarten-Netze', 'My charging cards only')}
                </div>
                <div className="text-xs text-slate-400">
                  {t(
                    'Plant strikt über Partner-Netze deiner aktiven Karten (Fallback nur wenn sonst unerreichbar).',
                    'Strictly plans on partner networks from your active cards (falls back only if unreachable).',
                  )}
                </div>
              </div>
              <Switch
                checked={Boolean(draft.preferWalletNetworksOnly)}
                ariaLabel={t('Nur meine Ladekarten-Netze', 'My charging cards only')}
                onChange={(checked) => setDraft({ ...draft, preferWalletNetworksOnly: checked })}
              />
            </div>

            <div className="flex min-h-[54px] items-center justify-between text-sm text-slate-100">
              <span>{t('Ausgeschlossene Lader', 'Excluded chargers')}</span>
              <div className="flex items-center gap-2">
                <span className="text-slate-400 num">{excludedChargerCount}</span>
                {excludedChargerCount > 0 && (
                  <button
                    type="button"
                    onClick={onClearExcludedChargers}
                    className="flex items-center gap-1 rounded-full bg-rose-500/15 px-2.5 py-1 text-xs font-semibold text-rose-300 hover:bg-rose-500/25 cursor-pointer"
                  >
                    <X className="h-3 w-3" /> {t('Zurücksetzen', 'Reset')}
                  </button>
                )}
              </div>
            </div>

            <div className="flex min-h-[54px] items-center justify-between gap-2 text-sm text-slate-100">
              <span>{t('Min. Ladepunkte (Stalls)', 'Min. charger stalls')}</span>
              <div className="flex items-center gap-1">
                {[1, 2, 4, 6, 8].map((n) => (
                  <button
                    key={n}
                    type="button"
                    onClick={() => setDraft({ ...draft, minChargerStalls: n })}
                    className={`h-8 w-8 rounded-full text-xs font-bold transition cursor-pointer num ${
                      draft.minChargerStalls === n
                        ? 'bg-inverse text-on-inverse'
                        : 'bg-card-hover text-slate-300 hover:text-white'
                    }`}
                  >
                    {n}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex min-h-[54px] items-center justify-between gap-2 text-sm text-slate-100">
              <span>{t('Min. Ladeleistung', 'Min. charger power')}</span>
              <div className="flex items-center gap-1">
                {[50, 100, 150].map((kw) => (
                  <button
                    key={kw}
                    type="button"
                    onClick={() => setDraft({ ...draft, minChargerPowerKw: kw })}
                    className={`h-8 rounded-full px-2.5 text-xs font-bold transition cursor-pointer num ${
                      draft.minChargerPowerKw === kw
                        ? 'bg-inverse text-on-inverse'
                        : 'bg-card-hover text-slate-300 hover:text-white'
                    }`}
                  >
                    {kw} kW
                  </button>
                ))}
              </div>
            </div>

            <div className="py-3.5">
              <PillSlider
                label={t('Max. Ladelimit', 'Max charge limit')}
                value={draft.maxChargeTargetSocPct}
                min={60}
                max={100}
                step={5}
                unit="%"
                compact
                onChange={(val) => setDraft({ ...draft, maxChargeTargetSocPct: val })}
              />
            </div>
          </div>
        </div>

        <div className="rounded-2xl bg-card px-4">
          <SwitchRow
            icon={Utensils}
            label={t('Raststätten bevorzugen', 'Prefer service areas')}
            hint={t(
              'Wahrscheinlich mit WC und Essen. Durchfahrt mit Anhänger wird nicht geprüft.',
              'Likely with restrooms and food. Drive-through with a trailer is not checked.',
            )}
            checked={preferServiceAreas}
            onChange={(restroom) =>
              setDraft({
                ...draft,
                amenities: {
                  restroom,
                  trailerFriendly: false,
                  dogFriendly: false,
                  familyFriendly: false,
                },
              })
            }
          />
        </div>

        {/* Preferred min. arrival battery (Charger & Destination) */}
        <div className="space-y-2.5">
          <div className="text-sm font-semibold text-white">
            {t('Bevorzugter min. Akku bei Ankunft', 'Preferred min. arrival battery')}
          </div>
          <div className="divide-y divide-white/8 rounded-2xl bg-card px-4">
            <div className="py-3.5">
              <PillSlider
                label={t('Am Ladestopp', 'At charger')}
                value={draft.minChargerArrivalSocPct}
                min={5}
                max={40}
                step={1}
                unit="%"
                compact
                onChange={(val) => setDraft({ ...draft, minChargerArrivalSocPct: val })}
              />
            </div>
            <SwitchRow
              icon={PlugZap}
              label={t('Ich lade am Ziel', 'I charge at the destination')}
              hint={
                tripEnd
                  ? t(
                      `Nur für dieses Ziel: Ankunft ab ${CHARGE_AT_DESTINATION_SOC_PCT} % reicht.`,
                      `This destination only: arriving with ${CHARGE_AT_DESTINATION_SOC_PCT}% is enough.`,
                    )
                  : t('Zuerst ein Ziel wählen.', 'Choose a destination first.')
              }
              checked={chargeAtDestination}
              disabled={!tripEnd}
              onChange={(on) =>
                setDraft({
                  ...draft,
                  chargeAtDestination: on && tripEnd ? placeKey(tripEnd) : undefined,
                })
              }
            />
            <div className="py-3.5 space-y-2.5">
              {chargeAtDestination && (
                <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 px-2.5 py-1.5 text-[11px] font-medium text-amber-200">
                  {t(
                    `Aktiv für dieses Ziel: plant mit ${CHARGE_AT_DESTINATION_SOC_PCT} % Ankunft (Regler unten schaltet die Option automatisch aus).`,
                    `Active for this destination: plans for ${CHARGE_AT_DESTINATION_SOC_PCT}% arrival (adjusting below turns this off automatically).`,
                  )}
                </div>
              )}
              <PillSlider
                label={t('Am Ziel', 'At destination')}
                value={draft.minDestinationSocPct}
                min={5}
                max={80}
                step={5}
                unit="%"
                compact
                onChange={(val) =>
                  setDraft({
                    ...draft,
                    minDestinationSocPct: val,
                    chargeAtDestination: undefined,
                  })
                }
              />
              <div className="flex flex-wrap gap-1.5 text-[11px]">
                {[
                  { label: t('Lader am Ziel (15%)', 'Charger at dest. (15%)'), val: 15 },
                  { label: t('Puffer (25%)', 'Buffer (25%)'), val: 25 },
                  {
                    label: t('Kein Lader am Ziel (40%)', 'No charger at dest. (40%)'),
                    val: 40,
                  },
                ].map((preset) => (
                  <button
                    key={preset.val}
                    type="button"
                    onClick={() =>
                      setDraft({
                        ...draft,
                        minDestinationSocPct: preset.val,
                        chargeAtDestination: undefined,
                      })
                    }
                    className={`rounded-full px-2.5 py-1 font-semibold transition cursor-pointer ${
                      !chargeAtDestination && draft.minDestinationSocPct === preset.val
                        ? 'bg-brand-fill text-on-brand-fill'
                        : 'bg-card-hover text-slate-300 hover:text-white'
                    }`}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
