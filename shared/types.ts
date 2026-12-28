export interface LatLng {
  lat: number;
  lng: number;
}

export interface PlaceSuggestion {
  id: string;
  label: string;
  sublabel?: string;
  lat: number;
  lng: number;
  source: 'tomtom' | 'photon' | 'nominatim';
}

export interface ChargingCurvePoint {
  soc: number; // 0..100
  powerKw: number;
}

export interface VehicleProfile {
  id: string;
  name: string;
  subtitle: string;
  colorHex: string;
  colorName: string;
  /** Optional relative path to a transparent studio vehicle render under `public/vehicles/`. */
  imageUrl?: string;
  /** Optional transparent studio render with mounted rear bike rack & road bike. */
  bikeRackImageUrl?: string;
  chemistry: 'LFP' | 'NMC';
  batteryUsableKwh: number;
  motorPowerKw: number;
  maxDcPowerKw: number;
  maxAcPowerKw: number;
  curbWeightKg: number;
  cd: number;
  frontalAreaM2: number;
  rollingResistance: number;
  drivetrainEfficiency: number;
  regenEfficiency: number;
  hasHeatPump: boolean;
  hasBatteryPreconditioning: boolean;
  wheelSizeInch: number;
  bikeRackDragIncreasePct: number;
  bikeRackWeightKg: number;
  consumptionAdjustmentPct: number; // user calibration (+/- %)
  /**
   * Learned correction per temperature band (%), applied to each segment by its temperature.
   * Bands without a value use consumptionAdjustmentPct. Set only on planning requests.
   */
  consumptionAdjustmentByBandPct?: Partial<Record<TemperatureBand, number>>;
  /**
   * Factors learned from recorded drives (segmentModel.ts) on air drag, rolling resistance and
   * heating/cooling. When set, they replace the percentage correction. Set only on requests.
   */
  learnedFactors?: LearnedFactors;
  referenceConsumption110Kwh100: number;
  chargingCurve: ChargingCurvePoint[];
}

export type TemperatureBand = 'cold' | 'mild' | 'warm';

export interface LearnedFactors {
  aero: number;
  rolling: number;
  hvac: number;
}

/**
 * One stretch of a recorded drive between two battery readings: the measured energy and what
 * the uncalibrated model expected for it, split by cause. Synced with the profile.
 */
export interface DrivenSegment {
  id: string;
  tripId: string;
  date: string;
  vehicleId: string;
  capacityKwh: number;
  bikeRackMounted: boolean;
  /** Optional aerodynamic cargo profile (isolated so caravan/roof-box trips never bias bare-car learning). */
  cargoMode?: CargoMode;
  km: number;
  measuredKwh: number;
  aeroKwh: number;
  rollingKwh: number;
  hvacKwh: number;
  /** Elevation, regeneration and everything not scaled by a learned factor. */
  restKwh: number;
  tempC: number;
}

export type NetworkPreference = 'prefer' | 'neutral' | 'avoid';

export interface ChargingNetworkDef {
  id: string;
  name: string;
  region: 'AT' | 'DACH' | 'EU';
  color: string;
  defaultPriceEurPerKwh: number;
  keywords: string[];
}

export interface SavedPlace {
  id: string;
  label: string;
  address?: string;
  lat: number;
  lng: number;
  tag?: 'home' | 'work' | 'favorite';
  updatedAt?: string;
}

export interface RecentPlace {
  id: string;
  label: string;
  address?: string;
  lat: number;
  lng: number;
  usedAt: string;
}

export type ChargeStopStrategy = 'optimal' | 'fewer' | 'fewest';
export type RouteOptimizationGoal = 'fastest' | 'cheapest' | 'scenic';
export type WeatherMode = 'realtime' | 'seasonal' | 'manual';
export type CargoMode = 'none' | 'bike_rack' | 'roof_box' | 'trailer_small' | 'caravan';

export interface CalibrationEntry {
  vehicleId?: string;
  tripId?: string;
  capacityKwh?: number;
  baseAdjustmentPct?: number;
  measuredKwh?: number;
  errorPct?: number;
  id: string;
  date: string;
  routeLabel: string;
  distanceKm: number;
  predictedArrivalSocPct: number;
  actualArrivalSocPct: number;
  deltaSocPct: number;
  bikeRackMounted: boolean;
  cargoMode?: CargoMode;
  avgTempC: number;
  appliedAdjustmentPct: number;
  /** Correction this trip alone implies: (100 + adjustment used) · measured/planned − 100. */
  impliedAdjustmentPct?: number;
}

export type StationHealthStatus = 'working' | 'throttled' | 'broken';

export interface StationNote {
  stationId: string;
  name: string;
  rating: 'favorite' | 'avoid' | 'note';
  healthStatus?: StationHealthStatus;
  note: string;
  updatedAt: string;
}

export interface NearbyAmenities {
  restroom: boolean;
  restaurant: boolean;
  cafe: boolean;
  fastFood: boolean;
  supermarket: boolean;
  shelter: boolean;
  open24_7?: boolean;
  lit?: boolean;
  pullThrough?: boolean;
  highlights: string[];
}

export interface TollAdvisory {
  id: string;
  country: 'AT' | 'DE' | 'SI' | 'IT' | 'CH' | 'HR';
  label: string;
  detail: string;
  kind: 'vignette' | 'section-toll' | 'toll' | 'igl';
}

export interface SubscriptionAdvice {
  providerName: string;
  monthlyFeeEur: number;
  tripSavingsEur: number;
  netSavingsAfterFeeEur: number;
  summary: string;
}

export interface MealBreakOption {
  enabled: boolean;
  afterHours: number; // e.g. 2.0 hours
  durationMin: number; // e.g. 35 min
}

/** A charging stop as sent to the car; `km` counts from the start of the sent route. */
export interface CarChargingStop {
  id: string;
  name: string;
  powerKw: number;
  km: number;
  lat: number;
  lng: number;
  arrivalSocPct: number;
  departureSocPct: number;
  chargeMin: number;
  preconditionAtKm: number | null;
}

export interface ActiveCarRoute {
  /** Effective inputs captured when this route was calculated. Absent on older handoffs. */
  planningContext?: ActiveRoutePlanningContext;
  originLabel: string;
  destinationLabel: string;
  destinationLat?: number;
  destinationLng?: number;
  totalDistanceKm: number;
  etaMinutes: number;
  startSocPct: number;
  arrivalSocPct: number;
  minChargerArrivalSocPct?: number;
  minDestinationSocPct?: number;
  nextChargerName: string | null;
  nextChargerPowerKw: number | null;
  nextChargerDistanceKm: number | null;
  nextChargerArrivalSocPct: number | null;
  nextChargerDepartureSocPct?: number | null;
  nextChargerChargeMin: number | null;
  nextChargerLat?: number | null;
  nextChargerLng?: number | null;
  preconditionAtKm: number | null;
  currentRoad: string;
  /** Two points at the same km mark a charging stop: arrival first, then departure. */
  expectedSocProfile?: Array<{ km: number; socPct: number }>;
  /** Places still to visit in driving order, including the turning point of a round trip. */
  waypoints?: Array<
    LatLng & {
      label: string;
      km: number;
      departureSocPct?: number;
      overnightMinutes?: number;
      resumeAtMs?: number;
    }
  >;
  /** All charging stops; the nextCharger* fields repeat the first one for older app versions. */
  chargingStops?: CarChargingStop[];
  /** Thinned route line as [lat, lng, km], so the car can tell how far it has driven. */
  path?: Array<[number, number, number]>;
  sentAt: string;
}

export interface ProfileDeletions {
  favorites?: Record<string, string>;
  recentPlaces?: Record<string, string>;
  recentClearedAt?: string;
  savedPlans?: Record<string, string>;
  stationNotes?: Record<string, string>;
  calibrationHistory?: Record<string, string>;
}

export const PROFILE_FIELDS = [
  'vehicles',
  'activeVehicleId',
  'options',
  'homePlace',
  'workPlace',
] as const;
export type ProfileField = (typeof PROFILE_FIELDS)[number];

export interface SyncedUserProfile {
  vehicles: VehicleProfile[];
  activeVehicleId: string;
  /** Standing preferences only; trip draft fields stay on each device (older profiles may still carry them). */
  options: TripPreferences;
  homePlace: SavedPlace | null;
  workPlace: SavedPlace | null;
  favorites: SavedPlace[];
  recentPlaces: RecentPlace[];
  savedPlans: SavedRoutePlan[];
  calibrationHistory: CalibrationEntry[];
  stationNotes?: StationNote[];
  /** Learning data from recorded drives; append-only, newest first. */
  drivenSegments?: DrivenSegment[];
  deleted?: ProfileDeletions;
  updatedAt: string;
  /** Server-assigned, increases by one with every stored write. */
  revision?: number;
  /** Revision the client last received; lets the server detect edits based on the latest state. */
  baseRevision?: number;
  /** Profile fields changed locally since the last sync. Collections merge by item. */
  changedFields?: ProfileField[];
  /** Server-assigned last change revision for each profile field. */
  fieldRevisions?: Partial<Record<ProfileField, number>>;
}

export interface RouteAvoidOptions {
  tolls: boolean;
  highways: boolean;
  ferriesAndCarTrains: boolean;
  borders: boolean;
}

/** Shown as one switch: any flag prefers likely service areas. The rest is kept for old profiles. */
export interface ChargerAmenityPrefs {
  restroom: boolean;
  trailerFriendly: boolean;
  dogFriendly: boolean;
  familyFriendly: boolean;
}

export interface ChargingCard {
  id: string;
  name: string;
  enabled: boolean;
  color: string;
  /** Network IDs where the card's "own / partner" tariff applies (empty = applies everywhere) */
  partnerNetworkIds: string[];
  billingMode: 'kwh' | 'minute';
  ownRateEur: number; // €/kWh or €/min in partner networks
  roamingRateEur?: number; // optional €/kWh or €/min in non-partner networks (undefined = not valid outside partner nets)
  sessionFeeEur?: number; // optional flat start fee per session
  idleFeeAfterMin?: number; // optional blockiergebühr grace period in minutes (DC/AC)
  idleFeePerMinEur?: number; // optional €/min after grace period
  notes?: string;
}

export interface AdHocPriceInfo {
  pricePerKwhEur?: number;
  pricePerMinEur?: number;
  sessionFeeEur?: number;
  rawText?: string;
  source: 'e-control';
}

export interface StopPriceQuote {
  cardId: string;
  cardName: string;
  estimatedCostEur: number;
  effectiveEurPerKwh: number;
  billingLabel: string; // e.g. "0,49 €/kWh" or "0,45 €/Min"
  isAdHoc?: boolean;
  idleFeeWarning?: string;
}
export type TireSeason = 'summer' | 'all_season' | 'winter';
export type TireEfficiencyClass = 'A' | 'B' | 'C' | 'D' | 'E';
export type WheelSizeDelta = 0 | 1 | 2;

export interface TireProfile {
  season: TireSeason;
  /** EU Tire Label (EU) 2020/740 rolling resistance efficiency class (A = lowest drag, E = highest). */
  efficiencyClass: TireEfficiencyClass;
  /** Rim diameter step above the vehicle's standard aero wheel (0 = OEM aero, 1 = +1", 2 = +2"). */
  wheelSizeDelta: WheelSizeDelta;
  /** Optional preset identifier from `TIRE_PRESETS`. */
  presetId?: string;
}

export interface SavedRoutePlan {
  id: string;
  name: string;
  origin: LatLng & { label: string };
  destination: LatLng & { label: string };
  waypoints: Array<LatLng & { label: string; departureSocPct?: number }>;
  roundTrip: boolean;
  savedAt: string;
  options?: TripOptions;
  vehicleId?: string;
  locked?: string[];
  lockedChargerTargets?: Record<string, number>;
  excluded?: string[];
}

export interface TripOptions {
  startSocPct: number;
  minChargerArrivalSocPct: number;
  minDestinationSocPct: number;
  maxChargeTargetSocPct: number;
  chargeStopStrategy: ChargeStopStrategy;
  routeOptimizationGoal?: RouteOptimizationGoal;
  mealBreak?: MealBreakOption;
  liveBatteryTempC?: number;
  /** Key of the trip end where the car can charge (see effectiveOptions in tripOptions.ts). */
  chargeAtDestination?: string;
  avoid: RouteAvoidOptions;
  useLiveTraffic: boolean;
  allowSpeedAdjustment: boolean;
  minChargerStalls: number;
  amenities: ChargerAmenityPrefs;
  weatherMode: WeatherMode;
  maxHighwaySpeedKmh: number;
  speedAdjustmentPct: number; // e.g. 100 = normal
  bikeRackMounted: boolean;
  cargoMode?: CargoMode;
  tireProfile?: TireProfile;
  extraWeightKg: number;
  useLiveWeather: boolean;
  departureTimeIso?: string; // ISO string for hourly forecast lookup (default = now)
  roundTrip: boolean;
  manualTempC: number;
  manualWindKmh: number;
  manualHeadwindMode: 'headwind' | 'tailwind' | 'calm';
  minChargerPowerKw: number;
  networkPreferences: Record<string, NetworkPreference>;
  /** When true, strictly prefers partner networks from enabled charging cards unless unreachable. */
  preferWalletNetworksOnly?: boolean;
  networkPricesEurPerKwh: Record<string, number>;
  chargingCards: ChargingCard[];
  defaultFallbackPriceEurPerKwh: number;
  preferSingleFastStops: boolean;
  batteryPreconditioning: boolean;
  preheatedAtDeparture?: boolean;
  homeElectricityPriceEurPerKwh?: number;
}

/** Fields that belong to one trip rather than to the user's standing preferences. */
export type TripDraftField =
  'startSocPct' | 'departureTimeIso' | 'roundTrip' | 'liveBatteryTempC' | 'chargeAtDestination';
export type TripPreferences = Omit<TripOptions, TripDraftField> &
  Partial<Pick<TripOptions, TripDraftField>>;

export interface RouteWaypoint extends LatLng {
  label?: string;
  /** Optional overnight AC charge target (10–100%) for multi-day road trips. */
  departureSocPct?: number;
}

export interface WaypointChargeReset {
  km: number;
  label: string;
  departureSocPct: number;
}

export interface RoutePlanRequest {
  origin: LatLng & { label?: string };
  destination: LatLng & { label?: string };
  waypoints?: RouteWaypoint[];
  vehicle: VehicleProfile;
  options: TripOptions;
  tomtomApiKey?: string;
  econtrolApiKey?: string;
  ocmApiKey?: string;
  includeAlternatives?: boolean;
  lockedChargerIds?: string[];
  lockedChargerTargets?: Record<string, number>;
  excludedChargerIds?: string[];
  favoriteChargerIds?: string[];
}

export type ActiveRoutePlanningContext = Pick<
  RoutePlanRequest,
  'vehicle' | 'options' | 'excludedChargerIds' | 'favoriteChargerIds'
>;

export interface ChargerAvailability {
  total: number;
  available: number;
  occupied: number;
  outOfService: number;
  unknown: number;
  updatedAt?: string;
  /** Open data source that has to be credited next to the numbers. */
  source?: string;
}

export interface StationCongestionRisk {
  /** Rolling average occupancy percentage (0–100) from anonymous snapshots. */
  busyPct: number;
  sampleCount: number;
  lastSeenAt?: string;
}

export interface ChargerStation {
  id: string;
  name: string;
  operator: string;
  networkId: string | null;
  lat: number;
  lng: number;
  address?: string;
  maxPowerKw: number;
  connectorTypes: string[];
  stallCount?: number;
  distanceFromRouteKm: number;
  routeKm: number;
  source: 'tomtom' | 'overpass' | 'openchargemap';
  availabilityId?: string;
  availability?: ChargerAvailability;
  /** True when OSM/operator metadata indicates trailer-friendly drive-through stalls. */
  pullThrough?: boolean;
  /** Historical occupancy hint aggregated from anonymous snapshots in KV. */
  congestionRisk?: StationCongestionRisk;
  adHocPrice?: AdHocPriceInfo;
  amenitiesText?: string;
}

export interface PlannedChargingStop {
  station: ChargerStation;
  arrivalSocPct: number;
  departureSocPct: number;
  energyAddedKwh: number;
  chargeTimeMin: number;
  overheadTimeMin: number;
  avgChargePowerKw: number;
  peakChargePowerKw: number;
  distanceFromStartKm: number;
  detourKm: number;
  estimatedCostEur: number;
  priceEurPerKwh: number;
  bestCardQuote?: StopPriceQuote;
  adHocQuote?: StopPriceQuote;
  allQuotes?: StopPriceQuote[];
  nearbyAmenities?: NearbyAmenities;
  preconditioningEnergyKwh?: number;
  preconditioningRecommendedMinBefore?: number;
  coldBatteryWarning?: string;
  isMealBreakStop?: boolean;
  alternatives: ChargerStation[];
}

export interface RouteProfilePoint {
  lat: number;
  lng: number;
  distanceKm: number;
  elevationM: number;
  socPct: number;
  speedKmh: number;
  tempC: number;
  headwindKmh: number;
  consumptionKwhPer100: number;
  isChargingStop?: boolean;
  stopName?: string;
}

export interface EnergyBreakdown {
  totalKwh: number;
  aerodynamicKwh: number;
  rollingKwh: number;
  elevationNetKwh: number;
  elevationClimbKwh: number;
  regenRecoveredKwh: number;
  hvacAndAuxKwh: number;
  windImpactKwh: number;
}

export interface WeatherSummary {
  source: 'open-meteo' | 'manual';
  avgTempC: number;
  minTempC: number;
  maxTempC: number;
  avgHeadwindKmh: number; // positive = headwind, negative = tailwind
  maxWindKmh: number;
  precipitationMm: number;
}

export type RouteStatus = 'ready' | 'reserve' | 'unreachable' | 'incomplete';

export type ReachabilityFailureReason =
  | 'incomplete_charger_data'
  | 'excluded_or_filtered_stations'
  | 'infeasible_leg'
  | 'no_chargers_found';

export interface DistanceIntervalKm {
  startKm: number;
  endKm: number;
}

export interface RoutePlanDiagnostics {
  reason?: ReachabilityFailureReason;
  /** Approximate [startKm, endKm] interval of the first broken / unreachable leg. */
  gapIntervalKm?: DistanceIntervalKm;
  /** Remaining uncovered search intervals from charger providers after retries. */
  uncoveredIntervalsKm?: DistanceIntervalKm[];
  /** True when provider coverage was partial / incomplete or a provider failed. */
  incompleteChargerData?: boolean;
  /** Number of corridor stations inside the failed gap that were excluded by filters/exclusions (power, wallet, avoided/broken). */
  filteredOutCount?: number;
  /** Number of targeted supplementary retries attempted. */
  supplementRetries?: number;
  /** Providers queried across initial + supplementary searches. */
  providersTried?: Array<'tomtom' | 'overpass' | 'ocm'>;
}

export interface SpeedTradeoffOption {
  maxHighwaySpeedKmh: number;
  drivingTimeMin: number;
  chargingTimeMin: number;
  totalTripTimeMin: number;
  stopCount: number;
  estimatedChargingCostEur: number;
  avgConsumptionKwh100: number;
  arrivalSocPct: number;
  /** Energy feasibility before a selected speed is rerouted through the actual chargers. */
  status: RouteStatus;
  /** A reachable trip can still fall below the configured reserve. */
  reachable: boolean;
}

export type RouteAlternativeOption = Omit<RoutePlanResponse, 'alternatives'> & {
  id: string;
  label: string;
};

export interface TripSchedule {
  departureTimeIso: string;
  arrivalTimeIso: string;
  elapsedTimeMin: number;
  overnightTimeMin: number;
  stops: Array<{
    kind: 'charging' | 'overnight';
    /** Index in chargingStops or waypoints. */
    index: number;
    arrivalTimeIso: string;
    departureTimeIso: string;
  }>;
}

export interface RoutePlanResponse {
  planningContext?: ActiveRoutePlanningContext;
  routingProvider: 'tomtom' | 'osrm';
  chargerProvider: 'tomtom' | 'overpass' | 'ocm' | 'mixed' | 'none';
  origin: LatLng & { label: string };
  destination: LatLng & { label: string };
  waypoints: Array<LatLng & { label: string; departureSocPct?: number }>;
  roundTrip: boolean;
  reroutedThroughChargers: boolean;
  geometry: Array<[number, number]>; // [lng, lat]
  profile: RouteProfilePoint[];
  chargingStops: PlannedChargingStop[];
  corridorChargers: ChargerStation[];
  alternatives?: RouteAlternativeOption[];
  speedOptions?: SpeedTradeoffOption[];
  tollAdvisories?: TollAdvisory[];
  subscriptionAdvice?: SubscriptionAdvice[];
  /** Shared weather and itinerary schedule. Optional for previously saved plans. */
  schedule?: TripSchedule;
  summary: {
    totalDistanceKm: number;
    drivingTimeMin: number;
    trafficDelayMin: number;
    chargingTimeMin: number;
    totalTripTimeMin: number;
    startSocPct: number;
    arrivalSocPct: number;
    avgConsumptionKwh100: number;
    totalEnergyConsumedKwh: number;
    totalEnergyChargedKwh: number;
    estimatedChargingCostEur: number;
    reachableWithoutCharging: boolean;
  };
  energyBreakdown: EnergyBreakdown;
  weather: WeatherSummary;
  warnings: string[];
  diagnostics?: RoutePlanDiagnostics;
  computedAt: string;
}

export interface LiveSocConfig {
  provider: 'none' | 'homeassistant' | 'evcc' | 'webhook';
  haUrl: string;
  haToken: string;
  haSocEntity: string;
  haChargingEntity: string;
  haLocationEntity: string;
  evccUrl: string;
  evccVehicleName: string;
  webhookSecret: string;
}

export interface LiveSocReading {
  socPct: number;
  isCharging?: boolean;
  rangeKm?: number;
  batteryTempC?: number;
  chargingPowerKw?: number;
  ambientTempC?: number;
  odometerKm?: number;
  speedKmh?: number;
  lat?: number;
  lng?: number;
  updatedAt: string;
  source: string;
}
