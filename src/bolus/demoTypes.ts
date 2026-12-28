import type { RoutePlanResponse } from '../../shared/types';

export interface AndroidAutoDemoModalProps {
  plan: RoutePlanResponse | null;
  vehicleName: string;
  startSocPct: number;
  onClose: () => void;
}
