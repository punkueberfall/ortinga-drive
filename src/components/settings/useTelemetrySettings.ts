import type { SettingsModalProps } from './types';

import { useState } from 'react';
import { localized } from '../../lib/i18n';
import { apiFetch, readJson } from '../../lib/apiClient';
import type { LiveSocConfig, LiveSocReading } from '../../../shared/types';

export function useTelemetrySettings({
  liveSocConfig,
  onSaveLiveSocConfig,
  onApplyLiveSoc,
}: Pick<SettingsModalProps, 'liveSocConfig' | 'onSaveLiveSocConfig' | 'onApplyLiveSoc'>) {
  // Live-SoC state
  const [socDraft, setSocDraft] = useState<LiveSocConfig>({ ...liveSocConfig });
  const [testingSoc, setTestingSoc] = useState(false);
  const [socResult, setSocResult] = useState<{ ok: boolean; message: string } | null>(null);

  const testLiveSoc = async () => {
    setTestingSoc(true);
    setSocResult(null);
    onSaveLiveSocConfig(socDraft);
    try {
      const res = await apiFetch('/api/live-soc/fetch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(socDraft),
      });
      type SocResponse = { ok: boolean; reading?: LiveSocReading; error?: string };
      const data = await readJson<SocResponse>(res).catch((e: unknown): SocResponse => ({
        ok: false,
        error:
          e instanceof Error
            ? e.message
            : localized('Live-SoC Abruf fehlgeschlagen.', 'Could not fetch the live charge.'),
      }));
      if (data.ok && data.reading) {
        setSocResult({
          ok: true,
          message: localized(
            `Verbunden! Aktueller SoC: ${data.reading.socPct}% (${data.reading.source})`,
            `Connected. Current charge: ${data.reading.socPct}% (${data.reading.source})`,
          ),
        });
        onApplyLiveSoc(data.reading);
      } else {
        setSocResult({
          ok: false,
          message: data.error || localized('Kein Wert empfangen.', 'No value received.'),
        });
      }
    } catch {
      setSocResult({ ok: false, message: localized('Abruf fehlgeschlagen.', 'Request failed.') });
    } finally {
      setTestingSoc(false);
    }
  };

  return { socDraft, setSocDraft, testingSoc, socResult, setSocResult, testLiveSoc };
}
