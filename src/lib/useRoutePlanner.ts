import { useEffect, useRef, useState } from 'react';
import { buildActiveCarRoute } from '../../shared/activeRoute';
import { routeStatus } from '../../shared/journey';
import type { RoutePlanRequest, RoutePlanResponse } from '../../shared/types';
import { LatestRequest } from './planning';
import { apiFetch, readJson, sendActiveRouteApi } from './apiClient';
import { localized } from './i18n';
import { serverText } from './serverTexts';
import type { TripSession } from './tripSession';

export type DriveReplan = 'automatic' | 'manual';

function checkDrivePlan(data: RoutePlanResponse, payload: RoutePlanRequest, mode: DriveReplan) {
  const status = routeStatus(data, payload.options, payload.lockedChargerIds);
  if (status === 'ready') return;
  if (status === 'reserve') {
    // Background replans must never interrupt the drive with a confirmation dialog.
    if (
      mode === 'manual' &&
      window.confirm(
        localized(
          'Die neue Route unterschreitet deine Reserve. Mit reduzierter Reserve fortfahren?',
          'The new route drops below your reserve. Continue with reduced reserve?',
        ),
      )
    )
      return;
    throw new Error(
      localized(
        'Reserve unterschritten. Zum Bestätigen bitte manuell neu planen.',
        'Below reserve. Replan manually to confirm.',
      ),
    );
  }
  throw new Error(
    status === 'unreachable'
      ? localized('Neue Route nicht erreichbar.', 'New route unreachable.')
      : localized('Neue Route unvollständig.', 'New route incomplete.'),
  );
}

export function useRoutePlanner(restored: TripSession | null = null) {
  const requests = useRef(new LatestRequest());
  const [plan, setPlan] = useState<RoutePlanResponse | null>(restored?.plan ?? null);
  const [planning, setPlanning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [plannedInputs, setPlannedInputs] = useState(restored?.plannedInputs ?? '');
  const [adjustment, setAdjustment] = useState(restored?.adjustment ?? 0);
  useEffect(() => () => requests.current.cancel(), []);

  function cancel() {
    requests.current.cancel();
    setPlanning(false);
    setError(null);
  }

  async function calculate(payload: RoutePlanRequest, inputs: string, drive?: DriveReplan) {
    const signal = requests.current.start();
    setPlanning(true);
    setError(null);
    const timeout = AbortSignal.timeout(90000);
    const requestSignal = AbortSignal.any([signal, timeout]);
    try {
      const response = await apiFetch('/api/route/plan', {
        signal: requestSignal,
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await readJson<RoutePlanResponse & { error?: string }>(response);
      requestSignal.throwIfAborted();
      if (data.error) throw new Error(serverText(data.error));
      if (
        !data.summary ||
        !Array.isArray(data.geometry) ||
        !Array.isArray(data.profile) ||
        !Array.isArray(data.chargingStops)
      )
        throw new Error(localized('Unvollständige Routendaten.', 'Incomplete route data.'));
      if (drive) {
        checkDrivePlan(data, payload, drive);
        const handoff = await sendActiveRouteApi(buildActiveCarRoute(data, payload.options), {
          signal: requestSignal,
        });
        requestSignal.throwIfAborted();
        if (handoff.status === 'error') throw new Error(handoff.error);
      }
      setPlan(data);
      setPlannedInputs(inputs);
      setAdjustment(payload.vehicle.consumptionAdjustmentPct);
      return data;
    } catch (e) {
      if (signal.aborted) return;
      setError(
        timeout.aborted
          ? localized('Zeitüberschreitung bei der Routenplanung.', 'Route planning timed out.')
          : e instanceof Error
            ? e.message
            : localized('Routenberechnung fehlgeschlagen.', 'Route calculation failed.'),
      );
      return null;
    } finally {
      if (!signal.aborted) setPlanning(false);
    }
  }
  return { plan, setPlan, planning, plannedInputs, adjustment, error, setError, cancel, calculate };
}
