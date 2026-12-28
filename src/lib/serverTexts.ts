import { getLanguage } from './i18n';

/**
 * English for the texts that arrive finished from server/ and shared/. "{}" stands for any value.
 * Translating here lets a planned trip follow the language switch without planning again.
 * tests/serverTexts.test.ts fails when a German text changes in the source but not here.
 */
export const SERVER_TEXTS: Record<string, string> = {
  // Route labels
  Ziel: 'Destination',
  'Aktuelle Position': 'Current location',
  'Zwischenstopp {}': 'Waypoint {}',
  'CCS Schnelllader': 'CCS fast charger',
  '{} Schnelllader': '{} fast charger',

  // Planning
  'Auf der realen Strecke kommst du bei „{}“ mit nur ~{} % an (Ziel: ≥ {} %).':
    'On the real route you arrive at “{}” with only ~{}% (target: ≥ {}%).',
  'Ladeziel an „{}“ auf {} % angehoben (reale Strecke braucht mehr Energie als geschätzt).':
    'Charge target at “{}” raised to {}% (the real route needs more energy than estimated).',
  'Auf der realen Strecke erreichst du das Ziel mit nur ~{} % (Ziel: ≥ {} %).':
    'On the real route you reach the destination with only ~{}% (target: ≥ {}%).',
  'Ladelimit {} % liegt unter {} % und wurde für die Planung auf {} % angehoben.':
    'The charge limit of {}% is below {}% and was raised to {}% for planning.',
  'Tempo automatisch auf max. {} km/h reduziert, um das Ziel ohne Ladestopp zu erreichen.':
    'Speed automatically limited to {} km/h to reach the destination without charging.',
  'Nicht auf jedem Abschnitt wurden Lader ≥ {} kW gefunden — 50+ kW Lader eingebunden.':
    'No chargers of at least {} kW on some sections, so 50+ kW chargers are included.',
  'Knapper Streckenabschnitt: Ankunfts-SoC am Lader musste unter {}% abgesenkt werden.':
    'Tight section: the arrival charge at the charger had to go below {}%.',
  'Für diese Strecke wurden im Korridor keine durchgängigen Schnelllader gefunden. Prüfe Startladung und Ladefilter.':
    'No continuous chain of fast chargers was found for this route. Check the starting charge and the charger filters.',
  'Für mindestens eine Etappe wurden keine passenden Schnelllader gefunden. Prüfe Startladung und Ladefilter.':
    'No suitable fast chargers were found for at least one leg. Check the starting charge and charger filters.',
  '„Nur meine Ladekarten“ konnte nicht auf jedem Abschnitt eingehalten werden — Fremdnetz-Lader ergänzt.':
    '“My charging cards only” could not be satisfied on every leg — third-party chargers were included.',
  'Der Akku würde vor dem Ziel leer werden. Plane einen erreichbaren Ladestopp ein.':
    'The battery would run empty before the destination. Add a charging stop within reach.',
  'Gegenfahrbahn-Schutz: „{}“ hätte +{} km realen Umweg verursacht und wurde automatisch ersetzt.':
    'Opposite carriageway: “{}” would have been a real detour of {} km and was replaced.',
  'Kalter {}-Akku (~{} °C): Nach {} Min Fahrt noch nicht voll vorgeheizt (braucht ~{} Min) — ggf. vor Abfahrt an der Wallbox vorheizen.':
    'Cold {} battery (~{} °C): not fully preheated after {} min of driving (needs ~{} min). Preheat at the wallbox before you leave if you can.',
  'Kalter {}-Akku (~{} °C) ohne Vorkonditionierung — reduzierte DC-Ladeleistung eingeplant.':
    'Cold {} battery (~{} °C) without preconditioning, reduced DC charging power is planned.',
  'Zufahrten zu Ladestationen konnten nicht geprüft werden. Bitte neu planen.':
    'Access roads to the chargers could not be checked. Please plan again.',
  'Ausstattung der Ladestationen konnte nicht geladen werden.':
    'Amenities at the chargers could not be loaded.',
  'Keine befahrbare Route gefunden.': 'No drivable route found.',
  'TomTom lieferte keine Stationen. Andere Ladedaten wurden verwendet.':
    'TomTom returned no stations. Other charger data was used.',
  'Die Ladesuche konnte keine vollständigen Daten abrufen. Bitte erneut versuchen.':
    'The charger search could not load complete data. Please try again.',
  'Entlang der Strecke wurden keine passenden CCS-Schnelllader gefunden.':
    'No matching CCS fast chargers were found along the route.',
  'Mautstraßen meiden': 'avoid toll roads',
  'Autobahnen meiden': 'avoid motorways',
  'Fähren meiden': 'avoid ferries',
  'Scenic-Route': 'scenic route',
  'Der Routingdienst OSRM kann folgende Vorgaben nicht umsetzen: {}. Die Route wurde ohne sie berechnet.':
    'The OSRM routing service does not support: {}. The route was calculated without it.',
  'TomTom-Routing fehlgeschlagen ({}) — Fallback auf OSRM aktiv.':
    'TomTom routing failed ({}), OSRM is used instead.',
  'TomTom lieferte keine Route.': 'TomTom returned no route.',
  'OSRM konnte keine Route berechnen.': 'OSRM could not calculate a route.',
  'Hinweis: „Grenzen vermeiden“ wird nur mit aktivem TomTom-Key exakt unterstützt (OSRM ignoriert Grenzfilter).':
    'Note: “avoid borders” only works with a TomTom key (OSRM ignores it).',
  'Höhenprofil nicht verfügbar — Verbrauch ohne Steigungen berechnet. Bitte später neu planen.':
    'Elevation profile unavailable, consumption is calculated without hills. Please plan again later.',
  'Höhendaten für {} von {} Punkten fehlten und wurden interpoliert.':
    'Elevation data for {} of {} points was missing and was interpolated.',
  'Live-Wetter konnte nicht mit dem Fahrtzeitplan abgeglichen werden. Manuelle Wetterwerte wurden genutzt.':
    'Live weather could not be matched to the itinerary. Manual weather settings were used.',
  'Open-Meteo Live-Wetter war kurzzeitig nicht erreichbar — manuelle Wetterwerte wurden genutzt.':
    'Open-Meteo live weather was unavailable for a moment, manual weather values were used.',
  'Live-Wetter war nur für {} von {} Stützpunkten verfügbar — fehlende Abschnitte wurden interpoliert.':
    'Live weather was only available for {} of {} route points, missing sections were interpolated.',
  'Live-Wetter reicht maximal 16 Tage voraus — für spätere Etappen wurden die letzten verfügbaren Prognosewerte genutzt.':
    'Live weather covers at most 16 days ahead, later legs use the last available forecast values.',
  'Zeitpunkt liegt außerhalb des 16-Tage-Prognosezeitraums — manuelle Wetterwerte wurden genutzt.':
    'Trip time is outside the 16-day forecast horizon, manual weather values were used.',
  'E-Control API war kurzzeitig nicht erreichbar — Ladekarten-Tarife wurden zur Preisberechnung genutzt.':
    'The E-Control API was unavailable for a moment, charging card tariffs were used for prices.',

  // Tolls
  'A9 Gleinalmtunnel (Streckenmaut)': 'A9 Gleinalm tunnel (toll)',
  'Digitale Streckenmaut ASFINAG (ca. 11,50 € Einzelfahrt) — auf der Pyhrnautobahn nördlich von Graz.':
    'ASFINAG digital section toll (about €11.50 one way) on the A9 north of Graz.',
  'A9 Bosrucktunnel (Streckenmaut)': 'A9 Bosruck tunnel (toll)',
  'Digitale Streckenmaut ASFINAG (ca. 7,00 € Einzelfahrt) — zwischen Liezen und Spital am Pyhrn.':
    'ASFINAG digital section toll (about €7.00 one way) between Liezen and Spital am Pyhrn.',
  'A10 Tauern-/Katschbergtunnel': 'A10 Tauern/Katschberg tunnels',
  'Digitale Streckenmaut ASFINAG (ca. 14,50 €) auf der Tauernautobahn.':
    'ASFINAG digital section toll (about €14.50) on the A10.',
  'A11 Karawankentunnel': 'A11 Karawanks tunnel',
  'Streckenmaut (ca. 8,80 €) am Grenzübergang AT ↔ Slowenien.':
    'Section toll (about €8.80) at the border between Austria and Slovenia.',
  'A13 Brennerautobahn (Streckenmaut)': 'A13 Brenner motorway (toll)',
  'ASFINAG Streckenmaut (ca. 12,00 €) Richtung Italien.':
    'ASFINAG section toll (about €12.00) towards Italy.',
  'S16 Arlbergtunnel (Streckenmaut)': 'S16 Arlberg tunnel (toll)',
  'ASFINAG Streckenmaut (ca. 12,50 €) zwischen Tirol & Vorarlberg.':
    'ASFINAG section toll (about €12.50) between Tyrol and Vorarlberg.',
  'IG-L 100 km/h (E-Auto Ausnahme!)': 'IG-L 100 km/h (EV exemption)',
  'Auf A2/A9/A12 gilt oft IG-L 100 — mit grünem österreichischem E-Kennzeichen darfst du regulär 130 km/h fahren!':
    'IG-L 100 often applies on the A2/A9/A12. With green Austrian EV plates you may drive the regular 130 km/h.',
  'IG-L 100 Tirol (A12/A13)': 'IG-L 100 Tyrol (A12/A13)',
  'Mit grünem AT-E-Kennzeichen gilt die IG-L-Ausnahme (130 km/h statt 100 km/h, wo ausgeschildert).':
    'Green Austrian EV plates are exempt from IG-L (130 km/h instead of 100 km/h where signposted).',
  'AT Vignette': 'AT vignette',
  'Österreichische Autobahn-Vignette erforderlich (digital oder Klebevignette).':
    'Austrian motorway vignette required (digital or sticker).',
  'SI E-Vinjeta': 'SI e-vignette',
  'Slowenische digitale E-Vinjeta vor Grenzübertritt online (evinjeta.dars.si) lösen.':
    'Buy the Slovenian e-vignette online (evinjeta.dars.si) before crossing the border.',
  'IT Autobahnmaut': 'IT motorway toll',
  'Streckenabhängige Maut in Italien (Kreditkarte / Telepass an der Mautstelle).':
    'Distance-based toll in Italy (credit card or Telepass at the toll booth).',
  'CH E-Vignette': 'CH e-vignette',
  'Schweizer Jahres-Vignette (~44 €) auf Nationalstraßen erforderlich.':
    'Swiss annual vignette (about €44) required on national roads.',
  'HR Autobahnmaut': 'HR motorway toll',
  'Streckenabhängige Maut in Kroatien (HAC — Karte oder ENC).':
    'Distance-based toll in Croatia (HAC, card or ENC).',

  // Prices
  '{} €/kWh': '€{}/kWh',
  '{} €/Min (≈{} €/kWh)': '€{}/min (≈€{}/kWh)',
  '{} €/kWh (E-Control Live)': '€{}/kWh (E-Control live)',
  '{} €/Min (≈{} €/kWh, E-Control)': '€{}/min (≈€{}/kWh, E-Control)',
  'Blockiergebühr ab {} Min (+{} €)': 'Idle fee after {} min (+€{})',
  'Achtung: Blockiergebühr ab {} Min (aktuell ~{} Min)': 'Idle fee after {} min (now ~{} min)',
  'Standardtarif (Schätzung)': 'Standard tariff (estimate)',
  'IONITY Direct (ohne Abo)': 'IONITY Direct (no subscription)',
  'IONITY Motion (Abo)': 'IONITY Motion (subscription)',
  'Mit 1 Monat {} ({} €, {} €/kWh) sparst du auf dieser Fahrt netto {} €!':
    'One month of {} (€{}, €{}/kWh) saves you €{} net on this trip.',
  'Eigenes ÖAMTC Netz 0,49 €/kWh, Partner/Roaming ~0,69 €/kWh (DC Blockiergebühr ab 60 Min)':
    'ÖAMTC network €0.49/kWh, partners and roaming ~€0.69/kWh (DC idle fee after 60 min)',
  'SMATRICS & EnBW HPC Netz in AT/DE (Standzeit ab 60 Min beachten)':
    'SMATRICS & EnBW fast chargers in AT/DE (mind the time limit after 60 min)',
  'Ohne Abo: AT ab 0,69 €, DE ab 0,72 €/kWh (Blockiergebühr ab 60 Min)':
    'No subscription: AT from €0.69, DE from €0.72/kWh (idle fee after 60 min)',
  'Nur mit Abo (5,99 €/Monat): AT ab 0,49 €, DE ab 0,51 €/kWh':
    'Subscription only (€5.99 a month): AT from €0.49, DE from €0.51/kWh',
  'AT-Zeittarif: Bei 90 kW Ø-Leistung effektiv ~0,30 €/kWh!':
    'Austrian time tariff: about €0.30/kWh at 90 kW average power',
  'Geöffnete Tesla Supercharger in AT/EU (Blockiergebühr ab 5 Min nach Ladeende bei Auslastung)':
    'Open Tesla Superchargers in AT/EU (idle fee 5 min after charging ends when busy)',
  'Keine Grundgebühr & keine Blockiergebühr — starke Backup-Karte für Deutschland':
    'No base fee and no idle fee, a good backup card for Germany',
  'VW-eigene Ladekarte (Plug & Charge fähig beim ID.3, DC Blockiergebühr ab 90 Min)':
    'VW charging card (Plug & Charge with the ID.3, DC idle fee after 90 min)',

  // Request errors
  'Anfrage konnte nicht verarbeitet werden.': 'The request could not be processed.',
  'Anfrage zu groß.': 'Request payload is too large.',
  'Ungültige Ladekarten-Liste (max. 30).': 'Invalid charging card list (max 30).',
  'Ungültige Anfrage.': 'Invalid request.',
  'Ungültige Anfrage: Start, Ziel, Fahrzeug und Optionen erforderlich.':
    'Invalid request: origin, destination, vehicle and options are required.',
  'Ungültige Koordinaten für Start oder Ziel.': 'Invalid coordinates for origin or destination.',
  'Maximal {} Zwischenstopps erlaubt.': 'At most {} waypoints are allowed.',
  'Ungültige Koordinaten bei einem Zwischenstopp.': 'Invalid coordinates for a waypoint.',
  'Ungültiger Abfahrts-SoC bei einem Zwischenstopp (10–100 %).':
    'Invalid departure SoC for a waypoint (10–100%).',
  'Zu viele Anfragen in kurzer Zeit. Bitte kurz warten und erneut versuchen.':
    'Too many requests in a short time. Please wait a moment and try again.',
  'Ungültige nutzbare Akkukapazität des Fahrzeugs.': 'Invalid usable battery capacity.',
  'Mindest-SoC am Lader': 'minimum charge at the charger',
  'Mindest-SoC am Ziel': 'minimum charge at the destination',
  'Ungültiger Wert für {} (0–100 %).': 'Invalid value for {} (0–100%).',
  'Ungültige Liste fixierter, favorisierter oder ausgeschlossener Lader.':
    'Invalid list of pinned, favorite or excluded chargers.',
  'Ungültige Ladeziele für fixierte Ladestopps (20–100 %).':
    'Invalid charge targets for pinned charging stops (20–100%).',
  'Ungültige physikalische Fahrzeugparameter.': 'Invalid physical vehicle parameters.',
  'Ungültige Ladekurve des Fahrzeugs.': 'Invalid vehicle charging curve.',
  'Ungültiges Autobahntempo (50–220 km/h).': 'Invalid highway speed (50–220 km/h).',
  'Ungültige Geschwindigkeitsanpassung (50–150 %).': 'Invalid speed adjustment (50–150%).',
  'Ungültige Zuladung (0–3500 kg).': 'Invalid extra payload (0–3500 kg).',
  'Ungültige Mindest-Ladeleistung (11–500 kW).': 'Invalid minimum charging power (11–500 kW).',
  'Ungültiger Heimstrom-Preis (0–2 €/kWh).': 'Invalid home electricity price (0–2 €/kWh).',
  'Ungültiger Beladungsmodus.': 'Invalid cargo mode.',
  'Ungültiges Reifenprofil.': 'Invalid tire profile.',
  'Zugangstoken fehlt oder ist ungültig.': 'The access token is missing or invalid.',
  'Profil konnte nicht gelesen werden.': 'The profile could not be read.',
  'Ungültiges Profil-Payload.': 'Invalid profile data.',
  'Gespeichertes Profil nicht lesbar, Speichern abgebrochen.':
    'The stored profile is unreadable, nothing was saved.',
  'Profilsynchronisierung erfordert die Durable-Object-Bindung PROFILE_SYNC.':
    'Profile sync requires the PROFILE_SYNC Durable Object binding.',
  'Profil konnte nicht gespeichert werden.': 'The profile could not be saved.',
  'Cloudflare KV Schreibvorgang fehlgeschlagen.': 'Writing to Cloudflare KV failed.',
  'Ungültige aktive Route.': 'Invalid active route.',
  'Aktive Route konnte nicht gelesen werden.': 'The active route could not be read.',
  'Die aktive Route wurde geändert. Bitte erneut laden.': 'The active route changed. Reload it.',
  'Fahrzeug der Fahrt unbekannt. Bitte Route im Planer neu berechnen und senden.':
    'The trip vehicle is unknown. Recalculate and send the route from the planner.',
  'Zeitüberschreitung bei der Neuplanung.': 'Replanning timed out.',
  'Reduzierte Reserve bitte im Routenplaner bestätigen.':
    'Please confirm the reduced reserve in the route planner.',
  'Keine vollständige, erreichbare Route gefunden.': 'No complete, reachable route found.',
  'Route konnte nicht gespeichert werden.': 'The route could not be saved.',
  'Koordinaten erforderlich.': 'Coordinates are required.',
  'Gültige Koordinaten erforderlich.': 'Valid coordinates are required.',
  'Aufzeichnung zu groß.': 'The recording is too large.',
  'Ungültige Aufzeichnung.': 'Invalid recording.',
  'Nicht gefunden.': 'Not found.',

  // Settings: connection tests and live charge
  'Kein TomTom API-Key angegeben.': 'No TomTom API key given.',
  'TomTom lehnte den Key ab (HTTP {}). Prüfe ob der Key für Search & Routing API aktiviert ist.':
    'TomTom rejected the key (HTTP {}). Check that it is enabled for the Search & Routing API.',
  'TomTom API-Key funktioniert! Live-Verkehr & Live-Ladestations-Belegung sind aktiv.':
    'The TomTom API key works. Live traffic and live charger status are on.',
  'Verbindungsfehler zu TomTom: {}': 'Could not connect to TomTom: {}',
  'Kein E-Control API-Key angegeben.': 'No E-Control API key given.',
  'E-Control lehnte den Request ab (HTTP {}). Prüfe API-Key & registrierte Domain ({}). {}':
    'E-Control rejected the request (HTTP {}). Check the API key and the registered domain ({}). {}',
  'E-Control Österreich API verbunden! ({} Stationen im Testabruf erhalten — Ad-hoc-Livepreise & AT-Belegung aktiv.)':
    'Connected to E-Control Austria ({} stations in the test request). Live ad-hoc prices and charger status in Austria are on.',
  'Verbindungsfehler zu E-Control: {}': 'Could not connect to E-Control: {}',
  'Diese URL ist auf dem Server nicht freigegeben. HA_URL/EVCC_URL setzen, API_TOKEN verwenden oder ALLOW_CLIENT_TELEMETRY_URLS=true.':
    'This URL is not allowed on the server. Set HA_URL/EVCC_URL, use API_TOKEN or ALLOW_CLIENT_TELEMETRY_URLS=true.',
  'Für eine eigene Home-Assistant-URL muss auch ein eigener Token angegeben werden.':
    'Your own Home Assistant URL also needs your own token.',
  'Noch keine Webhook-/OBD2-Daten empfangen.': 'No webhook or OBD2 data received yet.',
  'Kein Live-SoC Anbieter konfiguriert.': 'No live charge source is set up.',
  'Live-SoC-Quelle nicht erreichbar.': 'The live charge source cannot be reached.',
  'Home Assistant HTTP {} für {}': 'Home Assistant HTTP {} for {}',
  '{} liefert in Home Assistant keinen Zahlenwert.': '{} has no numeric value in Home Assistant.',
  'Kein Fahrzeug mit SoC in EVCC gefunden.': 'No vehicle with a charge level found in EVCC.',

  // Consumption calibration
  'unter 5 °C': 'below 5 °C',
  'über 20 °C': 'above 20 °C',
  'Bitte prüfe die Akkustände und die geladene Menge.':
    'Please check the battery levels and the energy charged.',
  'Für eine Kalibrierung sind mindestens 15 km und 12 % Akkunutzung nötig.':
    'Calibration needs at least 15 km and 12% of battery use.',
  'Abweichung über 35 %. Prüfe Umwege, Zwischenladungen und Messwerte.':
    'More than 35% off. Check detours, charging on the way and your readings.',
};

const patterns = Object.entries(SERVER_TEXTS)
  .filter(([german]) => german.includes('{}'))
  .map(([german, english]) => {
    const source = german
      .split('{}')
      .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
      .join('(.*?)');
    return { regex: new RegExp(`^${source}$`), english };
  });

/** The text in the current language; texts without a translation stay as they are. */
export function serverText(text: string): string {
  if (getLanguage() === 'de') return text;
  if (Object.hasOwn(SERVER_TEXTS, text)) return SERVER_TEXTS[text];
  if (/^\d+,\d+$/.test(text)) return text.replace(',', '.');
  for (const { regex, english } of patterns) {
    const values = regex.exec(text)?.slice(1);
    // A value can hold translatable parts itself, such as the list of route wishes.
    if (values)
      return english.replace(/\{\}/g, () => values.shift()!.split(', ').map(serverText).join(', '));
  }
  return text;
}
