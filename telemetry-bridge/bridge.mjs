/* global AbortSignal, console, fetch, process */
import mqtt from 'mqtt';

const host = process.env.MQTT_HOST || 'mosquitto';
const port = Number(process.env.MQTT_PORT || 1883);
const username = process.env.MQTT_USERNAME || undefined;
const password = process.env.MQTT_PASSWORD || undefined;
const targetUrl = (process.env.SBRP_URL || 'https://drive.example.com').replace(/\/+$/, '');

const client = mqtt.connect(`mqtt://${host}:${port}`, {
  ...(username ? { username, password } : {}),
  reconnectPeriod: 5000,
});

const state = {
  soc: null,
  batteryTempC: null,
  isCharging: false,
  lat: null,
  lng: null,
  source: 'WiCAN / MQTT',
};
let lastPush = 0;

async function pushIfReady(force = false) {
  if (typeof state.soc !== 'number') return;
  const now = Date.now();
  if (!force && now - lastPush < 15_000) return;
  lastPush = now;
  const headers = { 'Content-Type': 'application/json' };
  if (process.env.WEBHOOK_SECRET) headers['x-webhook-secret'] = process.env.WEBHOOK_SECRET;
  if (process.env.CF_ACCESS_CLIENT_ID)
    headers['CF-Access-Client-Id'] = process.env.CF_ACCESS_CLIENT_ID;
  if (process.env.CF_ACCESS_CLIENT_SECRET)
    headers['CF-Access-Client-Secret'] = process.env.CF_ACCESS_CLIENT_SECRET;
  try {
    const res = await fetch(`${targetUrl}/api/telemetry/push`, {
      method: 'POST',
      headers,
      body: JSON.stringify(state),
      signal: AbortSignal.timeout(10_000),
    });
    console.log('Pushed telemetry:', res.status, `${state.soc}%`, state.batteryTempC ?? '-', '°C');
  } catch (err) {
    console.error('Push failed:', err instanceof Error ? err.message : 'unknown');
  }
}

client.on('connect', () => {
  console.log('MQTT Bridge connected.');
  client.subscribe(['wican/#', 'carconnectivity/#']);
});

client.on('error', (err) => {
  console.error('MQTT error:', err.message);
});

client.on('message', (topic, payload) => {
  const txt = payload.toString().trim();
  if (topic.startsWith('wican/') && txt.startsWith('{')) {
    try {
      const j = JSON.parse(txt);
      const soc = Number(j.SOC ?? j.soc ?? j.HV_SOC);
      const temp = Number(j.HV_BATT_TEMP ?? j.batt_temp ?? j.batteryTempC);
      if (Number.isFinite(soc) && soc >= 0 && soc <= 100) {
        state.soc = soc;
        state.source = 'WiCAN Pro';
      }
      if (Number.isFinite(temp) && temp > -40 && temp < 80) state.batteryTempC = temp;
      void pushIfReady();
    } catch {
      // Ignore malformed JSON payloads
    }
  }
  if (topic.endsWith('/drives/primary/level')) {
    const v = Number(txt);
    if (Number.isFinite(v) && v >= 0 && v <= 100) {
      state.soc = v;
      state.source = 'CarConnectivity';
      void pushIfReady();
    }
  }
  if (topic.endsWith('/position/latitude')) {
    const v = Number(txt);
    if (Number.isFinite(v) && Math.abs(v) <= 90) state.lat = v;
  }
  if (topic.endsWith('/position/longitude')) {
    const v = Number(txt);
    if (Number.isFinite(v) && Math.abs(v) <= 180) state.lng = v;
  }
  if (topic.endsWith('/charging/state')) {
    // Exact: "discharging" and "ready_for_charging" also contain the word.
    state.isCharging = txt.toLowerCase() === 'charging';
    void pushIfReady(true);
  }
});
