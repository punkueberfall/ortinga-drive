import type { SettingsModalProps } from './types';
import type { useApiSettings } from './useApiSettings';
import { CheckCircle2, Globe, Loader2, XCircle } from 'lucide-react';
import { useI18n } from '../../lib/i18n';
import { serverText } from '../../lib/serverTexts';
import { ServerAccessSection } from './ServerAccessSection';
import { setDevMode, useDevModeSetting } from '../../lib/devMode';

export function ApiSettings({
  model,
  tomtomKey,
  onSaveTomTomKey,
  econtrolKey,
  onSaveEControlKey,
  onSaveOcmKey,
  serverTomTomActive,
  serverEControlActive,
  serverOcmActive,
}: { model: ReturnType<typeof useApiSettings> } & Pick<
  SettingsModalProps,
  | 'tomtomKey'
  | 'onSaveTomTomKey'
  | 'econtrolKey'
  | 'onSaveEControlKey'
  | 'onSaveOcmKey'
  | 'serverTomTomActive'
  | 'serverEControlActive'
  | 'serverOcmActive'
>) {
  const {
    keyDraft,
    setKeyDraft,
    testingKey,
    keyResult,
    setKeyResult,
    ecDraft,
    setEcDraft,
    testingEc,
    ecResult,
    setEcResult,
    ocmDraft,
    setOcmDraft,
    ocmSaved,
    setOcmSaved,
    testTomTom,
    testEControl,
  } = model;
  const { lang, setLang, t } = useI18n();
  const originUrl =
    typeof window !== 'undefined' ? window.location.origin : 'https://drive.example.com';
  return (
    <div className="space-y-5 text-xs">
      {/* Language Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-card p-4">
        <div className="flex items-center gap-2.5">
          <Globe className="h-4 w-4 shrink-0 text-sky-400" aria-hidden="true" />
          <div>
            <div className="text-sm font-bold text-white">
              {t('Sprache / Language', 'Language / Sprache')}
            </div>
            <p className="text-slate-400">
              {t(
                'Oberfläche zwischen Deutsch und Englisch umschalten.',
                'Switch the app interface between English and German.',
              )}
            </p>
          </div>
        </div>
        <div
          role="group"
          aria-label={t('Sprache auswählen', 'Select language')}
          className="grid shrink-0 grid-cols-2 rounded-xl border border-white/10 bg-field p-1 text-xs"
        >
          <button
            type="button"
            aria-pressed={lang === 'de'}
            onClick={() => setLang('de')}
            className={`rounded-lg px-3 py-1.5 font-semibold transition cursor-pointer ${
              lang === 'de' ? 'bg-brand-fill text-on-brand-fill' : 'text-slate-300 hover:text-white'
            }`}
          >
            Deutsch
          </button>
          <button
            type="button"
            aria-pressed={lang === 'en'}
            onClick={() => setLang('en')}
            className={`rounded-lg px-3 py-1.5 font-semibold transition cursor-pointer ${
              lang === 'en' ? 'bg-brand-fill text-on-brand-fill' : 'text-slate-300 hover:text-white'
            }`}
          >
            English
          </button>
        </div>
      </div>

      <ServerAccessSection />
      <DevModeSwitch />
      {/* 1. TomTom Section */}
      <div className="rounded-2xl bg-card p-4 space-y-3">
        <div>
          <div className="flex items-center gap-2 text-sm font-bold text-white">
            <span>
              {t(
                'TomTom Developer API (Live-Verkehr & Live-Belegung)',
                'TomTom Developer API (Live Traffic & Availability)',
              )}
            </span>
            {serverTomTomActive && (
              <span className="rounded-full bg-brand-fill/15 px-2 py-0.5 text-[10px] font-bold text-brand">
                {t('Server-Secret aktiv', 'Server secret active')}
              </span>
            )}
          </div>
          <p className="mt-1 text-slate-400">
            {t('Kostenlos bis 2.500 Anfragen/Tag unter ', 'Free up to 2,500 requests/day at ')}
            <a
              href="https://developer.tomtom.com/"
              target="_blank"
              rel="noreferrer"
              className="text-sky-400 underline"
            >
              developer.tomtom.com
            </a>
            .
          </p>
        </div>

        <div className="flex gap-2">
          <input
            type="password"
            placeholder={
              serverTomTomActive
                ? t(
                    'Server-Secret aktiv (optional überschreiben)...',
                    'Server secret active (optional override)...',
                  )
                : t('TomTom API-Key...', 'TomTom API key...')
            }
            value={keyDraft}
            onChange={(e) => setKeyDraft(e.target.value)}
            className="h-10 flex-1 rounded-xl border border-white/10 bg-field px-3 text-sm text-slate-100 outline-none focus:border-brand"
          />
          <button
            type="button"
            onClick={testTomTom}
            disabled={testingKey || (!keyDraft.trim() && !serverTomTomActive)}
            className="flex h-10 items-center gap-1.5 rounded-xl bg-brand-fill px-4 font-bold text-on-brand-fill hover:bg-brand-fill-hover disabled:opacity-50 cursor-pointer"
          >
            {testingKey && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            {!keyDraft.trim() && serverTomTomActive
              ? t('Server-Key testen', 'Test server key')
              : t('Testen & Speichern', 'Test & Save')}
          </button>
        </div>

        {keyResult && (
          <div
            className={`flex items-center gap-2 rounded-xl border px-3 py-2 ${
              keyResult.ok
                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                : 'border-rose-500/40 bg-rose-500/10 text-rose-300'
            }`}
          >
            {keyResult.ok ? (
              <CheckCircle2 className="h-4 w-4 shrink-0" />
            ) : (
              <XCircle className="h-4 w-4 shrink-0" />
            )}
            <span>{serverText(keyResult.message)}</span>
          </div>
        )}

        {tomtomKey && (
          <button
            type="button"
            onClick={() => {
              setKeyDraft('');
              onSaveTomTomKey('');
              setKeyResult(null);
            }}
            className="text-rose-400 hover:underline cursor-pointer"
          >
            {t('TomTom Key aus Browser entfernen', 'Remove TomTom key from browser')}
          </button>
        )}
      </div>

      {/* 2. E-Control Austria Section */}
      <div className="rounded-2xl bg-card p-4 space-y-3">
        <div>
          <div className="flex flex-wrap items-center gap-2 text-sm font-bold text-white">
            <span>
              {t(
                'E-Control Österreich API (Ad-hoc Live-Preise & AT-Säulen)',
                'E-Control Austria API (Live Ad-hoc Prices & Status)',
              )}
            </span>
            {serverEControlActive ? (
              <span className="rounded-full bg-brand-fill/15 px-2 py-0.5 text-[10px] font-bold text-brand">
                {t('Server-Secret aktiv', 'Server secret active')}
              </span>
            ) : (
              <span className="rounded-full bg-sky-500/15 px-2 py-0.5 text-[10px] font-bold text-sky-300">
                {t('AT Gratis', 'AT Free')}
              </span>
            )}
          </div>
          <p className="mt-1 text-slate-400">
            {t(
              'Offizielle österreichische Ladestellen-API (',
              'Official Austrian charging directory API (',
            )}
            <a
              href="https://admin.ladestellen.at/#/api/registrieren"
              target="_blank"
              rel="noreferrer"
              className="text-sky-400 underline"
            >
              admin.ladestellen.at
            </a>
            , Domain <code className="text-slate-200">{originUrl.replace(/^https?:\/\//, '')}</code>
            ).{' '}
            {t(
              'Liefert gesetzliche Ad-hoc-Livepreise & Live-Status an österreichischen Ladestopps.',
              'Provides official live ad-hoc prices & stall status across Austria.',
            )}
          </p>
        </div>

        <div className="flex gap-2">
          <input
            type="password"
            placeholder={
              serverEControlActive
                ? t(
                    'Server-Secret aktiv (optional überschreiben)...',
                    'Server secret active (optional override)...',
                  )
                : t('E-Control API-Key...', 'E-Control API key...')
            }
            value={ecDraft}
            onChange={(e) => setEcDraft(e.target.value)}
            className="h-10 flex-1 rounded-xl border border-white/10 bg-field px-3 text-sm text-slate-100 outline-none focus:border-brand"
          />
          <button
            type="button"
            onClick={testEControl}
            disabled={testingEc || (!ecDraft.trim() && !serverEControlActive)}
            className="flex h-10 items-center gap-1.5 rounded-xl bg-brand-fill px-4 font-bold text-on-brand-fill hover:bg-brand-fill-hover disabled:opacity-50 cursor-pointer"
          >
            {testingEc && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            {!ecDraft.trim() && serverEControlActive
              ? t('Server-Key testen', 'Test server key')
              : t('Testen & Speichern', 'Test & Save')}
          </button>
        </div>

        {ecResult && (
          <div
            className={`flex items-center gap-2 rounded-xl border px-3 py-2 ${
              ecResult.ok
                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                : 'border-rose-500/40 bg-rose-500/10 text-rose-300'
            }`}
          >
            {ecResult.ok ? (
              <CheckCircle2 className="h-4 w-4 shrink-0" />
            ) : (
              <XCircle className="h-4 w-4 shrink-0" />
            )}
            <span>{serverText(ecResult.message)}</span>
          </div>
        )}

        {econtrolKey && (
          <button
            type="button"
            onClick={() => {
              setEcDraft('');
              onSaveEControlKey('');
              setEcResult(null);
            }}
            className="text-rose-400 hover:underline cursor-pointer"
          >
            {t('E-Control Key aus Browser entfernen', 'Remove E-Control key from browser')}
          </button>
        )}
      </div>

      {/* 3. Open Charge Map (EU Holiday Coverage: IT, HR, SI, DE, CH) */}
      <div className="rounded-2xl bg-card p-4 space-y-3">
        <div>
          <div className="flex flex-wrap items-center gap-2 text-sm font-bold text-white">
            <span>
              {t(
                'Open Charge Map API (EU-Abdeckung: IT / HR / SI / DE)',
                'Open Charge Map API (EU Coverage: IT / HR / SI / DE)',
              )}
            </span>
            {serverOcmActive ? (
              <span className="rounded-full bg-brand-fill/15 px-2 py-0.5 text-[10px] font-bold text-brand">
                {t('Server-Secret aktiv', 'Server secret active')}
              </span>
            ) : (
              <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold text-amber-300">
                {t('Optional / Gratis', 'Optional / Free')}
              </span>
            )}
          </div>
          <p className="mt-1 text-slate-400">
            {t(
              'Ergänzt TomTom/OSM im EU-Ausland mit echten Stall-Zahlen & Community-Infos (',
              'Augments TomTom/OSM across Europe with stall counts & community data (',
            )}
            <a
              href="https://openchargemap.org/site/develop/api"
              target="_blank"
              rel="noreferrer"
              className="text-sky-400 underline"
            >
              openchargemap.org
            </a>
            ).
          </p>
        </div>

        <div className="flex gap-2">
          <input
            type="password"
            placeholder={
              serverOcmActive
                ? t(
                    'Server-Secret aktiv (optional überschreiben)...',
                    'Server secret active (optional override)...',
                  )
                : t(
                    'Open Charge Map API-Key (optional)...',
                    'Open Charge Map API key (optional)...',
                  )
            }
            value={ocmDraft}
            onChange={(e) => {
              setOcmDraft(e.target.value);
              setOcmSaved(false);
            }}
            className="h-10 flex-1 rounded-xl border border-white/10 bg-field px-3 text-sm text-slate-100 outline-none focus:border-brand"
          />
          <button
            type="button"
            onClick={() => {
              onSaveOcmKey(ocmDraft);
              setOcmSaved(true);
            }}
            className="flex h-10 items-center gap-1.5 rounded-xl bg-inverse px-4 font-bold text-on-inverse hover:bg-inverse-hover cursor-pointer"
          >
            {t('Speichern', 'Save')}
          </button>
        </div>
        {ocmSaved && (
          <div className="text-[11px] font-semibold text-emerald-300">
            ✓ {t('Open Charge Map Key gespeichert.', 'Open Charge Map key saved.')}
          </div>
        )}
      </div>
    </div>
  );
}
function DevModeSwitch() {
  const { t } = useI18n();
  const on = useDevModeSetting();
  return (
    <label className="flex items-center justify-between gap-3 rounded-2xl border border-white/10 bg-card p-4">
      <span>
        <span className="block text-sm font-semibold text-white">
          {t('Entwickler-Funktionen', 'Developer Features')}
        </span>
        <span className="block text-slate-400">
          {t(
            'Zeigt den Android-Auto- und Bolus-Simulator in der Werkzeugleiste.',
            'Shows the Android Auto & Bolus simulator in the toolbar.',
          )}
        </span>
      </span>
      <input
        type="checkbox"
        checked={on}
        onChange={(e) => setDevMode(e.target.checked)}
        className="h-5 w-5 accent-[var(--brand-fill)]"
      />
    </label>
  );
}
