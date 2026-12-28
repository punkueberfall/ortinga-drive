import type {
  LiveSocConfig,
  LiveSocReading,
  StationNote,
  TripOptions,
} from '../../../shared/types';

export interface SettingsModalProps {
  initialTab?: 'tomtom' | 'networks' | 'livesoc';
  tomtomKey: string;
  onSaveTomTomKey: (key: string) => void;
  econtrolKey: string;
  onSaveEControlKey: (key: string) => void;
  ocmKey: string;
  onSaveOcmKey: (key: string) => void;
  serverTomTomActive?: boolean;
  serverEControlActive?: boolean;
  serverOcmActive?: boolean;
  options: TripOptions;
  onUpdateOptions: (opts: TripOptions) => void;
  stationNotes: StationNote[];
  onAllowCharger: (stationId: string) => void;
  liveSocConfig: LiveSocConfig;
  onSaveLiveSocConfig: (cfg: LiveSocConfig) => void;
  onApplyLiveSoc: (reading: LiveSocReading) => void;
  onClose: () => void;
}
