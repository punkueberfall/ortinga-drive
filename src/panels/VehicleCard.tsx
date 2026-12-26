import { BatteryCharging, Bike, ChevronDown, Settings } from 'lucide-react';
import { resolveCargoMode } from '../../shared/physics';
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
  const photo = useVehiclePhoto(activeVehicle.id);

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

          <div className="flex items-center gap-2 pt-1">
            <span className="flex items-center gap-1.5 text-sm font-bold text-white num">
              <BatteryCharging className="h-4 w-4 text-brand" />
              {options.startSocPct}%
            </span>
            {resolveCargoMode(options) !== 'none' && (
              <span className="inline-flex items-center gap-1 rounded-full bg-amber-400/15 px-2 py-0.5 text-[10px] font-bold text-amber-300">
                <Bike className="h-3 w-3" />{' '}
                {resolveCargoMode(options) === 'roof_box'
                  ? t('Dachbox', 'Roof box')
                  : resolveCargoMode(options) === 'trailer_small'
                    ? t('Anhänger', 'Trailer')
                    : resolveCargoMode(options) === 'caravan'
                      ? t('Wohnwagen', 'Caravan')
                      : t('Träger', 'Rack')}
              </span>
            )}
          </div>
        </div>

        <div className="relative flex flex-col items-end shrink-0">
          <button
            type="button"
            onClick={() => setShowVehicleModal(true)}
            className="mb-0.5 flex h-8 w-8 items-center justify-center rounded-full text-slate-300 hover:bg-white/10 hover:text-white transition cursor-pointer"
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
            ) : (
              <Id3CarIllustration
                bodyColor={activeVehicle.colorHex}
                bikeRackMounted={options.bikeRackMounted}
                className="w-44 h-[70px] -mt-2"
              />
            )}
          </button>
        </div>
      </div>

      {/* Start-SoC Pill Slider */}
      <PillSlider
        value={options.startSocPct}
        min={10}
        max={100}
        step={1}
        onChange={(val) => setOptions({ ...options, startSocPct: val })}
      />
    </div>
  );
}
