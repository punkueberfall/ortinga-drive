import type { SettingsModalProps } from './types';

import { useState } from 'react';
import { localized } from '../../lib/i18n';
import { apiFetch, readJson } from '../../lib/apiClient';

export function useApiSettings({
  tomtomKey,
  onSaveTomTomKey,
  econtrolKey,
  onSaveEControlKey,
  ocmKey,
}: Pick<
  SettingsModalProps,
  'tomtomKey' | 'onSaveTomTomKey' | 'econtrolKey' | 'onSaveEControlKey' | 'ocmKey'
>) {
  // TomTom state
  const [keyDraft, setKeyDraft] = useState(tomtomKey);
  const [testingKey, setTestingKey] = useState(false);
  const [keyResult, setKeyResult] = useState<{ ok: boolean; message: string } | null>(null);

  // E-Control Austria state
  const [ecDraft, setEcDraft] = useState(econtrolKey);
  const [testingEc, setTestingEc] = useState(false);
  const [ecResult, setEcResult] = useState<{ ok: boolean; message: string } | null>(null);

  // Open Charge Map (EU holiday coverage)
  const [ocmDraft, setOcmDraft] = useState(ocmKey);
  const [ocmSaved, setOcmSaved] = useState(false);

  const testTomTom = async () => {
    setTestingKey(true);
    setKeyResult(null);
    try {
      const res = await apiFetch('/api/test-tomtom', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ apiKey: keyDraft }),
      });
      const data = await readJson<{ ok: boolean; message: string }>(res);
      setKeyResult(data);
      if (data.ok) {
        onSaveTomTomKey(keyDraft);
      }
    } catch (e) {
      setKeyResult({
        ok: false,
        message:
          e instanceof Error
            ? e.message
            : localized('Server nicht erreichbar.', 'Server unreachable.'),
      });
    } finally {
      setTestingKey(false);
    }
  };

  const testEControl = async () => {
    setTestingEc(true);
    setEcResult(null);
    try {
      const res = await apiFetch('/api/test-econtrol', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ apiKey: ecDraft }),
      });
      const data = await readJson<{ ok: boolean; message: string }>(res);
      setEcResult(data);
      if (data.ok) {
        onSaveEControlKey(ecDraft);
      }
    } catch (e) {
      setEcResult({
        ok: false,
        message:
          e instanceof Error
            ? e.message
            : localized('Server nicht erreichbar.', 'Server unreachable.'),
      });
    } finally {
      setTestingEc(false);
    }
  };

  return {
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
  };
}
