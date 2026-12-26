import { Loader2, MapPin, PlugZap } from 'lucide-react';
import type { ChargerStation } from '../../../shared/types';
import { formatDecimal, useI18n } from '../../lib/i18n';
import { serverText } from '../../lib/serverTexts';

interface DestinationChargersSectionProps {
  chargers: ChargerStation[] | null;
  loading: boolean;
  error: string | null;
  onToggleLoad: () => void;
}

export function DestinationChargersSection({
  chargers,
  loading,
  error,
  onToggleLoad,
}: DestinationChargersSectionProps) {
  const { t } = useI18n();

  return (
    <>
      <button
        type="button"
        onClick={onToggleLoad}
        disabled={loading}
        className="flex min-h-10 w-full items-center justify-center gap-1.5 rounded-xl bg-slate-800/90 px-3 text-xs font-semibold text-sky-300 hover:bg-slate-800 transition cursor-pointer"
      >
        {loading ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
        ) : (
          <PlugZap className="h-3.5 w-3.5" />
        )}
        <span>
          {chargers !== null
            ? t(
                `Lader am Ziel ausblenden (${chargers.length})`,
                `Hide destination chargers (${chargers.length})`,
              )
            : t(
                'Lader am Ziel suchen (AC & DC im 1,5-km-Radius)',
                'Find chargers at destination (AC & DC within 1.5 km)',
              )}
        </span>
      </button>

      {error && (
        <p role="alert" className="mt-2 text-xs text-red-400">
          {error}
        </p>
      )}
      {chargers !== null && (
        <div className="space-y-1.5 pt-1">
          {chargers.length === 0 ? (
            <div className="text-[11px] text-slate-400 text-center py-1">
              {t(
                'Keine öffentlichen Lader im 1,5-km-Radius gefunden — plane ggf. 40 % Ziel-SoC ein!',
                'No public chargers found within 1.5 km — consider setting a higher destination SoC.',
              )}
            </div>
          ) : (
            chargers.slice(0, 6).map((ch) => (
              <div
                key={ch.id}
                className="flex items-center justify-between gap-2 rounded-xl bg-card px-2.5 py-1.5 text-[11px]"
              >
                <div className="min-w-0">
                  <div className="truncate font-semibold text-slate-100">{serverText(ch.name)}</div>
                  <div className="text-[10px] text-slate-400 num">
                    {ch.operator} • {ch.maxPowerKw} kW ({ch.connectorTypes.join('/')}) •{' '}
                    {formatDecimal(ch.distanceFromRouteKm, 1)} km
                    {ch.adHocPrice?.pricePerKwhEur
                      ? ` • Ad-hoc ${formatDecimal(ch.adHocPrice.pricePerKwhEur, 2)} €/kWh`
                      : ''}
                  </div>
                </div>
                <a
                  href={`https://www.google.com/maps/search/?api=1&query=${ch.lat.toFixed(5)},${ch.lng.toFixed(5)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={t(
                    `${serverText(ch.name)} in Google Maps zeigen`,
                    `Show ${serverText(ch.name)} in Google Maps`,
                  )}
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-sky-400 hover:bg-white/10 hover:text-sky-300 transition"
                  title={t('In Google Maps zeigen', 'Show in Google Maps')}
                >
                  <MapPin className="h-4 w-4" />
                </a>
              </div>
            ))
          )}
        </div>
      )}
    </>
  );
}
