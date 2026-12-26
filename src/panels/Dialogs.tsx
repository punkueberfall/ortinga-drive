import { lazy, Suspense } from 'react';
import {
  saveActiveVehicleId,
  saveEControlKey,
  saveLiveSocConfig,
  saveOcmKey,
  saveTomTomKey,
} from '../lib/storage';
import { localized } from '../lib/i18n';
import { useFields } from '../state/planner';
import { type Planner } from '../features/usePlanner';

const PlaceEditorModal = lazy(() =>
  import('../components/PlaceEditorModal').then((m) => ({ default: m.PlaceEditorModal })),
);
const PlanOptionsModal = lazy(() =>
  import('../components/PlanOptionsModal').then((m) => ({ default: m.PlanOptionsModal })),
);
const SettingsModal = lazy(() =>
  import('../components/SettingsModal').then((m) => ({ default: m.SettingsModal })),
);
const VehicleModal = lazy(() =>
  import('../components/VehicleModal').then((m) => ({ default: m.VehicleModal })),
);
const AndroidAutoDemoModal = lazy(() =>
  import('../bolus/AndroidAutoDemoModal').then((m) => ({ default: m.AndroidAutoDemoModal })),
);

export function Dialogs({
  planner,
}: {
  planner: Pick<
    Planner,
    | 'activeVehicle'
    | 'plan'
    | 'runPlan'
    | 'applyLiveSocReading'
    | 'handleSavePlace'
    | 'handleDeletePlace'
    | 'updateVehicle'
    | 'removeVehicle'
    | 'resetVehicles'
    | 'handleAllowCharger'
  >;
}) {
  const {
    vehicles,
    setActiveVehicleId,
    options,
    setOptions,
    tomtomKey,
    setTomtomKey,
    econtrolKey,
    setEcontrolKey,
    ocmKey,
    setOcmKey,
    liveSocConfig,
    setLiveSocConfig,
    origin,
    destination,
    cardView,
    placeEditor,
    setPlaceEditor,
    excludedChargerIds,
    setExcludedChargerIds,
    stationNotes,
    showVehicleModal,
    setShowVehicleModal,
    showSettingsModal,
    setShowSettingsModal,
    settingsInitialTab,
    setSettingsInitialTab,
    showAutoDemoModal,
    setShowAutoDemoModal,
    showPlanOptionsModal,
    setShowPlanOptionsModal,
    planOptionsSection,
    serverTomTomActive,
    serverEControlActive,
    serverOcmActive,
  } = useFields(
    'vehicles',
    'setActiveVehicleId',
    'options',
    'setOptions',
    'tomtomKey',
    'setTomtomKey',
    'econtrolKey',
    'setEcontrolKey',
    'ocmKey',
    'setOcmKey',
    'liveSocConfig',
    'setLiveSocConfig',
    'origin',
    'destination',
    'cardView',
    'placeEditor',
    'setPlaceEditor',
    'excludedChargerIds',
    'setExcludedChargerIds',
    'stationNotes',
    'showVehicleModal',
    'setShowVehicleModal',
    'showSettingsModal',
    'setShowSettingsModal',
    'settingsInitialTab',
    'setSettingsInitialTab',
    'showAutoDemoModal',
    'setShowAutoDemoModal',
    'showPlanOptionsModal',
    'setShowPlanOptionsModal',
    'planOptionsSection',
    'serverTomTomActive',
    'serverEControlActive',
    'serverOcmActive',
  );
  const {
    activeVehicle,
    plan,
    runPlan,
    applyLiveSocReading,
    handleSavePlace,
    handleDeletePlace,
    updateVehicle,
    removeVehicle,
    resetVehicles,
    handleAllowCharger,
  } = planner;

  return (
    <Suspense fallback={null}>
      {showVehicleModal && (
        <VehicleModal
          vehicles={vehicles}
          activeVehicleId={activeVehicle.id}
          onSelectVehicle={(id) => {
            setActiveVehicleId(id);
            saveActiveVehicleId(id);
          }}
          onUpdateVehicle={updateVehicle}
          onRemoveVehicle={removeVehicle}
          onResetDefaults={resetVehicles}
          onClose={() => setShowVehicleModal(false)}
        />
      )}

      {showAutoDemoModal && (
        <Suspense
          fallback={<div role="status">{localized('Lade Vorschau …', 'Loading preview …')}</div>}
        >
          <AndroidAutoDemoModal
            plan={plan}
            vehicleName={activeVehicle.name}
            startSocPct={options.startSocPct}
            onClose={() => setShowAutoDemoModal(false)}
          />
        </Suspense>
      )}

      {/* Settings opened from plan options replace them on screen instead of stacking; the
          hidden plan options keep their draft and reappear when settings close. */}
      {showPlanOptionsModal && (
        <div hidden={showSettingsModal}>
          <PlanOptionsModal
            initialSection={planOptionsSection}
            options={options}
            origin={origin}
            destination={destination}
            excludedChargerCount={excludedChargerIds.length}
            onClearExcludedChargers={() => setExcludedChargerIds([])}
            onApply={(next) => {
              setOptions(next);
              if (cardView === 'result' && plan && origin && destination) {
                runPlan({ options: next });
              }
            }}
            onEditNetworks={() => {
              setSettingsInitialTab('networks');
              setShowSettingsModal(true);
            }}
            onClose={() => setShowPlanOptionsModal(false)}
          />
        </div>
      )}

      {placeEditor && (
        <PlaceEditorModal
          mode={placeEditor.mode}
          initialPlace={placeEditor.initialPlace}
          tomtomApiKey={tomtomKey}
          onSave={handleSavePlace}
          onDelete={
            placeEditor.initialPlace?.id || placeEditor.mode !== 'favorite'
              ? () => handleDeletePlace(placeEditor.mode, placeEditor.initialPlace?.id)
              : undefined
          }
          onClose={() => setPlaceEditor(null)}
        />
      )}

      {showSettingsModal && (
        <SettingsModal
          initialTab={settingsInitialTab}
          tomtomKey={tomtomKey}
          onSaveTomTomKey={(k) => {
            setTomtomKey(k);
            saveTomTomKey(k);
          }}
          econtrolKey={econtrolKey}
          onSaveEControlKey={(k) => {
            setEcontrolKey(k);
            saveEControlKey(k);
          }}
          ocmKey={ocmKey}
          onSaveOcmKey={(k) => {
            setOcmKey(k);
            saveOcmKey(k);
          }}
          serverTomTomActive={serverTomTomActive}
          serverEControlActive={serverEControlActive}
          serverOcmActive={serverOcmActive}
          options={options}
          onUpdateOptions={setOptions}
          stationNotes={stationNotes}
          onAllowCharger={handleAllowCharger}
          liveSocConfig={liveSocConfig}
          onSaveLiveSocConfig={(cfg) => {
            setLiveSocConfig(cfg);
            saveLiveSocConfig(cfg);
          }}
          onApplyLiveSoc={applyLiveSocReading}
          onClose={() => setShowSettingsModal(false)}
        />
      )}
    </Suspense>
  );
}
