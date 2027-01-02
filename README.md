# ⚡ Ortinga Drive

[![Live Browser Demo](https://img.shields.io/badge/Live_Demo-Try_in_Browser-22c55e?logo=githubpages&logoColor=white)](https://punkueberfall.github.io/ortinga-drive/)
[![CI](https://github.com/punkueberfall/ortinga-drive/actions/workflows/ci.yml/badge.svg)](https://github.com/punkueberfall/ortinga-drive/actions/workflows/ci.yml)
[![License: AGPL v3](https://img.shields.io/badge/License-AGPL_v3-blue.svg)](LICENSE)
[![Self-Hosted](https://img.shields.io/badge/Self--Hosted-Cloudflare%20%7C%20Docker-10b981.svg)](#quick-start--self-hosting)

**Plan EV trips around your car, charging cards and overnight stops.** Ortinga Drive estimates energy use along the route, compares charging options and tracks the next stop as you drive. Host the bilingual web app yourself and optionally send trips to [Android Auto](android/README.md).

[Live Demo](https://punkueberfall.github.io/ortinga-drive/) · [Quick start](#quick-start--self-hosting) · [Deutsch](#deutsch) · [Wiki](https://github.com/punkueberfall/ortinga-drive/wiki) · [Graz to Siena](docs/workflows/tuscany-cycling-trip.md) · [Roadmap](docs/ROADMAP.md) · [Redeploy](docs/REDEPLOY.md)

| Start here | What you need |
| --- | --- |
| [**Try Live Browser Demo**](https://punkueberfall.github.io/ortinga-drive/) | Nothing — static 100 % client-side GitHub Pages sandbox (real EV physics & optimizer on simulated sample corridors; see limitations below). |
| [Try it locally](#local-development) | Node.js 24 and npm. Basic planning uses public services without provider keys. |
| [Run on a NAS](#docker-compose) | Docker Compose and a persistent volume for your profile and trip data. |
| [Run on Workers](#cloudflare-workers) | A Cloudflare account, a KV namespace and the SQLite-backed ProfileSync Durable Object. |
| [Upgrade an installation](docs/REDEPLOY.md) | Back up FileKV on Docker. On Workers, review the [profile migration](docs/workers-profile-sync.md) first. |

### Live Browser Demo — Scope & Limitations

The [GitHub Pages Browser Demo](https://punkueberfall.github.io/ortinga-drive/) is a **static, 100 % client-side sandbox** with no backend server, no API keys, and no connection to any live user instance:

- **What runs with the real engine:** Full EV physics model, all 31 EV profiles & DC charging curves, EU tire rolling resistance, cargo/towing profiles (bike rack, roof box, trailer, caravan), DP charging-stop optimizer, Speed Sweet-Spot Advisor (`100 / 115 / 130 km/h`), charging-card tariff comparison, toll/vignette detection, per-stop `90 % / 100 %` overrides, Dark/Light mode, DE/EN toggle, and the Android Auto cockpit simulator.
- **What is simulated / not included in the demo:**
  - **Routes & chargers:** Uses 4 curated European sample corridors (*Graz → Siena*, *Munich → Lake Garda*, *Vienna → Salzburg*, *Hamburg → Zurich*) — or simplified synthetic corridors for custom map pins — instead of live road routing (OSRM / TomTom) or live station queries (Overpass / OCM / E-Control / MobiData BW).
  - **Weather, traffic & availability:** Uses illustrative elevation, ambient weather, and stall availability instead of live Open-Meteo forecasts, live traffic delays, or real-time charger occupancy.
  - **Local-only browser storage:** Favorites and settings stay in `localStorage` with no cross-device cloud sync (`ProfileSync` Durable Object / KV / FileKV).
  - **No live car telemetry or real car handoff:** Live OBD2/WiCAN, Home Assistant, EVCC SoC feeds, and real Android Auto route handoff require a self-hosted instance (Cloudflare Workers Free Tier or Docker).

Each instance shares one profile. Routing, weather and map requests can send location data to external providers. Review the [data sources](#data-sources) before connecting telemetry.

## Screenshots

![Ortinga Drive — Dark Mode route overview with smart charging stops, Speed Sweet-Spot Advisor, toll advisories and crisp country borders](docs/screenshots/route-overview.png)

| Light Mode & Clean Contrast | Physics, Elevation & Live Weather |
| :---: | :---: |
| ![Ortinga Drive Light Mode route overview with OpenFreeMap Liberty tiles](docs/screenshots/light-mode.png) | ![Elevation, SoC profile, Open-Meteo weather and physics energy breakdown](docs/screenshots/physics-weather.png) |

| Built-in EV Catalog (31 Models / 16 Brands) | Android Auto Coolwalk & Optional CGM HUD |
| :---: | :---: |
| ![Searchable 31-model European EV catalog with studio renders](docs/screenshots/vehicle-catalog.png) | ![Android Auto Coolwalk split-screen with charging stops, cockpit HUD sync and optional AAPS CGM](docs/screenshots/android-auto.png) |

---

## From planning to arrival

- **Choose a vehicle.** Start with one of 31 EVs from 16 brands or edit your own charging curve. Tire size, temperature, wind, elevation, preheating and cargo affect the estimate.
- **Compare routes.** Review the lowest state of charge (SoC) on each leg, including mountain passes. Compare highway speeds, charging cards, stop duration and cost. Live stall data depends on provider coverage.
- **Plan overnight stops.** An overnight target below arrival SoC preserves the surplus. The itinerary shows elapsed time and arrival date. It assumes an estimated 08:00 departure in local solar time after at least six hours of rest.
- **Follow the trip.** The compact and expanded phone views share remaining distance and next-stop progress. An approximate percentage indicates estimated charge. A failed replan keeps the current trip available.
- **Connect the car.** Use optional WiCAN, Home Assistant or EVCC telemetry. Android Auto uses the vehicle sent with the trip for charging estimates. Resend older trips if the vehicle is missing.

The [field validation guide](docs/field-validation.md) explains how to compare predictions with measurements offline. Shared web and Android charging tests check agreement on synthetic examples. Multi-vehicle field measurements are still pending in [#117](https://github.com/punkueberfall/ortinga-drive/issues/117).

## 🚲 Example Workflow: Cycling Holiday to Tuscany (`Graz → Siena`, 741 km)

The [bilingual walkthrough](docs/workflows/tuscany-cycling-trip.md) illustrates a trip with a rear bike rack and a simulated charger swap. The screenshots show example availability and prices. [View the walkthrough in the wiki](https://github.com/punkueberfall/ortinga-drive/wiki/Example-Workflow-Tuscany-Bike-Trip).

| 1. Setup: Bike Rack, 100 % SoC & Preheat | 2. Plan: 741 km, Speed Sweet-Spot & Total Cost |
| :---: | :---: |
| ![VW ID.3 Neo Life with road bike on rear rack and 100% start SoC](docs/screenshots/tuscany-1-setup.png) | ![Graz to Siena 741 km route with 3 stops, Speed Sweet-Spot and expanded cost breakdown](docs/screenshots/tuscany-2-route-plan.png) |

| 3. Live Drive: Stop #1 Full (`0/4`) → 1-Tap Offers | 4. Swapped Live to Free 300 kW Hub (`5/6 frei`) |
| :---: | :---: |
| ![Live Drive full charger alert with 1-tap backup options](docs/screenshots/tuscany-3-charger-full.png) | ![Live Drive after 1-tap swap to free 300 kW Electra Villach station](docs/screenshots/tuscany-4-swapped.png) |

1. **Setup:** Select your EV, set **Cargo → `Bike rack`** (`+18 %` drag, `+42 kg`, isolated calibration), pick your mounted **EU-label tires (`A`–`E`) & wheel size**, and toggle **`Preheated in garage / wallbox`** for cool Alpine mornings.
2. **Plan & Optimize:** Enter `Graz → Siena` (optionally add an overnight hotel stop with **`🌙 100 %`** AC departure SoC), compare **`100 / 115 / 130 km/h`** in the Speed Sweet-Spot Advisor, check the **⛰️ Pass low point** downhill regen banner and **AT/SI/IT toll & IG-L advisories**.
3. **Wallet & Lunch Break:** Rank your charging cards automatically, tap **`To 90 %`** or **`Full (100 %)`** on Stop #1 when taking a longer espresso/lunch break, and expand the **Total Trip Cost** pill (Home/PV + DC + section tolls).
4. **Drive & Adapt Live:** Save the **offline map**, send to **Android Auto (`To Car`)**, and let Live Drive Mode catch full chargers (`0/4`) ahead of time and swap to a free 300 kW hub (`5/6 frei`) in 1 tap.

---

## Quick Start & Self-Hosting

[Redeploy Runbook (Cloudflare / Docker / Agents)](docs/REDEPLOY.md) · [Identify your build, back up and restore FileKV](docs/release-and-recovery.md) · [Roadmap and open work](docs/ROADMAP.md)

### Local development

Use Node.js 24 as in [CI](.github/workflows/ci.yml). Start in a fresh checkout.

```bash
git clone https://github.com/punkueberfall/ortinga-drive.git
cd ortinga-drive
npm ci
npm run dev
```

Open [localhost:5173](http://localhost:5173). The development proxy forwards API calls to port 8787. For optional integrations, copy [.env.example](.env.example) to a new `.env` and restart the server.

### Docker Compose

From the repository root, configure the instance in `.env`. Preserve any existing file. Set `API_TOKEN` before exposing the service and configure `WEBHOOK_SECRET` if you use telemetry push.

```bash
docker compose up -d --build
docker compose ps
curl -fsS http://localhost:8787/api/health
```

Open `http://<your-host>:8787`. Use HTTPS for mobile installation and GPS. The [Compose stack](docker-compose.yml) mounts `ortinga_data` at `/data`. Keep that volume and [back up FileKV](docs/release-and-recovery.md) before upgrading.

### Cloudflare Workers

**Existing installation** — Keep your private `wrangler.jsonc`, existing `TELEMETRY_KV` namespace and migration history. Follow the [Workers migration guide](docs/workers-profile-sync.md) and [redeploy runbook](docs/REDEPLOY.md). A KV-only upgrade without `PROFILE_SYNC` returns HTTP 503 on profile writes and route handoffs. Once imported, the legacy profile and route in KV are snapshots.

**First installation** — Run `npm ci` in a fresh checkout. Protect access before connecting personal data.

1. Copy [wrangler.example.jsonc](wrangler.example.jsonc) to `wrangler.jsonc`. Keep private configuration and credentials out of Git.
2. Run `npx wrangler login` and confirm the account with `npx wrangler whoami`.
3. Run `npx wrangler kv namespace create TELEMETRY_KV`. Uncomment the complete `kv_namespaces` block and replace its placeholder with the returned ID. Keep the `ASSETS` and `PROFILE_SYNC` bindings and the `profile-sync-v1` SQLite migration.
4. Configure the intended route and secrets. Use `npx wrangler secret put API_TOKEN` for the API token. Follow the [build, deploy and verification steps](docs/REDEPLOY.md).

**After updating**, check `/api/health`, Settings → Web-Build and whether a reversible profile edit survives reload. GitHub CI builds and tests the project. Publishing a Worker is a separate step.

## Deutsch

Ortinga Drive plant Ladestopps für dein Elektroauto. Du kannst die Web-App auf einem NAS mit Docker oder als Cloudflare Worker betreiben. Alle Geräte einer Instanz teilen sich ein Profil. Für Routen, Wetter und Karten können Standortdaten an externe Anbieter gehen.

### Erste Fahrt

1. Wähle dein Auto oder erstelle ein eigenes Profil. Trage Akkustand, gewünschte Reserve am Ziel, Reifen und Beladung ein.
2. Vergleiche Fahrzeit, Ladekosten und den niedrigsten Akkustand je Etappe. Auf einer Passstraße kann die Reserve am Gipfel kleiner sein als am Ziel.
3. Plane für eine Übernachtung den gewünschten Akkustand bei Abfahrt. Kommst du mit mehr Ladung an, bleibt sie erhalten. Die Zeitplanung rechnet mit mindestens sechs Stunden Pause und einer Weiterfahrt gegen 8 Uhr lokaler Sonnenzeit.
4. Prüfe den nächsten Stopp im Stand. Die kompakte und die große Fahrtansicht zeigen denselben Fortschritt. Ein ≈ kennzeichnet eine Schätzung. Schlägt die Neuberechnung fehl, bleibt die bisherige Fahrt erhalten.

[Beispiel mit Fahrradträger von Graz nach Siena](docs/workflows/tuscany-cycling-trip.md) · [Android Auto](android/README.md) · [Feldtest und Messprotokoll](docs/field-validation.md)

### Browser-Demo — Funktionsumfang & Einschränkungen

Die [Live-Browser-Demo auf GitHub Pages](https://punkueberfall.github.io/ortinga-drive/) ist eine **statische, rein clientseitige Sandbox** ohne Backend-Server und ohne API-Keys:

- **Echt (produktive Engine im Browser):** Komplettes EV-Physikmodell, alle 31 EV-Modelle & Ladekurven, EU-Reifenlabel, Beladung/Anhänger (inkl. Fahrradträger), DP-Ladeoptimierer, Tempo-Sweet-Spot (`100 / 115 / 130 km/h`), Ladekarten-Vergleich, Maut-/Vignetten-Hinweise, Stopp-Verlängerung (`90 / 100 %`), Dark/Light Mode, DE/EN und Android-Auto-Cockpit-Simulator.
- **Simuliert / Einschränkungen der Demo:**
  - **Routen & Ladesäulen:** Nutzt 4 kuratierte europäische Beispiel-Korridore (*Graz → Siena*, *München → Gardasee*, *Wien → Salzburg*, *Hamburg → Zürich*) bzw. vereinfachte synthetische Korridore bei freien Karten-Pins — kein echtes Live-Straßenrouting (OSRM/TomTom) und keine Live-Abfragen an Overpass, OCM, E-Control oder MobiData BW.
  - **Wetter, Verkehr & Belegung:** Beispielhafte Höhen-, Wetter- und Säulenbelegungs-Daten statt Live-Open-Meteo, Live-Verkehr oder Echtzeit-Belegung.
  - **Nur lokal im Browser:** Einstellungen und Favoriten bleiben im `localStorage` ohne geräteübergreifenden Sync (kein Cloudflare KV / Durable Object / FileKV).
  - **Keine Live-Telemetrie & kein echtes Android Auto:** Live-SoC über OBD2/WiCAN, Home Assistant oder EVCC sowie „An Auto senden“ gibt es erst beim kostenlosen Self-Hosting (Cloudflare Workers oder Docker).

### Installation und Updates

- **Lokal testen** — Mit Node.js 24 im Projektordner `npm ci` und danach `npm run dev` ausführen. Öffne [localhost:5173](http://localhost:5173).
- **Docker oder Portainer** — Vor dem Update [FileKV sichern](docs/release-and-recovery.md). Beim Neubau das bestehende Datenvolume beibehalten.
- **Cloudflare Workers** — Vor dem [Redeploy](docs/REDEPLOY.md) die [Profilmigration](docs/workers-profile-sync.md) prüfen. Die bestehende KV-Zuordnung bleibt erhalten. Ohne das Durable Object `PROFILE_SYNC` können ältere KV-Installationen weder Profiländerungen speichern noch neue Routen an Android Auto übergeben.
- **Nach dem Update** — Unter Einstellungen → Web-Build die laufende Version prüfen und eine Teständerung am Profil nach dem Neuladen wieder rückgängig machen.

## Verification

The [28 December 2026 run for 53ad6aeb](https://github.com/punkueberfall/ortinga-drive/actions/runs/52273543612) passed 398 tests in 60 Vitest files, a separate Workers integration test and 22 Playwright tests. Chromium covers the full browser suite. Firefox runs selected keyboard and focus checks. The Android job also produced a signed app bundle. See [current CI runs](https://github.com/punkueberfall/ortinga-drive/actions/workflows/ci.yml) for the latest results.

Run the web checks from the repository root in Bash.

```bash
set -e
npm run typecheck
npm run lint
npm run format:check
npm run test:coverage
node --test tests/workers/profileSync.integration.mjs
BUNDLE_REPORT=1 npm run build
node scripts/check-bundle.mjs
npx playwright install --with-deps chromium firefox
npm run test:e2e
```

Run `npm run bench` separately for five synthetic optimizer workloads. See the [JavaScript budgets](docs/build-budget.md). Before deployment, rebuild without `BUNDLE_REPORT` as described in the [runbook](docs/REDEPLOY.md).

## Data sources

- Routing: TomTom (optional) / OSRM; Karten- und POI-Daten © OpenStreetMap-Mitwirkende
- Wetter und Höhenprofil: Open-Meteo
- Ladesäulen und Preise: TomTom, OpenStreetMap, OpenChargeMap, E-Control
- Ladestatus DE: MobiData BW (OCPDB), dl-de/by-2-0

---

## Sicherheit & Umgebungsvariablen / Security & Environment

Konfigurationsbeispiele stehen in [`.env.example`](.env.example). Ohne `API_TOKEN` ist die API standardmäßig offen. **Sobald der Server öffentlich im Internet erreichbar ist, setze zwingend `API_TOKEN` (und `WEBHOOK_SECRET` für Telemetrie-Push).**

| Variable | Wirkung / Purpose |
| --- | --- |
| `API_TOKEN` | Alle `/api/*`-Routen außer `/api/health`, `/api/auth/login` und `/api/telemetry/push` verlangen `Authorization: Bearer <Token>`. |
| `WEBHOOK_SECRET` | Secret für `POST /api/telemetry/push` über Header `X-Webhook-Secret` (alternativ gilt `API_TOKEN`). |
| `ALLOWED_ORIGINS` | Kommagetrennte erlaubte CORS-Origins (leer = nur Same-Origin). |
| `RATE_LIMIT_RPM` | Optionales Per-IP-Rate-Limit (Anfragen/Min) für Planungs-, Geocode-, Telemetrie- & Auth-Endpunkte (z. B. `30`). |
| `TRUST_PROXY` | IP-Extraktion für Rate-Limiting: `none` (Standard in Node/Docker), `proxy` (Reverse Proxy) oder `cloudflare` (Standard auf Workers). |
| `DATA_DIR` | Node/Docker: Ordner für den persistenten JSON-KV-Speicher (z. B. `/data`). |
| `TOMTOM_API_KEY` | Optional: Kostenloser TomTom Developer Key (Live-Verkehr & Live-Säulenbelegung). |
| `ECONTROL_API_KEY` | Optional (Österreich): E-Control Ladestellen-Key (`ECONTROL_REFERER` nutzt sonst automatisch den Request-Origin). |
| `OCM_API_KEY` | Optional: OpenChargeMap API-Key. |
| `HA_URL`, `HA_TOKEN`, `HA_SOC_ENTITY`, `HA_CHARGING_ENTITY`, `HA_LOCATION_ENTITY` | Optional: Live-SoC direkt aus Home Assistant. Ohne `API_TOKEN` liest der Server mit `HA_TOKEN` nur die hier gesetzten Entitäten. |
| `EVCC_URL` | Optional: Live-SoC aus lokalem EVCC. |
| `ALLOW_CLIENT_TELEMETRY_URLS` | Nur auf `true` setzen, wenn frei im Browser eingegebene HA/EVCC-URLs ohne `API_TOKEN` erlaubt sein sollen (SSRF-Schutz). |

---

## Contributing — Add a New EV Model

The vehicle catalog lives in [`shared/vehicleCatalog.ts`](shared/vehicleCatalog.ts).

1. Add a new model entry with realistic specs (`batteryUsableKwh`, `chemistry`, `cd`, `frontalAreaM2`, `curbWeightKg`, `referenceConsumption110Kwh100`, `chargingCurve`).
2. Run `npm test` — `tests/vehicleCatalog.test.ts` automatically validates physics bounds, monotonic charging curves, and realistic 10→80% charge times.
3. Open a Pull Request!

---

## ⚠️ Disclaimer (Road Safety & Optional CGM / AAPS Module)

- **Road Safety:** Only operate settings, replanning, and trip reviews while parked. All consumption, range, and arrival SoC numbers are physics estimates without guarantee — always verify actual range and charging options in your vehicle.
- **Medical Disclaimer (Android Auto CGM / Bolus Wizard):** The optional CGM display (AAPS / xDrip+ / Nightscout) and experimental Bolus Wizard in `android/` are a **community open-source DIY tool** and **not a certified medical device**. The app **never commands a pump**: bolus entries are records in Nightscout and **disabled by default** (explicit opt-in with safety guards). Never make therapy or dosing decisions blindly based on this software. **Use entirely at your own risk** (see [`LICENSE`](LICENSE)).

---

## License / Lizenz

GNU Affero General Public License v3.0 (**AGPL-3.0**) — see [`LICENSE`](LICENSE).

The vehicle images in `public/vehicles/` are AI-generated illustrations, not manufacturer photos. Brand names, logos and vehicle designs belong to their owners; this project is not affiliated with them. / Die Fahrzeugbilder in `public/vehicles/` sind KI-generierte Illustrationen, keine Herstellerfotos. Marken, Logos und Fahrzeugdesigns gehören ihren Inhabern; das Projekt steht in keiner Verbindung zu ihnen.
