# ⚡ Ortinga Drive

[![CI](https://github.com/punkueberfall/ortinga-drive/actions/workflows/ci.yml/badge.svg)](https://github.com/punkueberfall/ortinga-drive/actions/workflows/ci.yml)
[![License: AGPL v3](https://img.shields.io/badge/License-AGPL_v3-blue.svg)](LICENSE)
[![Self-Hosted](https://img.shields.io/badge/Self--Hosted-Cloudflare%20%7C%20Docker-10b981.svg)](#-quick-start--self-hosting)

**Free, privacy-first, open-source self-hosted EV route planner** — built with a real-world EV physics engine, live weather & elevation profiling, dynamic in-drive charging stop replanning, live charging assistant, charging-card cost comparison, live OBD2/WiCAN/Home Assistant/EVCC telemetry, and an optional native **Android Auto** companion app.

> **English summary below** · [Zur deutschen Anleitung springen](#-deutsch--funktionen--self-hosting) · [🚲 Example Workflow: Cycling Holiday to Tuscany](docs/workflows/tuscany-cycling-trip.md) · [Roadmap & Release History](docs/ROADMAP.md) · [Excellence Review](docs/excellence-review.md) · [Wiki](https://github.com/punkueberfall/ortinga-drive/wiki)

---

## Screenshots

![Ortinga Drive — Dark Mode route overview with smart charging stops, Speed Sweet-Spot Advisor, toll advisories and crisp country borders](docs/screenshots/route-overview.png)

| Light Mode & Clean Contrast | Physics, Elevation & Live Weather |
| :---: | :---: |
| ![Ortinga Drive Light Mode route overview with OpenFreeMap Liberty tiles](docs/screenshots/light-mode.png) | ![Elevation, SoC profile, Open-Meteo weather and physics energy breakdown](docs/screenshots/physics-weather.png) |

| Built-in EV Catalog (31 Models / 16 Brands) | Android Auto Coolwalk & Optional CGM HUD |
| :---: | :---: |
| ![Searchable 31-model European EV catalog with studio renders](docs/screenshots/vehicle-catalog.png) | ![Android Auto Coolwalk split-screen with charging stops, cockpit HUD sync and optional AAPS CGM](docs/screenshots/android-auto.png) |

---

## Why Ortinga Drive?

- **100% Self-Hosted & Free:** Runs on Cloudflare Workers Free Tier or a single Docker Compose container — no subscriptions, no tracking, your vehicle telemetry & favorites stay on your own server.
- **Physics-Based Consumption Model:** Models aerodynamic drag (air density by temperature & altitude + real headwind/tailwind vector), **EU 2020/740 tire rolling resistance (`A`–`E`, Summer/All-Season/Winter & wheel rim aero)**, elevation gain & regen (**incl. Alpine Pass summit-SoC dip & downhill regen callout**), heat-pump COP in winter, **wallbox/garage preheated cold-start**, battery preconditioning, and **5 cargo/towing profiles** (`None`, `Bike rack`, `Roof box`, `Trailer`, `Caravan` with pull-through stall preference).
- **Multi-Day Trips, Per-Stop Targets & Highway Speed Sweet-Spot:** Set per-waypoint overnight AC departure SoC (`80 / 90 / 100 %`), extend any charging stop to `90 %` or `100 %` in 1 tap during meal breaks, compare `100 / 115 / 130 km/h` total time/stops/cost in-memory, view total trip cost (home/PV + DC + section tolls), and switch between `Fastest`, `Cheapest`, and `Scenic` routing.
- **Charging Wallet, Live Availability & Station Health:** Compare all your charging cards (kWh & AT minute tariffs) per stop, toggle strict **"My charging cards only"** filtering, inspect live TomTom / MobiData BW OCPDB / E-Control stall status & 24/7 lighting/amenities, and tag broken/throttled chargers across devices.
- **31 European EVs Out of the Box:** Searchable catalog across 16 brands (VW, Škoda, Cupra, Tesla, Hyundai, Kia, BMW, Audi, Mercedes-Benz, Renault, Volvo, Polestar, BYD, MG, Peugeot, Dacia) with studio renders for all 31 models, realistic LFP/NMC DC charging curves, and a custom vehicle editor.
- **Dynamic Charging Replanning & Live Charging Assistant:** Monitors live GPS + SoC (BLE WiCAN Pro / OBD2 / Home Assistant / EVCC), automatically adapts charging stops when consumption drifts, suggests 1-tap alternatives if a station is full, and displays live time-to-continue while charging.
- **Self-Calibrating Consumption:** Learns your real-world efficiency from recorded drives across temperature bands (`< 5 °C`, `5–20 °C`, `> 20 °C`) and segment-level drag/rolling/HVAC regression — isolated per vehicle and cargo/towing mode.
- **Production-Hardened Security & Automated E2E CI:** Strict CSP & HTTP security headers, `Cache-Control: no-store` on private APIs, optional per-IP rate limiting (`RATE_LIMIT_RPM`), streamed request body limits, SSRF host protection, zero `innerHTML` DOM sinks, non-root Docker images, unit tests and a **Playwright Chromium E2E smoke suite** in GitHub Actions CI.
- **Export & Android Auto:** 1-click handoff to Google Maps, Apple Maps, GPX, offline route maps, installable PWA (Dark & Light themes, DE/EN), plus a native Kotlin **Android Auto** app (`android/`) with live BLE OBD2, dynamic replanning, and optional AAPS/Nightscout CGM HUD.

---

## 🚲 Example Workflow: Cycling Holiday to Tuscany (`Graz → Siena`, 741 km)

Want to see how all features fit together on a real trip with a road bike on the rear rack — including a live **0/4 full charger → 1-tap backup swap**? Read the full bilingual walkthrough in **[`docs/workflows/tuscany-cycling-trip.md`](docs/workflows/tuscany-cycling-trip.md)** (also in the [Wiki](https://github.com/punkueberfall/ortinga-drive/wiki/Example-Workflow-Tuscany-Bike-Trip)):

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

### Option A — Local Development

```bash
git clone https://github.com/punkueberfall/ortinga-drive.git
cd ortinga-drive
npm install
cp .env.example .env   # optional — works out of the box without any keys
npm run dev
```

Open `http://localhost:5173`.

### Option B — Docker Compose / Portainer / NAS (with persistent storage)

```bash
cp .env.example .env
# Optionally set API_TOKEN, TOMTOM_API_KEY, HA_URL, EVCC_URL in .env
docker compose up -d --build
```

Available on `http://<your-host>:8787` (profiles, calibration, trip logs, active routes, and telemetry persist via `DATA_DIR=/data` on the `ortinga_data` Docker volume). Put behind HTTPS (reverse proxy / Cloudflare Tunnel) for mobile PWA & GPS.

### Option C — Cloudflare Workers (Free Tier)
 
> **Upgrading Workers?** Follow the [profile migration guide](docs/workers-profile-sync.md) before deploying. Profile writes require the `PROFILE_SYNC` Durable Object binding and SQLite migration. Existing KV-only installations return HTTP 503 on profile writes until migrated.

```bash
cp wrangler.example.jsonc wrangler.jsonc
npx wrangler login
npx wrangler kv namespace create TELEMETRY_KV
# Paste the returned KV namespace id into wrangler.jsonc
npm run deploy:cf
```

Set secrets via Wrangler (never commit keys to Git):

```bash
npx wrangler secret put API_TOKEN        # Strongly recommended if publicly reachable
npx wrangler secret put TOMTOM_API_KEY   # Optional: live traffic & live stall availability
npx wrangler secret put ECONTROL_API_KEY # Optional (Austria): official live ad-hoc prices
npx wrangler secret put WEBHOOK_SECRET   # Optional: protects POST /api/telemetry/push
```

> **Tip:** Put your custom domain behind **Cloudflare Zero Trust Access** (free for up to 50 users) for zero-password login with email OTP / Passkey.

---

## 🇩🇪 Deutsch — Funktionen & Self-Hosting

Ein kostenloser, datenschutzfreundlicher **Open-Source-EV-Routenplaner zum Selbst-Hosten** — mit echtem Physikmodell, Live-Wetter & Höhenprofil, dynamischer Ladeplanung, Live-Lade-Assistent, Ladekarten-Vergleich, OBD2/WiCAN-Telemetrie und optionaler **Android-Auto-App**.

> **Self-Host First (Single-User):** Jede Instanz gehört genau dir. Alle API-Keys, Favoriten, Fahrtenbücher und Fahrzeugdaten bleiben in deinem eigenen Cloudflare-Account (Free Tier) oder auf deinem eigenen Docker-/NAS-Server.

### Highlights

- **Echtes EV-Physikmodell:** Luftwiderstand (inkl. Luftdichte nach Temperatur & Höhe + Gegen-/Rückenwindvektor), **EU-Reifenlabel-Rollwiderstand (`A`–`E`, Sommer/Ganzjahr/Winter, EV-Reifen-Presets & Felgengröße)**, Höhenprofil inkl. Rekuperation (**mit Alpenpass-Tiefpunkt-Hinweis**), Wärmepumpen-COP im Winter, **Garage-/Wallbox-Vorheizung**, Batterie-Vorkonditionierung und **5 Beladungs-/Anhänger-Profile** (*Keine, Fahrradträger, Dachbox, Anhänger, Wohnwagen* inkl. Durchfahrts-Lader-Präferenz).
- **Mehrtages-Routen, Stopp-Ladeziele & Tempo-Sweet-Spot:** Pro Zwischenziel Übernachtungs-Abfahrts-SoC (`80 / 90 / 100 %`) setzen, einzelne Ladestopps per 1-Tap auf `90 %` / `100 %` verlängern, Autobahntempo (`100 / 115 / 130 km/h`) vergleichen, Gesamtkosten-Breakout (Heimstrom/PV + DC + Maut) einsehen und zwischen *Schnellste*, *Günstigste* & *Panorama* wechseln.
- **Ladekarten-Wallet, Live-Status & Stations-Gesundheit:** Vergleicht alle eigenen Ladekarten (kWh- & AT-Minutentarife), optionaler Filter **„Nur meine Ladekarten-Netze“**, Live-Belegung (TomTom / MobiData BW OCPDB / E-Control), 24/7- & Beleuchtungs-Badges sowie 1-Tap-Status (*Läuft / Gedrosselt / Defekt*).
- **Erweiterbarer EV-Fahrzeugkatalog (31 Modelle / 16 Marken):** VW ID.3/ID.4/ID.7, Škoda Enyaq/Elroq, Cupra Born, Tesla Model 3/Y (LFP & NMC), Hyundai IONIQ 5/6 & Kona, Kia EV6/EV3, BMW i4/iX1, Audi Q4 e-tron, Mercedes EQA, Renault Scenic/R5, Volvo EX30, Polestar 2, BYD Dolphin/Seal, MG4, Peugeot e-208, Dacia Spring — inkl. bearbeitbarer DC-Ladekurven und Studio-Renders für alle 31 Modelle.
- **Dynamische Ladeplanung & Live-Lade-Assistent:** Passt Ladestopps unterwegs im Hintergrund an, wenn Live-SoC (OBD2/WiCAN/Home Assistant/EVCC) oder Route vom Plan abweichen; warnt bei voll belegten Ladeparks mit 1-Tap-Alternative und zeigt beim Laden Live-Restzeit sowie „Genug geladen“-Signal.
- **Lernendes Verbrauchsmodell:** Kalibriert dein Fahrzeug automatisch anhand echter Fahrten (inkl. Temperaturbereiche `< 5 °C`, `5–20 °C`, `> 20 °C` und Segment-Regression — sauber getrennt pro Beladungsmodus).
- **Sofort lauffähig ohne API-Key & Security-gehärtet:** OSRM + Open-Meteo + OpenStreetMap Overpass funktionieren direkt ohne Registrierung; strikte CSP/Security-Header, optionales Rate-Limiting (`RATE_LIMIT_RPM`), Body-Limits, SSRF-Schutz und Non-Root-Docker-Images inklusive.
- **Native Android-Auto-App (`android/`):** Direkt im Auto-Display mit Live-OBD2 (BLE WiCAN Pro / OBDLink CX), dynamischer Umplanung, Live-Lade-Assistent und optionalem **AAPS / Nightscout CGM-HUD** (siehe [`android/README.md`](android/README.md)).

### CI-Checks lokal ausführen

```bash
npm run typecheck && npm run lint && npm run format:check
npm run test:coverage   # Unit- & Architekturtests inkl. Coverage-Ratchet (53 Suites / 335 Tests)
npm run build && npm run test:e2e  # Playwright Chromium E2E Smoke-Suite
npm run bench           # Optimizer-Benchmark (Kurz-, Mittel-, Langstrecke)
```

---

## Datenquellen / Data Sources

- Routing: TomTom (optional) / OSRM; Karten- und POI-Daten © OpenStreetMap-Mitwirkende
- Wetter und Höhenprofil: Open-Meteo
- Ladesäulen und Preise: TomTom, OpenStreetMap, OpenChargeMap, E-Control
- Ladestatus DE: MobiData BW (OCPDB), dl-de/by-2-0

---

## Sicherheit & Umgebungsvariablen / Security & Environment

Alle Variablen sind in [`.env.example`](.env.example) dokumentiert. Ohne `API_TOKEN` ist die API offen — das ist im lokalen Heimnetz oder hinter Cloudflare Access in Ordnung. **Sobald der Server öffentlich im Internet erreichbar ist, setze zwingend `API_TOKEN` (und `WEBHOOK_SECRET` für Telemetrie-Push).**

| Variable | Wirkung / Purpose |
| --- | --- |
| `API_TOKEN` | Alle `/api/*`-Routen außer `/api/health` und `/api/telemetry/push` verlangen `Authorization: Bearer <Token>`. |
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
