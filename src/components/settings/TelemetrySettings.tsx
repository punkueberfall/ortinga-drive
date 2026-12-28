import type { SettingsModalProps } from './types';
import type { useTelemetrySettings } from './useTelemetrySettings';
import { CheckCircle2, Loader2, XCircle } from 'lucide-react';
import { useI18n } from '../../lib/i18n';
import { serverText } from '../../lib/serverTexts';

export function TelemetrySettings({
  model,
  onSaveLiveSocConfig,
}: { model: ReturnType<typeof useTelemetrySettings> } & Pick<
  SettingsModalProps,
  'onSaveLiveSocConfig'
>) {
  const { socDraft, setSocDraft, testingSoc, socResult, setSocResult, testLiveSoc } = model;
  const { t } = useI18n();
  const originUrl =
    typeof window !== 'undefined' ? window.location.origin : 'https://drive.example.com';
  return (
    <div className="space-y-4 text-xs">
      <div className="rounded-2xl bg-card p-3.5 text-slate-300">
        {t(
          'Verbinde dein E-Auto mit 1 Klick für Live-Akkustand & Standort über Home Assistant, EVCC im Heimnetz oder einen Webhook / OBD2-Push (z. B. WiCAN Pro — gespeichert in Cloudflare KV oder lokalem Datei-KV).',
          'Connect your EV with 1 click for live battery SoC & location via Home Assistant, EVCC on your LAN, or a Webhook / OBD2 push (e.g. WiCAN Pro — stored in Cloudflare KV or local file KV).',
        )}
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        {(
          [
            ['none', t('Aus (Manuell)', 'Off (Manual)')],
            ['homeassistant', 'Home Assistant'],
            ['evcc', 'EVCC (LAN/NAS)'],
            ['webhook', 'Webhook / OBD2'],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setSocDraft({ ...socDraft, provider: id })}
            className={`h-10 rounded-xl border px-3 font-semibold transition cursor-pointer ${
              socDraft.provider === id
                ? 'border-brand bg-brand-fill/15 text-brand'
                : 'border-white/10 bg-card text-slate-300 hover:text-white'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {socDraft.provider === 'homeassistant' && (
        <div className="space-y-2.5 rounded-2xl bg-card p-4">
          <label className="block space-y-1">
            <span className="text-slate-400">Home Assistant URL</span>
            <input
              type="url"
              value={socDraft.haUrl}
              onChange={(e) => setSocDraft({ ...socDraft, haUrl: e.target.value })}
              placeholder="https://homeassistant.local:8123"
              className="h-10 w-full rounded-xl border border-white/10 bg-field px-3 text-slate-100"
            />
          </label>
          <label className="block space-y-1">
            <span className="text-slate-400">Long-Lived Access Token</span>
            <input
              type="password"
              value={socDraft.haToken}
              onChange={(e) => setSocDraft({ ...socDraft, haToken: e.target.value })}
              placeholder="eyJ0eXAiOiJKV1Qi..."
              className="h-10 w-full rounded-xl border border-white/10 bg-field px-3 text-slate-100"
            />
          </label>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <label className="space-y-1">
              <span className="text-slate-400">SoC Entity ID</span>
              <input
                type="text"
                value={socDraft.haSocEntity}
                onChange={(e) => setSocDraft({ ...socDraft, haSocEntity: e.target.value })}
                className="h-10 w-full rounded-xl border border-white/10 bg-field px-2.5 text-slate-100"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-400">
                {t('Laden-Entity (opt.)', 'Charging entity (opt.)')}
              </span>
              <input
                type="text"
                value={socDraft.haChargingEntity}
                onChange={(e) => setSocDraft({ ...socDraft, haChargingEntity: e.target.value })}
                className="h-10 w-full rounded-xl border border-white/10 bg-field px-2.5 text-slate-100"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-400">GPS-Tracker (opt.)</span>
              <input
                type="text"
                value={socDraft.haLocationEntity}
                onChange={(e) => setSocDraft({ ...socDraft, haLocationEntity: e.target.value })}
                className="h-10 w-full rounded-xl border border-white/10 bg-field px-2.5 text-slate-100"
              />
            </label>
          </div>
        </div>
      )}

      {socDraft.provider === 'evcc' && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 rounded-2xl bg-card p-4">
          <label className="space-y-1">
            <span className="text-slate-400">EVCC URL</span>
            <input
              type="url"
              value={socDraft.evccUrl}
              onChange={(e) => setSocDraft({ ...socDraft, evccUrl: e.target.value })}
              className="h-10 w-full rounded-xl border border-white/10 bg-field px-3 text-slate-100"
            />
          </label>
          <label className="space-y-1">
            <span className="text-slate-400">
              {t('Fahrzeugname in EVCC', 'Vehicle name in EVCC')}
            </span>
            <input
              type="text"
              value={socDraft.evccVehicleName}
              onChange={(e) => setSocDraft({ ...socDraft, evccVehicleName: e.target.value })}
              className="h-10 w-full rounded-xl border border-white/10 bg-field px-3 text-slate-100"
            />
          </label>
        </div>
      )}

      {socDraft.provider === 'webhook' && (
        <div className="rounded-2xl bg-card p-4 space-y-2">
          <div className="font-semibold text-white">
            {t(
              'Webhook / WiCAN Pro OBD2 / CarConnectivity Endpunkt',
              'Webhook / WiCAN Pro OBD2 / CarConnectivity Endpoint',
            )}
          </div>
          <p className="text-slate-400">
            {t(
              'Unterstützt SoC, GPS, Ladeleistung und HV-Akkutemperatur (fließt direkt in die Ladekurve ein). Ein fertiger Docker-/Portainer-Stack liegt in ',
              'Supports SoC, GPS, charging power, and HV battery temperature (fed directly into the charging curve). Ready-to-use Docker stack in ',
            )}
            <code className="text-slate-200">docker-compose.telemetry.yml</code>.
          </p>
          <pre className="overflow-x-auto rounded-xl bg-field p-3 text-[11px] text-brand">
            {`POST ${originUrl}/api/telemetry/push
Content-Type: application/json

{
  "soc": 78,
  "batteryTempC": 14.5,
  "isCharging": false,
  "lat": 47.0707,
  "lng": 15.4395,
  "source": "WiCAN Pro"
}`}
          </pre>
        </div>
      )}

      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => {
            onSaveLiveSocConfig(socDraft);
            setSocResult({
              ok: true,
              message: t('Live-SoC Einstellungen gespeichert.', 'Live SoC settings saved.'),
            });
          }}
          className="h-10 rounded-full bg-card px-4 font-semibold text-white hover:bg-card-hover cursor-pointer"
        >
          {t('Speichern', 'Save')}
        </button>
        {socDraft.provider !== 'none' && (
          <button
            type="button"
            onClick={testLiveSoc}
            disabled={testingSoc}
            className="flex h-10 items-center gap-1.5 rounded-full bg-brand-fill px-4 font-bold text-on-brand-fill hover:bg-brand-fill-hover disabled:opacity-50 cursor-pointer"
          >
            {testingSoc && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            {t('Testen & SoC laden', 'Test & Fetch SoC')}
          </button>
        )}
      </div>

      {socResult && (
        <div
          className={`flex items-center gap-2 rounded-xl border px-3 py-2 ${
            socResult.ok
              ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
              : 'border-rose-500/40 bg-rose-500/10 text-rose-300'
          }`}
        >
          {socResult.ok ? (
            <CheckCircle2 className="h-4 w-4 shrink-0" />
          ) : (
            <XCircle className="h-4 w-4 shrink-0" />
          )}
          <span>{serverText(socResult.message)}</span>
        </div>
      )}
    </div>
  );
}
