import { matchNetworkId } from '../../shared/networks';
import {
  calculateBearingDeg,
  calculateHeadwindKmh,
  haversineDistanceM,
} from '../../shared/physics';
import type { RouteSample } from '../../shared/optimizer';
import type {
  ChargerStation,
  LatLng,
  NearbyAmenities,
  TripOptions,
  WeatherSummary,
} from '../../shared/types';
import type { SelectedPlace } from './places';

export interface DemoPlace extends SelectedPlace {
  id: string;
  country: string;
  address: string;
  aliases?: string[];
}

export interface CorridorControlPoint {
  lat: number;
  lng: number;
  elevationM: number;
  speedKmh: number;
}

export interface DemoStationSeed {
  id: string;
  name: string;
  operator: string;
  lat: number;
  lng: number;
  address: string;
  maxPowerKw: number;
  stallCount: number;
  availableStalls: number;
  occupiedStalls: number;
  pullThrough?: boolean;
  amenities: NearbyAmenities;
  adHocEurPerKwh?: number;
}

export interface DemoCorridor {
  id: string;
  badge: string;
  titleDe: string;
  titleEn: string;
  subtitleDe: string;
  subtitleEn: string;
  origin: DemoPlace;
  destination: DemoPlace;
  /** Real driving distance in km (used to scale chord interpolation to real road km). */
  roadDistanceKm: number;
  /** Representative live ambient weather for realtime mode. */
  liveTempC: number;
  liveWindKmh: number;
  liveWindFromDeg: number;
  controlPoints: CorridorControlPoint[];
  stations: DemoStationSeed[];
  destinationChargers: Array<{
    id: string;
    name: string;
    operator: string;
    lat: number;
    lng: number;
    address: string;
    maxPowerKw: number;
    connectorTypes: string[];
    stallCount: number;
    distanceKm: number;
  }>;
}

export const DEMO_PLACES: DemoPlace[] = [
  {
    id: 'demo-graz',
    label: 'Graz',
    lat: 47.0707,
    lng: 15.4395,
    country: 'AT',
    address: 'Graz, Steiermark, Österreich',
  },
  {
    id: 'demo-siena',
    label: 'Siena',
    lat: 43.3188,
    lng: 11.3308,
    country: 'IT',
    address: 'Siena, Toskana, Italien',
    aliases: ['toskana', 'tuscany'],
  },
  {
    id: 'demo-munich',
    label: 'München',
    lat: 48.1351,
    lng: 11.582,
    country: 'DE',
    address: 'München, Bayern, Deutschland',
    aliases: ['munich', 'muenchen'],
  },
  {
    id: 'demo-garda',
    label: 'Riva del Garda',
    lat: 45.8858,
    lng: 10.8412,
    country: 'IT',
    address: 'Riva del Garda, Gardasee, Italien',
    aliases: ['gardasee', 'lake garda', 'garda'],
  },
  {
    id: 'demo-vienna',
    label: 'Wien',
    lat: 48.2082,
    lng: 16.3738,
    country: 'AT',
    address: 'Wien, Österreich',
    aliases: ['vienna'],
  },
  {
    id: 'demo-salzburg',
    label: 'Salzburg',
    lat: 47.8095,
    lng: 13.055,
    country: 'AT',
    address: 'Salzburg, Österreich',
  },
  {
    id: 'demo-hamburg',
    label: 'Hamburg',
    lat: 53.5511,
    lng: 9.9937,
    country: 'DE',
    address: 'Hamburg, Deutschland',
  },
  {
    id: 'demo-zurich',
    label: 'Zürich',
    lat: 47.3769,
    lng: 8.5417,
    country: 'CH',
    address: 'Zürich, Schweiz',
    aliases: ['zurich', 'zuerich'],
  },
  {
    id: 'demo-innsbruck',
    label: 'Innsbruck',
    lat: 47.2692,
    lng: 11.4041,
    country: 'AT',
    address: 'Innsbruck, Tirol, Österreich',
  },
  {
    id: 'demo-bozen',
    label: 'Bozen',
    lat: 46.4983,
    lng: 11.3548,
    country: 'IT',
    address: 'Bozen / Bolzano, Südtirol, Italien',
    aliases: ['bolzano', 'suedtirol', 'south tyrol'],
  },
  {
    id: 'demo-villach',
    label: 'Villach',
    lat: 46.6111,
    lng: 13.8558,
    country: 'AT',
    address: 'Villach, Kärnten, Österreich',
  },
  {
    id: 'demo-klagenfurt',
    label: 'Klagenfurt',
    lat: 46.6247,
    lng: 14.3053,
    country: 'AT',
    address: 'Klagenfurt am Wörthersee, Österreich',
  },
  {
    id: 'demo-linz',
    label: 'Linz',
    lat: 48.3069,
    lng: 14.2858,
    country: 'AT',
    address: 'Linz, Oberösterreich, Österreich',
  },
  {
    id: 'demo-bologna',
    label: 'Bologna',
    lat: 44.4949,
    lng: 11.3426,
    country: 'IT',
    address: 'Bologna, Emilia-Romagna, Italien',
  },
  {
    id: 'demo-florence',
    label: 'Florenz',
    lat: 43.7696,
    lng: 11.2558,
    country: 'IT',
    address: 'Firenze, Toskana, Italien',
    aliases: ['firenze', 'florence'],
  },
  {
    id: 'demo-venice',
    label: 'Venedig',
    lat: 45.4408,
    lng: 12.3155,
    country: 'IT',
    address: 'Venezia, Venetien, Italien',
    aliases: ['venice', 'venezia'],
  },
  {
    id: 'demo-milan',
    label: 'Mailand',
    lat: 45.4642,
    lng: 9.19,
    country: 'IT',
    address: 'Milano, Lombardei, Italien',
    aliases: ['milan', 'milano'],
  },
  {
    id: 'demo-frankfurt',
    label: 'Frankfurt am Main',
    lat: 50.1109,
    lng: 8.6821,
    country: 'DE',
    address: 'Frankfurt am Main, Hessen, Deutschland',
  },
  {
    id: 'demo-stuttgart',
    label: 'Stuttgart',
    lat: 48.7758,
    lng: 9.1829,
    country: 'DE',
    address: 'Stuttgart, Baden-Württemberg, Deutschland',
  },
  {
    id: 'demo-berlin',
    label: 'Berlin',
    lat: 52.52,
    lng: 13.405,
    country: 'DE',
    address: 'Berlin, Deutschland',
  },
  {
    id: 'demo-basel',
    label: 'Basel',
    lat: 47.5596,
    lng: 7.5886,
    country: 'CH',
    address: 'Basel, Schweiz',
  },
  {
    id: 'demo-ljubljana',
    label: 'Ljubljana',
    lat: 46.0569,
    lng: 14.5058,
    country: 'SI',
    address: 'Ljubljana, Slowenien',
    aliases: ['laibach'],
  },
  {
    id: 'demo-trieste',
    label: 'Triest',
    lat: 45.6495,
    lng: 13.7768,
    country: 'IT',
    address: 'Trieste, Friaul, Italien',
    aliases: ['trieste'],
  },
];

const PLACE_BY_ID = new Map(DEMO_PLACES.map((p) => [p.id, p]));

const HIGHWAY_HUB_AMENITIES: NearbyAmenities = {
  restroom: true,
  restaurant: true,
  cafe: true,
  fastFood: false,
  supermarket: false,
  shelter: true,
  open24_7: true,
  lit: true,
  highlights: ['24/7', 'WC', 'Café', 'Restaurant'],
};

const QUICK_STOP_AMENITIES: NearbyAmenities = {
  restroom: true,
  restaurant: false,
  cafe: true,
  fastFood: true,
  supermarket: true,
  shelter: true,
  open24_7: true,
  lit: true,
  highlights: ['24/7', 'WC', 'Supermarkt', 'Café'],
};

export const DEMO_CORRIDORS: DemoCorridor[] = [
  {
    id: 'graz-siena',
    badge: '🚴',
    titleDe: 'Graz → Siena',
    titleEn: 'Graz → Siena',
    subtitleDe: '741 km • Toskana & Alpen',
    subtitleEn: '741 km • Tuscany & Alps',
    origin: PLACE_BY_ID.get('demo-graz')!,
    destination: PLACE_BY_ID.get('demo-siena')!,
    roadDistanceKm: 741,
    liveTempC: 14,
    liveWindKmh: 12,
    liveWindFromDeg: 215,
    controlPoints: [
      { lat: 47.0707, lng: 15.4395, elevationM: 353, speedKmh: 85 },
      { lat: 46.972, lng: 15.055, elevationM: 965, speedKmh: 118 }, // Packsattel
      { lat: 46.818, lng: 14.842, elevationM: 580, speedKmh: 122 }, // Wolfsberg
      { lat: 46.632, lng: 14.315, elevationM: 446, speedKmh: 124 }, // Klagenfurt
      { lat: 46.609, lng: 13.855, elevationM: 501, speedKmh: 122 }, // Villach
      { lat: 46.506, lng: 13.575, elevationM: 754, speedKmh: 115 }, // Tarvisio pass
      { lat: 46.284, lng: 13.135, elevationM: 295, speedKmh: 125 }, // Carnia
      { lat: 46.065, lng: 13.21, elevationM: 110, speedKmh: 128 }, // Udine
      { lat: 45.79, lng: 13.095, elevationM: 18, speedKmh: 128 }, // Palmanova
      { lat: 45.515, lng: 12.24, elevationM: 9, speedKmh: 122 }, // Mestre / Venice
      { lat: 45.398, lng: 11.88, elevationM: 14, speedKmh: 126 }, // Padova
      { lat: 44.84, lng: 11.615, elevationM: 11, speedKmh: 128 }, // Ferrara
      { lat: 44.505, lng: 11.355, elevationM: 54, speedKmh: 118 }, // Bologna
      { lat: 44.142, lng: 11.215, elevationM: 726, speedKmh: 110 }, // Apennine crest
      { lat: 43.775, lng: 11.22, elevationM: 65, speedKmh: 108 }, // Firenze
      { lat: 43.3188, lng: 11.3308, elevationM: 322, speedKmh: 82 }, // Siena
    ],
    stations: [
      {
        id: 'demo-tt-twimberg',
        name: 'IONITY Twimberg A2',
        operator: 'IONITY',
        lat: 46.893,
        lng: 14.872,
        address: 'A2 Süd Autobahn, 9462 Bad St. Leonhard, AT',
        maxPowerKw: 350,
        stallCount: 6,
        availableStalls: 5,
        occupiedStalls: 1,
        amenities: HIGHWAY_HUB_AMENITIES,
        adHocEurPerKwh: 0.69,
      },
      {
        id: 'demo-tt-villach-ionity',
        name: 'SMATRICS EnBW Villach A2',
        operator: 'SMATRICS',
        lat: 46.609,
        lng: 13.861,
        address: 'A2 Knoten Villach, 9500 Villach, AT',
        maxPowerKw: 300,
        stallCount: 4,
        availableStalls: 2,
        occupiedStalls: 2,
        amenities: HIGHWAY_HUB_AMENITIES,
        adHocEurPerKwh: 0.59,
      },
      {
        id: 'demo-tt-electra-villach',
        name: 'Electra Villach Süd (300 kW)',
        operator: 'Electra',
        lat: 46.592,
        lng: 13.839,
        address: 'Maria-Gailer-Str., 9500 Villach, AT',
        maxPowerKw: 300,
        stallCount: 6,
        availableStalls: 5,
        occupiedStalls: 1,
        pullThrough: true,
        amenities: QUICK_STOP_AMENITIES,
        adHocEurPerKwh: 0.54,
      },
      {
        id: 'demo-tt-udine-ewiva',
        name: 'Ewiva Udine Nord A23',
        operator: 'Ewiva',
        lat: 46.095,
        lng: 13.218,
        address: 'Viale Tricesimo, 33100 Udine, IT',
        maxPowerKw: 300,
        stallCount: 6,
        availableStalls: 4,
        occupiedStalls: 2,
        amenities: QUICK_STOP_AMENITIES,
        adHocEurPerKwh: 0.65,
      },
      {
        id: 'demo-tt-palmanova-tesla',
        name: 'Tesla Supercharger Palmanova',
        operator: 'Tesla Supercharger',
        lat: 45.882,
        lng: 13.305,
        address: 'Palmanova Outlet, 33041 Aiello del Friuli, IT',
        maxPowerKw: 250,
        stallCount: 16,
        availableStalls: 13,
        occupiedStalls: 3,
        amenities: HIGHWAY_HUB_AMENITIES,
        adHocEurPerKwh: 0.49,
      },
      {
        id: 'demo-tt-mestre-freetox',
        name: 'Free To X Arino Est A4',
        operator: 'Free To X',
        lat: 45.458,
        lng: 12.065,
        address: 'Autostrada A4, 30031 Dolo VE, IT',
        maxPowerKw: 300,
        stallCount: 8,
        availableStalls: 6,
        occupiedStalls: 2,
        pullThrough: true,
        amenities: HIGHWAY_HUB_AMENITIES,
        adHocEurPerKwh: 0.69,
      },
      {
        id: 'demo-tt-ferrara-ionity',
        name: 'IONITY Ferrara Nord A13',
        operator: 'IONITY',
        lat: 44.868,
        lng: 11.588,
        address: 'Via Eridano, 44122 Ferrara, IT',
        maxPowerKw: 350,
        stallCount: 6,
        availableStalls: 5,
        occupiedStalls: 1,
        amenities: HIGHWAY_HUB_AMENITIES,
        adHocEurPerKwh: 0.69,
      },
      {
        id: 'demo-tt-bologna-freetox',
        name: 'Free To X Cantagallo A1',
        operator: 'Free To X',
        lat: 44.455,
        lng: 11.275,
        address: 'Autostrada A1, 40033 Casalecchio di Reno, IT',
        maxPowerKw: 300,
        stallCount: 8,
        availableStalls: 5,
        occupiedStalls: 3,
        pullThrough: true,
        amenities: HIGHWAY_HUB_AMENITIES,
        adHocEurPerKwh: 0.69,
      },
      {
        id: 'demo-tt-firenze-ionity',
        name: 'IONITY Firenze Sud A1',
        operator: 'IONITY',
        lat: 43.742,
        lng: 11.318,
        address: 'Autostrada A1, 50012 Bagno a Ripoli FI, IT',
        maxPowerKw: 350,
        stallCount: 6,
        availableStalls: 4,
        occupiedStalls: 2,
        amenities: HIGHWAY_HUB_AMENITIES,
        adHocEurPerKwh: 0.69,
      },
    ],
    destinationChargers: [
      {
        id: 'demo-dest-siena-1',
        name: 'Enel X Way Siena Fortezza',
        operator: 'Enel X Way',
        lat: 43.321,
        lng: 11.326,
        address: 'Viale Maccari, 53100 Siena, IT',
        maxPowerKw: 22,
        connectorTypes: ['Typ 2 AC'],
        stallCount: 4,
        distanceKm: 0.4,
      },
      {
        id: 'demo-dest-siena-2',
        name: 'Ewiva Siena Stazione HPC',
        operator: 'Ewiva',
        lat: 43.332,
        lng: 11.341,
        address: 'Piazzale Rosselli, 53100 Siena, IT',
        maxPowerKw: 150,
        connectorTypes: ['CCS', 'Typ 2'],
        stallCount: 4,
        distanceKm: 1.5,
      },
    ],
  },
  {
    id: 'munich-garda',
    badge: '⛰️',
    titleDe: 'München → Gardasee',
    titleEn: 'Munich → Lake Garda',
    subtitleDe: '388 km • Brennerpass (1.370 m)',
    subtitleEn: '388 km • Brenner Pass (1,370 m)',
    origin: PLACE_BY_ID.get('demo-munich')!,
    destination: PLACE_BY_ID.get('demo-garda')!,
    roadDistanceKm: 388,
    liveTempC: 9,
    liveWindKmh: 15,
    liveWindFromDeg: 185,
    controlPoints: [
      { lat: 48.1351, lng: 11.582, elevationM: 519, speedKmh: 90 },
      { lat: 47.855, lng: 11.88, elevationM: 580, speedKmh: 128 }, // Irschenberg
      { lat: 47.583, lng: 12.172, elevationM: 499, speedKmh: 118 }, // Kufstein
      { lat: 47.269, lng: 11.404, elevationM: 574, speedKmh: 112 }, // Innsbruck
      { lat: 47.006, lng: 11.506, elevationM: 1370, speedKmh: 102 }, // Brenner Pass summit!
      { lat: 46.896, lng: 11.432, elevationM: 948, speedKmh: 110 }, // Sterzing
      { lat: 46.715, lng: 11.656, elevationM: 560, speedKmh: 118 }, // Brixen
      { lat: 46.498, lng: 11.355, elevationM: 262, speedKmh: 122 }, // Bozen
      { lat: 46.074, lng: 11.121, elevationM: 194, speedKmh: 122 }, // Trento
      { lat: 45.8858, lng: 10.8412, elevationM: 70, speedKmh: 78 }, // Riva del Garda
    ],
    stations: [
      {
        id: 'demo-mg-irschenberg',
        name: 'EnBW Ladepark Irschenberg A8',
        operator: 'EnBW',
        lat: 47.832,
        lng: 11.912,
        address: 'A8 Ausfahrt Irschenberg, 83737 Irschenberg, DE',
        maxPowerKw: 300,
        stallCount: 12,
        availableStalls: 9,
        occupiedStalls: 3,
        pullThrough: true,
        amenities: HIGHWAY_HUB_AMENITIES,
        adHocEurPerKwh: 0.59,
      },
      {
        id: 'demo-mg-kufstein',
        name: 'IONITY Angath Nord A12',
        operator: 'IONITY',
        lat: 47.508,
        lng: 12.062,
        address: 'A12 Inntalautobahn, 6321 Angath, AT',
        maxPowerKw: 350,
        stallCount: 6,
        availableStalls: 5,
        occupiedStalls: 1,
        amenities: HIGHWAY_HUB_AMENITIES,
        adHocEurPerKwh: 0.69,
      },
      {
        id: 'demo-mg-brenner',
        name: 'IONITY Brenner Outlet A22',
        operator: 'IONITY',
        lat: 47.003,
        lng: 11.505,
        address: 'Via San Valentino 9, 39041 Brennero, IT',
        maxPowerKw: 350,
        stallCount: 6,
        availableStalls: 4,
        occupiedStalls: 2,
        amenities: QUICK_STOP_AMENITIES,
        adHocEurPerKwh: 0.69,
      },
      {
        id: 'demo-mg-brixen',
        name: 'Alperia Neogy Brixen A22',
        operator: 'Alperia',
        lat: 46.72,
        lng: 11.652,
        address: 'A22 Ausfahrt Brixen, 39040 Vahrn, IT',
        maxPowerKw: 300,
        stallCount: 6,
        availableStalls: 5,
        occupiedStalls: 1,
        amenities: QUICK_STOP_AMENITIES,
        adHocEurPerKwh: 0.58,
      },
      {
        id: 'demo-mg-trento',
        name: 'IONITY Trento Nord A22',
        operator: 'IONITY',
        lat: 46.112,
        lng: 11.102,
        address: 'Via Brennero, 38121 Trento, IT',
        maxPowerKw: 350,
        stallCount: 6,
        availableStalls: 5,
        occupiedStalls: 1,
        amenities: HIGHWAY_HUB_AMENITIES,
        adHocEurPerKwh: 0.69,
      },
    ],
    destinationChargers: [
      {
        id: 'demo-dest-garda-1',
        name: 'Neogy Riva del Garda Porto',
        operator: 'Neogy',
        lat: 45.884,
        lng: 10.844,
        address: 'Viale Rovereto, 38066 Riva del Garda, IT',
        maxPowerKw: 22,
        connectorTypes: ['Typ 2 AC'],
        stallCount: 4,
        distanceKm: 0.3,
      },
      {
        id: 'demo-dest-garda-2',
        name: 'Ewiva Arco / Riva HPC',
        operator: 'Ewiva',
        lat: 45.898,
        lng: 10.858,
        address: 'Via S. Caterina, 38062 Arco, IT',
        maxPowerKw: 150,
        connectorTypes: ['CCS', 'Typ 2'],
        stallCount: 4,
        distanceKm: 1.8,
      },
    ],
  },
  {
    id: 'vienna-salzburg',
    badge: '⚡',
    titleDe: 'Wien → Salzburg',
    titleEn: 'Vienna → Salzburg',
    subtitleDe: '298 km • A1 Westautobahn',
    subtitleEn: '298 km • A1 Motorway',
    origin: PLACE_BY_ID.get('demo-vienna')!,
    destination: PLACE_BY_ID.get('demo-salzburg')!,
    roadDistanceKm: 298,
    liveTempC: 16,
    liveWindKmh: 18,
    liveWindFromDeg: 270,
    controlPoints: [
      { lat: 48.2082, lng: 16.3738, elevationM: 171, speedKmh: 85 },
      { lat: 48.194, lng: 15.632, elevationM: 267, speedKmh: 128 }, // St. Pölten
      { lat: 48.215, lng: 15.115, elevationM: 235, speedKmh: 128 }, // Ybbs
      { lat: 48.128, lng: 14.87, elevationM: 285, speedKmh: 128 }, // Amstetten
      { lat: 48.205, lng: 14.235, elevationM: 298, speedKmh: 124 }, // Ansfelden / Linz
      { lat: 47.992, lng: 13.79, elevationM: 435, speedKmh: 126 }, // Regau
      { lat: 47.856, lng: 13.348, elevationM: 493, speedKmh: 124 }, // Mondsee
      { lat: 47.8095, lng: 13.055, elevationM: 424, speedKmh: 85 }, // Salzburg
    ],
    stations: [
      {
        id: 'demo-vs-stpoelten',
        name: 'IONITY St. Pölten Süd A1',
        operator: 'IONITY',
        lat: 48.182,
        lng: 15.621,
        address: 'A1 Westautobahn, 3100 St. Pölten, AT',
        maxPowerKw: 350,
        stallCount: 6,
        availableStalls: 5,
        occupiedStalls: 1,
        amenities: HIGHWAY_HUB_AMENITIES,
        adHocEurPerKwh: 0.69,
      },
      {
        id: 'demo-vs-strengberg',
        name: 'SMATRICS EnBW Strengberg A1',
        operator: 'SMATRICS',
        lat: 48.144,
        lng: 14.648,
        address: 'Raststation Strengberg A1, 3314 Strengberg, AT',
        maxPowerKw: 300,
        stallCount: 8,
        availableStalls: 6,
        occupiedStalls: 2,
        pullThrough: true,
        amenities: HIGHWAY_HUB_AMENITIES,
        adHocEurPerKwh: 0.59,
      },
      {
        id: 'demo-vs-ansfelden',
        name: 'OMV eMotion Ansfelden Süd A1',
        operator: 'OMV eMotion',
        lat: 48.208,
        lng: 14.289,
        address: 'Raststation Ansfelden, 4052 Ansfelden, AT',
        maxPowerKw: 300,
        stallCount: 6,
        availableStalls: 4,
        occupiedStalls: 2,
        amenities: HIGHWAY_HUB_AMENITIES,
        adHocEurPerKwh: 0.55,
      },
      {
        id: 'demo-vs-mondsee',
        name: 'IONITY Mondsee A1',
        operator: 'IONITY',
        lat: 47.857,
        lng: 13.346,
        address: 'Raststation Mondsee A1, 5310 Mondsee, AT',
        maxPowerKw: 350,
        stallCount: 8,
        availableStalls: 7,
        occupiedStalls: 1,
        pullThrough: true,
        amenities: HIGHWAY_HUB_AMENITIES,
        adHocEurPerKwh: 0.69,
      },
    ],
    destinationChargers: [
      {
        id: 'demo-dest-sbg-1',
        name: 'Salzburg AG Mirabellgarage',
        operator: 'Salzburg AG',
        lat: 47.806,
        lng: 13.044,
        address: 'Mirabellplatz, 5020 Salzburg, AT',
        maxPowerKw: 11,
        connectorTypes: ['Typ 2 AC'],
        stallCount: 6,
        distanceKm: 0.5,
      },
      {
        id: 'demo-dest-sbg-2',
        name: 'SMATRICS Salzburg Nord HPC',
        operator: 'SMATRICS',
        lat: 47.826,
        lng: 13.048,
        address: 'Vogelweiderstraße, 5020 Salzburg, AT',
        maxPowerKw: 150,
        connectorTypes: ['CCS', 'Typ 2'],
        stallCount: 4,
        distanceKm: 1.9,
      },
    ],
  },
  {
    id: 'hamburg-zurich',
    badge: '🛣️',
    titleDe: 'Hamburg → Zürich',
    titleEn: 'Hamburg → Zurich',
    subtitleDe: '862 km • A7 / A5 Langstrecke',
    subtitleEn: '862 km • A7 / A5 Long-Haul',
    origin: PLACE_BY_ID.get('demo-hamburg')!,
    destination: PLACE_BY_ID.get('demo-zurich')!,
    roadDistanceKm: 862,
    liveTempC: 11,
    liveWindKmh: 20,
    liveWindFromDeg: 240,
    controlPoints: [
      { lat: 53.5511, lng: 9.9937, elevationM: 12, speedKmh: 90 },
      { lat: 52.385, lng: 9.81, elevationM: 62, speedKmh: 128 }, // Hannover
      { lat: 51.312, lng: 9.52, elevationM: 325, speedKmh: 124 }, // Kassel hills
      { lat: 50.562, lng: 9.675, elevationM: 380, speedKmh: 126 }, // Fulda
      { lat: 50.095, lng: 8.69, elevationM: 112, speedKmh: 122 }, // Frankfurt
      { lat: 49.01, lng: 8.43, elevationM: 118, speedKmh: 128 }, // Karlsruhe
      { lat: 48.01, lng: 7.78, elevationM: 240, speedKmh: 128 }, // Freiburg
      { lat: 47.56, lng: 7.59, elevationM: 270, speedKmh: 115 }, // Basel
      { lat: 47.3769, lng: 8.5417, elevationM: 408, speedKmh: 92 }, // Zürich
    ],
    stations: [
      {
        id: 'demo-hz-bispingen',
        name: 'Fastned Bispingen A7',
        operator: 'Fastned',
        lat: 53.082,
        lng: 9.985,
        address: 'A7 Ausfahrt Bispingen, 29646 Bispingen, DE',
        maxPowerKw: 400,
        stallCount: 12,
        availableStalls: 10,
        occupiedStalls: 2,
        pullThrough: true,
        amenities: HIGHWAY_HUB_AMENITIES,
        adHocEurPerKwh: 0.69,
      },
      {
        id: 'demo-hz-hannover',
        name: 'EnBW Ladepark Hannover-Wülferode A7',
        operator: 'EnBW',
        lat: 52.312,
        lng: 9.845,
        address: 'A7 Rastanlage Wülferode, 30539 Hannover, DE',
        maxPowerKw: 300,
        stallCount: 16,
        availableStalls: 12,
        occupiedStalls: 4,
        pullThrough: true,
        amenities: HIGHWAY_HUB_AMENITIES,
        adHocEurPerKwh: 0.59,
      },
      {
        id: 'demo-hz-kassel',
        name: 'IONITY Kassel Lohfeldener Rüssel A7',
        operator: 'IONITY',
        lat: 51.271,
        lng: 9.538,
        address: 'A7 Ausfahrt Kassel-Ost, 34253 Lohfelden, DE',
        maxPowerKw: 350,
        stallCount: 12,
        availableStalls: 9,
        occupiedStalls: 3,
        amenities: HIGHWAY_HUB_AMENITIES,
        adHocEurPerKwh: 0.69,
      },
      {
        id: 'demo-hz-alsfeld',
        name: 'Aral pulse Alsfeld A5',
        operator: 'Aral pulse',
        lat: 50.742,
        lng: 9.265,
        address: 'A5 Ausfahrt Alsfeld-Ost, 36304 Alsfeld, DE',
        maxPowerKw: 300,
        stallCount: 8,
        availableStalls: 6,
        occupiedStalls: 2,
        amenities: QUICK_STOP_AMENITIES,
        adHocEurPerKwh: 0.61,
      },
      {
        id: 'demo-hz-frankfurt',
        name: 'EnBW Ladepark Weiterstadt A5',
        operator: 'EnBW',
        lat: 49.904,
        lng: 8.598,
        address: 'A5 Weiterstadt, 64331 Weiterstadt, DE',
        maxPowerKw: 300,
        stallCount: 16,
        availableStalls: 13,
        occupiedStalls: 3,
        pullThrough: true,
        amenities: HIGHWAY_HUB_AMENITIES,
        adHocEurPerKwh: 0.59,
      },
      {
        id: 'demo-hz-bruchsal',
        name: 'IONITY Bruchsal West A5',
        operator: 'IONITY',
        lat: 49.146,
        lng: 8.545,
        address: 'A5 Raststätte Bruchsal, 76646 Bruchsal, DE',
        maxPowerKw: 350,
        stallCount: 8,
        availableStalls: 6,
        occupiedStalls: 2,
        amenities: HIGHWAY_HUB_AMENITIES,
        adHocEurPerKwh: 0.69,
      },
      {
        id: 'demo-hz-freiburg',
        name: 'Fastned Herbolzheim A5',
        operator: 'Fastned',
        lat: 48.218,
        lng: 7.756,
        address: 'A5 Ausfahrt Herbolzheim, 79336 Herbolzheim, DE',
        maxPowerKw: 400,
        stallCount: 10,
        availableStalls: 8,
        occupiedStalls: 2,
        pullThrough: true,
        amenities: HIGHWAY_HUB_AMENITIES,
        adHocEurPerKwh: 0.69,
      },
      {
        id: 'demo-hz-pratteln',
        name: 'IONITY Pratteln A2/A3',
        operator: 'IONITY',
        lat: 47.526,
        lng: 7.702,
        address: 'Autobahnraststätte Pratteln, 4133 Pratteln, CH',
        maxPowerKw: 350,
        stallCount: 8,
        availableStalls: 6,
        occupiedStalls: 2,
        amenities: HIGHWAY_HUB_AMENITIES,
        adHocEurPerKwh: 0.72,
      },
    ],
    destinationChargers: [
      {
        id: 'demo-dest-zrh-1',
        name: 'ewz Zürich Parkhaus Urania',
        operator: 'ewz',
        lat: 47.374,
        lng: 8.54,
        address: 'Uraniastrasse 3, 8001 Zürich, CH',
        maxPowerKw: 22,
        connectorTypes: ['Typ 2 AC'],
        stallCount: 8,
        distanceKm: 0.3,
      },
      {
        id: 'demo-dest-zrh-2',
        name: 'Fastned Zürich Affoltern HPC',
        operator: 'Fastned',
        lat: 47.419,
        lng: 8.508,
        address: 'Wehntalerstrasse, 8046 Zürich, CH',
        maxPowerKw: 300,
        connectorTypes: ['CCS', 'Typ 2'],
        stallCount: 6,
        distanceKm: 4.8,
      },
    ],
  },
];

function coordsNear(a: LatLng, b: LatLng, maxKm = 25): boolean {
  return haversineDistanceM(a, b) / 1000 <= maxKm;
}

export function matchDemoCorridor(
  origin: LatLng,
  destination: LatLng,
): { corridor: DemoCorridor; reversed: boolean } | null {
  for (const corridor of DEMO_CORRIDORS) {
    if (coordsNear(origin, corridor.origin) && coordsNear(destination, corridor.destination)) {
      return { corridor, reversed: false };
    }
    if (coordsNear(origin, corridor.destination) && coordsNear(destination, corridor.origin)) {
      return { corridor, reversed: true };
    }
  }
  return null;
}

function interpolateCorridor(
  controlPoints: CorridorControlPoint[],
  targetRoadDistanceKm: number,
  stepKm = 8,
): {
  points: Array<{
    lat: number;
    lng: number;
    distanceKm: number;
    elevationM: number;
    speedKmh: number;
  }>;
  geometry: [number, number][];
} {
  const segChords: number[] = [];
  let totalChordKm = 0;
  for (let i = 0; i < controlPoints.length - 1; i++) {
    const km = Math.max(0.5, haversineDistanceM(controlPoints[i], controlPoints[i + 1]) / 1000);
    segChords.push(km);
    totalChordKm += km;
  }
  const roadScale = totalChordKm > 0 ? targetRoadDistanceKm / totalChordKm : 1;

  const points: Array<{
    lat: number;
    lng: number;
    distanceKm: number;
    elevationM: number;
    speedKmh: number;
  }> = [];
  const geometry: [number, number][] = [];
  let cumKm = 0;

  for (let i = 0; i < controlPoints.length - 1; i++) {
    const a = controlPoints[i];
    const b = controlPoints[i + 1];
    const segKm = segChords[i] * roadScale;
    const steps = Math.max(2, Math.ceil(segKm / stepKm));
    for (let s = 0; s < steps; s++) {
      if (i > 0 && s === 0) continue;
      const t = s / steps;
      const lat = a.lat + (b.lat - a.lat) * t;
      const lng = a.lng + (b.lng - a.lng) * t;
      const elevationM = Math.round(a.elevationM + (b.elevationM - a.elevationM) * t);
      const speedKmh = Math.round(a.speedKmh + (b.speedKmh - a.speedKmh) * t);
      const distanceKm = Number((cumKm + segKm * t).toFixed(2));
      points.push({ lat, lng, distanceKm, elevationM, speedKmh });
      geometry.push([Number(lng.toFixed(5)), Number(lat.toFixed(5))]);
    }
    cumKm += segKm;
  }

  const last = controlPoints[controlPoints.length - 1];
  points.push({
    lat: last.lat,
    lng: last.lng,
    distanceKm: Number(targetRoadDistanceKm.toFixed(2)),
    elevationM: last.elevationM,
    speedKmh: last.speedKmh,
  });
  geometry.push([Number(last.lng.toFixed(5)), Number(last.lat.toFixed(5))]);

  return { points, geometry };
}

function projectToDemoRoute(
  pt: LatLng,
  routePoints: Array<{ lat: number; lng: number; distanceKm: number }>,
): { routeKm: number; distanceFromRouteKm: number } {
  let bestDistM = Infinity;
  let bestKm = 0;
  for (const rp of routePoints) {
    const d = haversineDistanceM(pt, rp);
    if (d < bestDistM) {
      bestDistM = d;
      bestKm = rp.distanceKm;
    }
  }
  return {
    routeKm: Number(bestKm.toFixed(1)),
    distanceFromRouteKm: Number(Math.min(0.8, Math.max(0.2, bestDistM / 1000)).toFixed(2)),
  };
}

export function buildDemoRouteGeometry(
  origin: LatLng,
  destination: LatLng,
  waypoints: LatLng[],
  options: TripOptions,
  departureMs: number,
  speedScale = 1,
): {
  samples: RouteSample[];
  geometry: [number, number][];
  chargers: ChargerStation[];
  weather: WeatherSummary;
  travelTimeMin: number;
  corridorMatched: boolean;
} {
  const matched = waypoints.length === 0 ? matchDemoCorridor(origin, destination) : null;
  let controlPoints: CorridorControlPoint[];
  let roadDistanceKm: number;
  let liveTempC = 14;
  let liveWindKmh = 10;
  let liveWindFromDeg = 230;
  let rawStations: DemoStationSeed[] = [];

  if (matched) {
    const { corridor, reversed } = matched;
    controlPoints = reversed ? [...corridor.controlPoints].reverse() : corridor.controlPoints;
    roadDistanceKm = corridor.roadDistanceKm;
    liveTempC = corridor.liveTempC;
    liveWindKmh = corridor.liveWindKmh;
    liveWindFromDeg = corridor.liveWindFromDeg;
    rawStations = corridor.stations;
  } else {
    // Synthesize a clean realistic corridor between any chosen origin, waypoints, and destination.
    const chain = [origin, ...waypoints, destination];
    controlPoints = [];
    let chordSumKm = 0;
    for (let i = 0; i < chain.length - 1; i++) {
      const a = chain[i];
      const b = chain[i + 1];
      const legKm = Math.max(5, haversineDistanceM(a, b) / 1000);
      chordSumKm += legKm;
      const steps = Math.max(2, Math.min(12, Math.ceil(legKm / 55)));
      for (let s = 0; s < steps; s++) {
        if (i > 0 && s === 0) continue;
        const t = s / steps;
        const lat = a.lat + (b.lat - a.lat) * t;
        const lng = a.lng + (b.lng - a.lng) * t;
        // Gentle terrain wave (higher in Alpine latitude band 46..47.5° N)
        const alpineBump = lat >= 46.0 && lat <= 47.6 ? Math.round(420 * Math.sin(Math.PI * t)) : 0;
        const elevationM = Math.round(220 + 140 * Math.sin(Math.PI * t) + alpineBump);
        controlPoints.push({
          lat,
          lng,
          elevationM,
          speedKmh: s === 0 ? 85 : 122,
        });
      }
    }
    const end = chain[chain.length - 1];
    controlPoints.push({ lat: end.lat, lng: end.lng, elevationM: 260, speedKmh: 85 });
    roadDistanceKm = Math.max(10, Number((chordSumKm * 1.18).toFixed(1)));
  }

  // Round trip mirrors the outbound control points back to origin
  if (options.roundTrip) {
    const returnPts = [...controlPoints].reverse().slice(1);
    controlPoints = [...controlPoints, ...returnPts];
    roadDistanceKm = Number((roadDistanceKm * 2).toFixed(1));
  }

  const scenic = options.routeOptimizationGoal === 'scenic';
  const effectiveRoadKm = scenic ? Number((roadDistanceKm * 1.07).toFixed(1)) : roadDistanceKm;
  const { points, geometry } = interpolateCorridor(controlPoints, effectiveRoadKm);

  const weatherMode = options.weatherMode ?? (options.useLiveWeather ? 'realtime' : 'manual');
  const SEASONAL_TEMP_BY_MONTH = [0, 2, 7, 12, 16, 20, 22, 22, 17, 11, 5, 1];
  const seasonalTempC = SEASONAL_TEMP_BY_MONTH[new Date(departureMs).getMonth()] ?? 12;

  let tempSum = 0;
  let minTempC = Infinity;
  let maxTempC = -Infinity;
  let headwindSum = 0;
  let maxWindKmh = 0;

  const samples: RouteSample[] = points.map((pt, i) => {
    const nextPt = points[Math.min(points.length - 1, i + 1)];
    const prevPt = points[Math.max(0, i - 1)];
    const bearingDeg =
      i < points.length - 1 ? calculateBearingDeg(pt, nextPt) : calculateBearingDeg(prevPt, pt);

    // Realistic altitude lapse rate (-0.5 °C per 100 m above 350 m) in realtime mode
    const altitudeCooling =
      weatherMode === 'realtime' ? Math.max(0, (pt.elevationM - 350) / 100) * 0.55 : 0;
    const tempC = Number(
      (weatherMode === 'realtime'
        ? liveTempC - altitudeCooling
        : weatherMode === 'seasonal'
          ? seasonalTempC
          : options.manualTempC
      ).toFixed(1),
    );
    const windSpeedKmh =
      weatherMode === 'realtime'
        ? liveWindKmh
        : weatherMode === 'seasonal'
          ? 8
          : options.manualHeadwindMode === 'calm'
            ? 0
            : options.manualWindKmh;
    const headwindKmh =
      weatherMode === 'realtime'
        ? calculateHeadwindKmh(bearingDeg, liveWindKmh, liveWindFromDeg)
        : weatherMode === 'seasonal'
          ? 4
          : options.manualHeadwindMode === 'headwind'
            ? options.manualWindKmh
            : options.manualHeadwindMode === 'tailwind'
              ? -options.manualWindKmh
              : 0;

    tempSum += tempC;
    if (tempC < minTempC) minTempC = tempC;
    if (tempC > maxTempC) maxTempC = tempC;
    headwindSum += headwindKmh;
    if (windSpeedKmh > maxWindKmh) maxWindKmh = windSpeedKmh;

    const baseSpeed = scenic ? Math.min(pt.speedKmh, 94) : pt.speedKmh;
    return {
      lat: pt.lat,
      lng: pt.lng,
      distanceKm: pt.distanceKm,
      elevationM: pt.elevationM,
      speedKmh: Math.max(50, Math.round(baseSpeed * speedScale)),
      tempC,
      headwindKmh: Number(headwindKmh.toFixed(1)),
      precipitationMm: 0,
    };
  });

  // Build charger pool from curated stations (or synthesize hubs every ~95 km on custom routes)
  let chargers: ChargerStation[];
  const nowIso = new Date().toISOString();
  if (rawStations.length > 0) {
    const outboundPoints = options.roundTrip
      ? points.slice(0, Math.ceil(points.length / 2))
      : points;
    chargers = rawStations.map((s) => {
      const proj = projectToDemoRoute(s, outboundPoints);
      return {
        id: s.id,
        name: s.name,
        operator: s.operator,
        networkId: matchNetworkId(`${s.operator} ${s.name}`),
        lat: s.lat,
        lng: s.lng,
        address: s.address,
        maxPowerKw: s.maxPowerKw,
        connectorTypes: ['CCS'],
        stallCount: s.stallCount,
        distanceFromRouteKm: proj.distanceFromRouteKm,
        routeKm: proj.routeKm,
        source: 'tomtom',
        pullThrough: s.pullThrough,
        amenitiesText: s.amenities.highlights.join(' • '),
        availability: {
          total: s.stallCount,
          available: s.availableStalls,
          occupied: s.occupiedStalls,
          outOfService: 0,
          unknown: 0,
          updatedAt: nowIso,
        },
      };
    });
  } else {
    const operators = [
      { name: 'IONITY', kw: 350, stalls: 6, adHoc: 0.69, pullThrough: false },
      { name: 'EnBW', kw: 300, stalls: 8, adHoc: 0.59, pullThrough: true },
      { name: 'Fastned', kw: 300, stalls: 8, adHoc: 0.69, pullThrough: true },
      { name: 'SMATRICS', kw: 300, stalls: 6, adHoc: 0.59, pullThrough: false },
    ];
    const spacingKm = 95;
    const count = Math.max(1, Math.floor((effectiveRoadKm - 55) / spacingKm));
    chargers = [];
    for (let i = 1; i <= count; i++) {
      const targetKm = i * spacingKm;
      const pt = points.find((p) => p.distanceKm >= targetKm);
      if (!pt) continue;
      const op = operators[(i - 1) % operators.length];
      chargers.push({
        id: `demo-synth-${i}`,
        name: `${op.name} Ladepark km ${Math.round(targetKm)}`,
        operator: op.name,
        networkId: matchNetworkId(op.name),
        lat: Number((pt.lat + 0.002).toFixed(5)),
        lng: Number((pt.lng + 0.002).toFixed(5)),
        maxPowerKw: op.kw,
        connectorTypes: ['CCS'],
        stallCount: op.stalls,
        distanceFromRouteKm: 0.4,
        routeKm: Number(pt.distanceKm.toFixed(1)),
        source: 'tomtom',
        pullThrough: op.pullThrough || undefined,
        amenitiesText: HIGHWAY_HUB_AMENITIES.highlights.join(' • '),
        availability: {
          total: op.stalls,
          available: Math.max(2, op.stalls - 2),
          occupied: 2,
          outOfService: 0,
          unknown: 0,
          updatedAt: nowIso,
        },
      });
    }
  }

  let travelTimeMin = 0;
  for (let i = 1; i < samples.length; i++) {
    const dk = Math.max(0, samples[i].distanceKm - samples[i - 1].distanceKm);
    const spd = Math.max(40, Math.min(samples[i].speedKmh, options.maxHighwaySpeedKmh));
    travelTimeMin += (dk / spd) * 60;
  }

  const n = Math.max(1, samples.length);
  const weather: WeatherSummary = {
    source: weatherMode === 'realtime' ? 'open-meteo' : 'manual',
    avgTempC: Number((tempSum / n).toFixed(1)),
    minTempC: Number(minTempC.toFixed(1)),
    maxTempC: Number(maxTempC.toFixed(1)),
    avgHeadwindKmh: Number((headwindSum / n).toFixed(1)),
    maxWindKmh: Number(maxWindKmh.toFixed(1)),
    precipitationMm: 0,
  };

  return {
    samples,
    geometry,
    chargers: chargers.sort((a, b) => a.routeKm - b.routeKm),
    weather,
    travelTimeMin: Number(travelTimeMin.toFixed(1)),
    corridorMatched: Boolean(matched),
  };
}
