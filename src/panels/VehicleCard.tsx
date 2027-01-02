import { BatteryCharging, Bike, ChevronDown, Settings } from 'lucide-react';
import { resolveCargoMode } from '../../shared/physics';
import { isCustomTireProfile } from '../../shared/tires';
import { resolveCatalogVehicleImage } from '../../shared/vehicleCatalog';
import { withBaseUrl } from '../lib/assetUrl';
import { PillSlider, Id3CarIllustration } from '../components/Controls';
import { useVehiclePhoto } from '../lib/vehiclePhoto';
import { useFields } from '../state/planner';
import { useI18n } from '../lib/i18n';
import { type Planner } from '../features/usePlanner';

export function VehicleCard({ planner }: { planner: Pick<Planner, 'activeVehicle'> }) {
  const { t } = useI18n();
  const { options, setOptions, setShowVehicleModal } = useFields(
    'options',
    'setOptions',
    'setShowVehicleModal',
  );
  const { activeVehicle } = planner;
  const cargoMode = resolveCargoMode(options);
  const bikeRackActive = cargoMode === 'bike_rack' || options.bikeRackMounted;
  const photo = useVehiclePhoto(activeVehicle.id);
  const catalogImage = withBaseUrl(
    resolveCatalogVehicleImage(
      activeVehicle.id,
      activeVehicle.imageUrl,
      bikeRackActive,
      activeVehicle.bikeRackImageUrl,
    ),
  );

  return (
    <div className="rounded-[22px] bg-card p-4 space-y-3 border border-white/5">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1 space-y-3">
          <div>
            <button
              type="button"
              onClick={() => setShowVehicleModal(true)}
              className="flex items-center gap-1 text-left text-base font-bold text-white hover:text-emerald-300 transition cursor-pointer"
            >
              <span className="truncate">{activeVehicle.name.split('(')[0].trim()}</span>
              <ChevronDown className="h-4 w-4 shrink-0 text-slate-400" />
            </button>
            <div className="text-xs text-slate-400">
              {activeVehicle.batteryUsableKwh} kWh {activeVehicle.chemistry} •{' '}
              {activeVehicle.colorName.split('(')[0].trim()}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 pt-1">
            <span className="flex items-center gap-1.5 text-sm font-bold text-white num">
              <BatteryCharging className="h-4 w-4 text-brand" />
              {options.startSocPct}%
            </span>
            {cargoMode !== 'none' && (
              <span className="inline-flex items-center gap-1 rounded-full bg-amber-400/15 px-2 py-0.5 text-[10px] font-bold text-amber-300">
                <Bike className="h-3 w-3" />{' '}
                {cargoMode === 'roof_box'
                  ? t('Dachbox', 'Roof box')
                  : cargoMode === 'trailer_small'
                    ? t('Anhänger', 'Trailer')
                    : cargoMode === 'caravan'
                      ? t('Wohnwagen', 'Caravan')
                      : t('Fahrradträger', 'Bike rack')}
              </span>
            )}
            {isCustomTireProfile(options.tireProfile) && options.tireProfile && (
              <span className="inline-flex items-center gap-1 rounded-full bg-sky-500/15 px-2 py-0.5 text-[10px] font-bold text-sky-300">
                {options.tireProfile.season === 'winter'
                  ? '❄️'
                  : options.tireProfile.season === 'all_season'
                    ? '🌦️'
                    : '☀️'}{' '}
                {options.tireProfile.season === 'winter'
                  ? t('Winter', 'Winter')
                  : options.tireProfile.season === 'all_season'
                    ? t('Ganzjahr', 'All-season')
                    : t('Sommer', 'Summer')}
                {' · '}
                {options.tireProfile.efficiencyClass}
                {options.tireProfile.wheelSizeDelta > 0
                  ? ` · +${options.tireProfile.wheelSizeDelta}"`
                  : ''}
              </span>
            )}
          </div>
        </div>

        <div className="relative flex flex-col items-end shrink-0">
          <button
            type="button"
            onClick={() => setShowVehicleModal(true)}
            aria-label={t(
              'Fahrzeug & Ladekurve konfigurieren',
              'Configure vehicle & charging curve',
            )}
            className="mb-0.5 flex h-10 w-10 items-center justify-center rounded-full text-slate-300 hover:bg-white/10 hover:text-white transition cursor-pointer"
            title={t('Fahrzeug & Ladekurve konfigurieren', 'Configure vehicle & charging curve')}
          >
            <Settings className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => setShowVehicleModal(true)}
            className="cursor-pointer focus:outline-none"
            aria-label={t(
              'Fahrzeug wechseln oder EV-Katalog öffnen',
              'Switch vehicle or open EV catalog',
            )}
          >
            {photo ? (
              <div className="-mt-1 h-[74px] w-[144px] overflow-hidden rounded-2xl border border-white/10 bg-slate-900 shadow-md">
                <img
                  src={photo}
                  alt={t(`Foto von ${activeVehicle.name}`, `Photo of ${activeVehicle.name}`)}
                  className="h-full w-full object-cover object-center"
                />
              </div>
            ) : catalogImage ? (
              <img
                src={catalogImage}
                alt={
                  bikeRackActive
                    ? t(
                        `${activeVehicle.name} mit Fahrradträger & Rennrad`,
                        `${activeVehicle.name} with bike rack & road bike`,
                      )
                    : activeVehicle.name
                }
                loading="eager"
                decoding="async"
                className="-mt-2 h-[84px] w-[184px] object-contain object-right"
              />
            ) : (
              <Id3CarIllustration
                bodyColor={activeVehicle.colorHex}
                bikeRackMounted={bikeRackActive}
                className="w-44 h-[70px] -mt-2"
              />
            )}
          </button>
        </div>
      </div>

      {/* Start-SoC Pill Slider */}
      <PillSlider
        ariaLabel={t('Start-Akkustand (%)', 'Starting battery level (%)')}
        value={options.startSocPct}
        min={10}
        max={100}
        step={1}
        onChange={(val) => setOptions({ ...options, startSocPct: val })}
      />
    </div>
  );
}
