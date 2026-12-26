# 🚲 Example Workflow: Cycling Holiday to Tuscany (`Graz → Siena`, ~730 km)

> **Deutsch unten** · [Zur deutschen Version springen](#-beispiel-workflow-radurlaub-in-der-toskana-graz--siena-ca-730-km)

This end-to-end walkthrough shows how **Ortinga Drive's** physics engine, multi-day planning, charging wallet, and live drive mode work together on a realistic European EV holiday trip with a road bike on a rear towbar rack.

---

## 1. Vehicle, Bike Rack & Tire Setup (1 Minute)

1. **Select your EV** from the 31-model catalog (e.g., *VW ID.3*, *Škoda Enyaq 85*, or *Tesla Model Y*) and adjust your **Start SoC** (e.g., `100 %` charged overnight at home).
2. Open **Options (`Sliders` icon) → Routing & Weather**:
   - **Cargo & towing:** Select **`Bike rack`** (`+18 %` aerodynamic drag & `+42 kg` rear rack mass). Notice the vehicle preview updates automatically and calibration stays isolated from unloaded daily drives.
   - **Tires & wheels:** Select your mounted tires (e.g., **`OEM EV Summer · EU Label A`** or **`Michelin CrossClimate 2 · B`**) and wheel size (`OEM Aero` / `+1"` / `+2"`).
   - **Cold morning departure (spring/autumn):** Toggle **`Preheated in garage / wallbox`** so the model accounts for a warm cabin and warm starting battery (`≥ 16 °C`).
3. Tap **Apply settings**.

![Step 1 — VW ID.3 Neo Life with mounted rear towbar bike rack, 100% starting SoC and active Bike Rack badge](../screenshots/tuscany-1-setup.png)

---

## 2. Route, Overnight Stop & Highway Speed Sweet-Spot

1. Enter **Origin:** `Graz` → **Destination:** `Siena` (or click directly on the map anywhere in Chianti and tap **`As destination`**).
2. **Optional 2-day relaxed trip:** Tap **`+ Add stop`**, enter e.g. `Udine` or `Bologna`, and tap the **`🌙`** chip next to the waypoint to set **`🌙 100 %`** overnight hotel AC charging. Ortinga Drive plans Day 1 and Day 2 as two clean legs — including a cold morning battery on Day 2.
3. **Compare highway speeds (`Highway speed sweet-spot`):**
   - With a rear bike rack, aerodynamic drag rises quadratically with speed.
   - Compare `100`, `115`, and `130 km/h` side by side — very often **`115 km/h`** arrives almost as fast as `130 km/h` while saving a charging stop and 15–20 % energy!
4. **Check Alpine & Border Advisories:**
   - Tap the **AT / IT toll pills** to view vignette, **IG-L 100 EV exemption** (130 km/h legal in AT with green EV plates), and Italian motorway toll details.
   - If crossing a steep mountain pass (e.g., Tarvisio / Apennines), the **⛰️ Pass low point** banner tells you the lowest summit SoC *and* how much battery you recover downhill via regen.

---

## 3. Charging Wallet, Lunch Break & Total Trip Cost

1. **Charging cards & Holiday Subscription Tip:**
   - Each charging stop automatically ranks your enabled cards in **Settings → Wallet** (comparing kWh & Austrian minute tariffs).
   - Toggle **`My charging cards only`** in Options if you only want to stop at your partner networks (e.g., IONITY / EnBW / Tesla).
   - Check the **Holiday subscription tip** banner — Ortinga Drive automatically calculates whether a 1-month pass (e.g., *IONITY Motion*) pays for itself on your trip.
2. **Extend a stop for espresso & lunch:**
   - Planning a 40-minute lunch break at Stop #1 in Friuli or Veneto? Tap **`To 90 %`** or **`Full (100 %)`** directly on Stop #1's card. Ortinga Drive recalculates the rest of the route immediately and often drops Stop #2 altogether.
3. **Total Trip Cost Breakdown:**
   - Tap the **cost pill (`~56,68 €`)** in the hero card to expand **Home / PV start battery (`~9,28 €`) + En-route DC charging (`~47,40 €`) + Section tolls = Total**. Notice how with a rear bike rack, `100 km/h` actually arrives **faster** (`9 Std 17 Min` vs `9 Std 21 Min` at `130 km/h`) while saving charging cost!

![Step 2 — Full Graz to Siena (741 km) route with 3 charging stops, Speed Sweet-Spot Advisor, expanded Total Trip Cost breakdown and AT/SI/IT toll advisories](../screenshots/tuscany-2-route-plan.png)
4. **Destination Chargers:**
   - At the bottom of the timeline, tap **`Find chargers at destination`** to check AC/DC options near your Tuscan agriturismo (or set arrival reserve to **`40 %`** if you want buffer for day rides without local charging).

---

## 4. Offline Maps, Car Handoff & Live Drive Mode

1. Expand **`Maps, Share & GPX`** and tap **`Save offline map`** before crossing into border tunnels or rural Tuscan hills.
2. Tap **`To Car`** (`An Auto`) to push the active route to the native **Android Auto** app — or hand off directly to **Google Maps / Apple Maps / GPX**.
3. Tap **`Start drive`**:
   - Live SoC from **WiCAN Pro (BLE OBD2)**, **Home Assistant**, or **EVCC** automatically monitors consumption drift and replans if headwinds or traffic change the plan.
   - If the next charger is full (**0/4 stalls free**), Ortinga Drive immediately alerts you 24 km ahead and lists **1-tap reachable free backup stations** (`5/6 frei` at 300 kW):

| ⚠️ Planned Stop Full (`0/4`) → 1-Tap Backup Offers | ✅ Swapped Live to Free 300 kW Backup (`5/6 frei`) |
| :---: | :---: |
| ![Live Drive Mode alert: Ionity Schnelllader is full, offering 3 free nearby backup hubs in 1 tap](../screenshots/tuscany-3-charger-full.png) | ![Live Drive Mode after 1-tap swap: replanned to Electra Villach (300 kW, 5/6 stalls free) in 15 km](../screenshots/tuscany-4-swapped.png) |

   - While plugged in, the **Live Charging Assistant** counts down the exact remaining minutes until you can unplug.
4. **After arriving in Tuscany:** Open **`Calibrate consumption after drive`** — your recorded bike-rack consumption refines future bike-trip predictions **without ever biasing your everyday unloaded car baseline**.

---

## 🇩🇪 Beispiel-Workflow: Radurlaub in der Toskana (`Graz → Siena`, ca. 730 km)

So spielen das EV-Physikmodell, Mehrtages-Planung, Ladekarten-Wallet und Live-Fahrmodus von **Ortinga Drive** bei einer echten Urlaubsfahrt mit Rennrad auf dem Heckträger zusammen:

### 1. Fahrzeug, Fahrradträger & Reifen einstellen (1 Minute)
1. Wähle dein E-Auto aus dem **31-Modelle-EV-Katalog** (z. B. *VW ID.3*, *Škoda Enyaq 85* oder *Tesla Model Y*) und stell deinen **Start-SoC** ein (z. B. `100 %` von der Wallbox).
2. Öffne die **Optionen (Regler-Symbol) → Routing & Wetter**:
   - **Beladung & Anhänger:** Wähle **`Fahrrad`** (`+18 %` Luftwiderstand & `+42 kg` Trägergewicht — das Fahrzeugbild zeigt beim ID.3 direkt den Heckträger mit Rennrad, und die Lern-Kalibrierung bleibt sauber von normalen Fahrten getrennt).
   - **Reifen & Felgen:** Wähle deine montierten Pneus (z. B. **`Werks-EV-Sommer (Label A)`** oder **`Michelin CrossClimate 2 (B)`**) plus Felgengröße (`Serie Aero` / `+1"` / `+2"`).
   - **Kühler Frühmorgen im Frühling/Herbst:** Aktiviere **`Garage / an Wallbox vorgeheizt`**, damit das Modell von vorgewärmtem Innenraum und Akku (`≥ 16 °C`) ausgeht.
3. Tippe auf **Einstellungen übernehmen**.

![Schritt 1 — VW ID.3 Neo Life mit montiertem Fahrradträger & Rennrad, 100 % Start-SoC und aktivem Fahrradträger-Badge](../screenshots/tuscany-1-setup.png)

### 2. Route, Übernachtung & Tempo-Sweet-Spot prüfen
1. Gib **Start:** `Graz` → **Ziel:** `Siena` ein (oder tippe direkt auf der Karte auf dein Agriturismo im Chianti → **`Als Ziel`**).
2. **Optional als entspannte 2-Tages-Etappe:** Tippe auf **`+ Stopp hinzufügen`** (z. B. `Udine` oder `Bologna`) und aktiviere per Tipp auf das **`🌙`**-Symbol **`🌙 100 %`** Übernachtungsladen am Hotel. Tag 1 und Tag 2 werden getrennt optimiert — inkl. kaltem Morgen-Akku an Tag 2.
3. **Tempo-Sweet-Spot (Autobahn):** Gerade mit Fahrradträger steigt der Luftwiderstand quadratisch. Vergleiche `100`, `115` und `130 km/h` direkt auf einen Blick — oft ist **`115 km/h`** fast genauso schnell wie `130 km/h`, spart aber einen kompletten Ladestopp und deutlich Stromkosten.
4. **Maut-, IG-L- & Pass-Hinweise:**
   - Tippe auf die **AT-/IT-Maut-Chips** für Details zu Vignette, **IG-L-100-Ausnahme für E-Autos** und italienischer Autobahnmaut.
   - Über steile Alpen- oder Apennin-Pässe zeigt der **⛰️ Pass-Tiefpunkt**-Hinweis vorab den niedrigsten Akkustand am Gipfel *und* wie viel Prozent danach bergab wieder rekuperiert werden.

### 3. Ladekarten, Mittagspause & Gesamtkosten-Breakout
1. **Ladekarten-Vergleich & Urlaubs-Abo-Tipp:** Jeder Ladestopp zeigt automatisch deine günstigste Karte (kWh- & AT-Minutentarife). Mit **`Nur meine Ladekarten-Netze`** planst du strikt über deine Partner-Netze; der **Urlaubs-Abo-Tipp** rechnet vor, ab wann sich z. B. 1 Monat *IONITY Motion* netto lohnt.
2. **Länger laden bei der Espresso-/Mittagspause:** Ihr macht am Stopp #1 im Friaul sowieso 40 Min Pause? Tippe direkt auf der Stopp-Karte auf **`Auf 90 %`** oder **`Voll (100 %)`** — Ortinga Drive rechnet sofort neu und streicht oft Stopp #2 komplett.
3. **Gesamtkosten-Übersicht:** Ein Tipp auf die **Kosten-Pille (`~56,68 €`)** klappt die komplette Aufschlüsselung auf: **Heimstrom/PV (Start-Akku ~9,28 €) + Unterwegs (DC ~47,40 €) + Streckenmaut = Gesamt**. Im Tempo-Sweet-Spot sieht man live, wie `100 km/h` mit Fahrradträger sogar **schneller** ankommt (`9 Std 17 Min`) als `130 km/h` (`9 Std 21 Min`)!

![Schritt 2 — Route Graz nach Siena (741 km) mit 3 Ladestopps, Tempo-Sweet-Spot, aufgeklapptem Gesamtkosten-Breakout und AT/SI/IT-Maut-Hinweisen](../screenshots/tuscany-2-route-plan.png)
4. **Lader am Ziel:** Ganz unten in der Timeline sucht **`Lader am Ziel suchen`** AC/DC-Säulen rund um deine Unterkunft (falls dort nichts ist, einfach Ziel-Reserve auf **`40 %`** stellen).

### 4. Offline-Karte, Auto-Übergabe & Live-Fahrmodus
1. Unter **`Karten, Teilen & GPX`** die **Offline-Karte** für Grenz-Tunnel und die hügelige Toskana speichern.
2. Mit **`An Auto`** sendest du den Plan direkt an die native **Android-Auto-App** (oder per 1-Klick an **Google Maps / Apple Maps / GPX**).
3. Im **Live-Fahrmodus (`Fahrt starten`)** überwacht Ortinga Drive per **WiCAN Pro (BLE OBD2)**, **Home Assistant** oder **EVCC** laufend den realen SoC. Meldet der nächste Ladepark unterwegs **0/4 Säulen frei**, erscheint 24 km vorher automatisch der rote Hinweis inkl. **1-Tap-Wechsel** auf eine freie 300-kW-Alternative (`5/6 frei`):

| ⚠️ Ladestopp voll (`0/4`) → 1-Tap-Alternativen | ✅ Nach 1 Tipp live auf freie 300-kW-Säule umgeplant |
| :---: | :---: |
| ![Live-Fahrmodus: Ionity Schnelllader ist voll, 3 freie Alternativen in Reichweite per 1 Tipp](../screenshots/tuscany-3-charger-full.png) | ![Live-Fahrmodus nach 1-Tap-Wechsel: Electra Villach 300 kW mit 5/6 freien Säulen in 15 km aktiv](../screenshots/tuscany-4-swapped.png) |
4. **Nach der Ankunft:** Über **`Verbrauch nach der Fahrt auswerten`** lernt Ortinga Drive deinen echten Fahrradträger-Verbrauch — komplett isoliert, ohne deine Alltags-Kalibrierung ohne Fahrradträger zu verändern.
