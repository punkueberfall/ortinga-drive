import type { LatLng, TripOptions } from '../../../shared/types';

export interface PlanOptionsModalProps {
  initialSection?: 'routing' | 'charging';
  options: TripOptions;
  origin: LatLng | null;
  destination: LatLng | null;
  excludedChargerCount: number;
  onClearExcludedChargers: () => void;
  onApply: (next: TripOptions) => void;
  onEditNetworks: () => void;
  onClose: () => void;
}
