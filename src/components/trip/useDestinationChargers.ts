import { useEffect, useRef, useState } from 'react';
import type { ChargerStation, LatLng } from '../../../shared/types';
import { apiFetch, readJson } from '../../lib/apiClient';
import { useI18n } from '../../lib/i18n';

interface DestinationChargerOptions {
  destination: LatLng;
  tomtomKey?: string;
  econtrolKey?: string;
}

export function useDestinationChargers({
  destination,
  tomtomKey,
  econtrolKey,
}: DestinationChargerOptions) {
  const { t } = useI18n();
  const key = JSON.stringify([destination.lat, destination.lng, tomtomKey, econtrolKey]);
  const [result, setResult] = useState<{
    key: string;
    chargers?: ChargerStation[];
    error?: string;
  }>();
  const [pendingKey, setPendingKey] = useState<string>();
  const current = result?.key === key ? result : undefined;
  const chargers = current?.chargers ?? null;
  const request = useRef<AbortController | null>(null);

  useEffect(() => {
    setPendingKey(undefined);
    setResult(undefined);
    return () => request.current?.abort();
  }, [key]);

  const onToggleLoad = async () => {
    if (chargers !== null) {
      setResult(undefined);
      return;
    }
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setPendingKey(key);
    setResult(undefined);
    try {
      const res = await apiFetch('/api/chargers/nearby', {
        method: 'POST',
        signal: controller.signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          lat: destination.lat,
          lng: destination.lng,
          radiusM: 1600,
          tomtomApiKey: tomtomKey || undefined,
          econtrolApiKey: econtrolKey || undefined,
        }),
      });
      const data = await readJson<{ chargers?: ChargerStation[] }>(res);
      if (!controller.signal.aborted) setResult({ key, chargers: data.chargers ?? [] });
    } catch (e) {
      if (!controller.signal.aborted) {
        setResult({
          key,
          error:
            e instanceof Error
              ? e.message
              : t(
                  'Ladestationen konnten nicht geladen werden.',
                  'Could not load charging stations.',
                ),
        });
      }
    } finally {
      if (!controller.signal.aborted) setPendingKey(undefined);
    }
  };

  return { chargers, loading: pendingKey === key, error: current?.error, onToggleLoad };
}
