import type { RoutePlanResponse } from '../../../shared/types';
export type MapPinAction = 'destination' | 'waypoint' | 'origin' | 'favorite';

export interface MapSelectedPlace {
  lat: number;
  lng: number;
  label: string;
}

export interface DroppedPinState {
  lat: number;
  lng: number;
  label: string;
  loading: boolean;
}

export interface RouteMapProps {
  theme: 'light' | 'dark';
  sheetLevel: number;
  driving: boolean;
  plan: RoutePlanResponse | null;
  panelOpen?: boolean;
  liveGpsPos?: { lat: number; lng: number } | null;
  tomtomKey?: string;
  onExcludeCharger?: (chargerId: string) => void;
  onLockCharger?: (chargerId: string) => void;
  onSelectAlternative?: (altId: string) => void;
  onMapSelectPlace?: (place: MapSelectedPlace, action: MapPinAction) => void;
  onDragRouteWaypoint?: (pos: { lat: number; lng: number; insertIndex: number }) => void;
}
