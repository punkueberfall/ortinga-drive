import type {
  DistanceIntervalKm,
  ReachabilityFailureReason,
  RouteAlternativeOption,
  RoutePlanDiagnostics,
  RoutePlanResponse,
  RouteStatus,
  SpeedTradeoffOption,
} from '../../shared/types';
import { getLanguage, type AppLanguage } from './i18n';

export type DiagnosticActionKind = 'retry' | 'filters';

export type ReachabilityAlertKind =
  | ReachabilityFailureReason
  | 'reserve'
  | 'incomplete_route'
  | 'legacy_missing_chargers'
  | 'legacy_unreachable';

export interface ReachabilityPresentation {
  kind: ReachabilityAlertKind;
  tone: 'amber' | 'rose';
  title: string;
  guidance: string;
  gapLabel: string | null;
  filteredOutCount: number;
  provisional: boolean;
  canStart: boolean;
  primaryAction: DiagnosticActionKind;
  primaryActionLabel: string;
  secondaryAction: DiagnosticActionKind | null;
  secondaryActionLabel: string | null;
}

export interface SpeedOptionView {
  option: SpeedTradeoffOption;
  effectiveStatus: RouteStatus;
  selectable: boolean;
  isFastest: boolean;
  provisional: boolean;
  statusLabel: string | null;
}

export interface SpeedComparisonView {
  items: SpeedOptionView[];
  hasReadyOption: boolean;
  footerMessage: string | null;
}

type PlanDiagnosticSlice = Pick<
  RoutePlanResponse,
  'diagnostics' | 'chargerProvider' | 'chargingStops' | 'summary'
>;

export function hasIncompleteChargerData(plan: Pick<RoutePlanResponse, 'diagnostics'>): boolean {
  return Boolean(
    plan.diagnostics?.incompleteChargerData ||
    plan.diagnostics?.reason === 'incomplete_charger_data',
  );
}

export function isProvisionalPlan(
  plan: Pick<RoutePlanResponse, 'diagnostics' | 'summary'>,
  status: RouteStatus,
): boolean {
  if (status === 'unreachable' || status === 'incomplete') return true;
  if (
    hasIncompleteChargerData(plan) &&
    (!plan.summary.reachableWithoutCharging || status !== 'ready')
  ) {
    return true;
  }
  return false;
}

export function formatGapIntervalKm(interval?: DistanceIntervalKm | null): string | null {
  if (!interval) return null;
  const { startKm, endKm } = interval;
  if (!Number.isFinite(startKm) || !Number.isFinite(endKm)) return null;
  const start = Math.max(0, Math.round(startKm));
  const end = Math.max(start, Math.round(endKm));
  return start === end ? `km ${start}` : `km ${start}–${end}`;
}

export function resolveDiagnosticGapLabel(diagnostics?: RoutePlanDiagnostics): string | null {
  if (!diagnostics) return null;
  return (
    formatGapIntervalKm(diagnostics.gapIntervalKm) ??
    formatGapIntervalKm(diagnostics.uncoveredIntervalsKm?.[0])
  );
}

export function describeReachability(
  plan: PlanDiagnosticSlice,
  status: RouteStatus,
  options?: { lang?: AppLanguage; reserveAccepted?: boolean },
): ReachabilityPresentation | null {
  const lang = options?.lang ?? getLanguage();
  const tr = (de: string, en: string) => (lang === 'en' ? en : de);
  const provisional = isProvisionalPlan(plan, status);
  const canStart =
    status === 'ready' || (status === 'reserve' && Boolean(options?.reserveAccepted));

  if (status === 'ready') return null;

  const diagnostics = plan.diagnostics;
  const gapLabel = resolveDiagnosticGapLabel(diagnostics);
  const filteredOutCount = Math.max(0, Math.round(diagnostics?.filteredOutCount ?? 0));
  const incompleteData = hasIncompleteChargerData(plan);

  const retryPrimary = (retryDe: string, retryEn: string) => ({
    primaryAction: 'retry' as const,
    primaryActionLabel: tr(retryDe, retryEn),
    secondaryAction: 'filters' as const,
    secondaryActionLabel: tr('Ladefilter ändern', 'Change charger filters'),
  });

  const filtersPrimary = () => ({
    primaryAction: 'filters' as const,
    primaryActionLabel: tr('Ladefilter ändern', 'Change charger filters'),
    secondaryAction: 'retry' as const,
    secondaryActionLabel: tr('Neu berechnen', 'Recalculate'),
  });

  if (status === 'reserve') {
    const guidance = incompleteData
      ? tr(
          `Der berechnete Ladestand fällt unter deine Vorgabe und die Ladesuche war unvollständig${gapLabel ? ` (ca. ${gapLabel})` : ''}. Wiederhole die Ladesuche oder passe deine Filter an.`,
          `Projected arrival SoC falls below your configured minimum and charger data was incomplete${gapLabel ? ` (approx. ${gapLabel})` : ''}. Retry the charger search or adjust your filters.`,
        )
      : tr(
          'Der berechnete Ladestand fällt unter deine Vorgabe.',
          'Projected arrival SoC falls below your configured minimum.',
        );
    return {
      kind: 'reserve',
      tone: 'amber',
      title: tr('Reserve unterschritten', 'Below reserve target'),
      guidance,
      gapLabel,
      filteredOutCount,
      provisional,
      canStart,
      ...(incompleteData
        ? retryPrimary('Ladesuche wiederholen', 'Retry charger search')
        : filtersPrimary()),
    };
  }

  if (status === 'incomplete' && !incompleteData) {
    return {
      kind: 'incomplete_route',
      tone: 'rose',
      title: tr('Route unvollständig', 'Route incomplete'),
      guidance: tr(
        'Strecke, Zufahrt oder ein festgelegter Ladestopp konnte nicht bestätigt werden.',
        'Route, approach, or a pinned charging stop could not be confirmed.',
      ),
      gapLabel,
      filteredOutCount,
      provisional: true,
      canStart: false,
      ...filtersPrimary(),
    };
  }

  const reason = diagnostics?.reason;

  if (reason === 'incomplete_charger_data' || incompleteData) {
    const guidance = gapLabel
      ? tr(
          `Die Ladesuche konnte nicht alle Stationen entlang der Strecke laden (Lücke bei ca. ${gapLabel}). Die Route ist möglicherweise machbar — starte die Ladesuche erneut.`,
          `Charger search could not load all stations along the route (gap around ${gapLabel}). This route may still be feasible — retry the charger search.`,
        )
      : tr(
          'Die Ladesuche konnte nicht alle Stationen entlang der Strecke laden. Die Route ist möglicherweise machbar — starte die Ladesuche erneut.',
          'Charger search could not load all stations along the route. This route may still be feasible — retry the charger search.',
        );
    return {
      kind: 'incomplete_charger_data',
      tone: 'amber',
      title: tr('Ladedaten unvollständig', 'Incomplete charger data'),
      guidance,
      gapLabel,
      filteredOutCount,
      provisional: true,
      canStart: false,
      ...retryPrimary('Ladesuche wiederholen', 'Retry charger search'),
    };
  }

  if (reason === 'excluded_or_filtered_stations' || (!reason && filteredOutCount > 0)) {
    const deCount =
      filteredOutCount === 1
        ? 'wurde 1 vorhandene Ladestation'
        : `wurden ${filteredOutCount} vorhandene Ladestationen`;
    const enCount =
      filteredOutCount === 1
        ? '1 available charging station was'
        : `${filteredOutCount} available charging stations were`;
    const guidance =
      filteredOutCount > 0 && gapLabel
        ? tr(
            `Im Abschnitt ca. ${gapLabel} ${deCount} durch deine Filter oder Ausschlüsse übersprungen. Senke die Mindest-Ladeleistung, deaktiviere „Nur meine Ladekarten“ oder erlaube gemiedene Lader.`,
            `Around ${gapLabel}, ${enCount} skipped by your filters or exclusions. Lower minimum power, turn off “My charging cards only”, or re-enable avoided chargers.`,
          )
        : filteredOutCount > 0
          ? tr(
              `${filteredOutCount === 1 ? '1 vorhandene Ladestation wurde' : `${filteredOutCount} vorhandene Ladestationen wurden`} durch deine Filter oder Ausschlüsse übersprungen. Senke die Mindest-Ladeleistung, deaktiviere „Nur meine Ladekarten“ oder erlaube gemiedene Lader.`,
              `${enCount} skipped by your filters or exclusions. Lower minimum power, turn off “My charging cards only”, or re-enable avoided chargers.`,
            )
          : tr(
              `Vorhandene Ladestationen${gapLabel ? ` im Abschnitt ca. ${gapLabel}` : ''} wurden durch deine Filter oder Ausschlüsse übersprungen. Senke die Mindest-Ladeleistung, deaktiviere „Nur meine Ladekarten“ oder erlaube gemiedene Lader.`,
              `Available charging stations${gapLabel ? ` around ${gapLabel}` : ''} were skipped by your filters or exclusions. Lower minimum power, turn off “My charging cards only”, or re-enable avoided chargers.`,
            );
    return {
      kind: 'excluded_or_filtered_stations',
      tone: 'rose',
      title: tr('Ladestationen durch Filter ausgeschlossen', 'Chargers excluded by filters'),
      guidance,
      gapLabel,
      filteredOutCount,
      provisional: true,
      canStart: false,
      ...filtersPrimary(),
    };
  }

  if (reason === 'no_chargers_found') {
    const guidance = gapLabel
      ? tr(
          `Die Reichweite reicht nicht bis zum Ziel und entlang der Strecke (ca. ${gapLabel}) wurden keine CCS-Schnelllader gefunden. Prüfe eine Alternativroute, Zwischenziele oder suche erneut.`,
          `Range is not sufficient to reach the destination and no CCS fast chargers were found along the corridor (approx. ${gapLabel}). Try an alternative route, add a waypoint, or search again.`,
        )
      : tr(
          'Die Reichweite reicht nicht bis zum Ziel und entlang der Strecke wurden keine CCS-Schnelllader gefunden. Prüfe eine Alternativroute, Zwischenziele oder suche erneut.',
          'Range is not sufficient to reach the destination and no CCS fast chargers were found along the corridor. Try an alternative route, add a waypoint, or search again.',
        );
    return {
      kind: 'no_chargers_found',
      tone: 'rose',
      title: tr('Keine Schnelllader entlang der Route', 'No fast chargers found along route'),
      guidance,
      gapLabel,
      filteredOutCount,
      provisional: true,
      canStart: false,
      ...retryPrimary('Ladesuche wiederholen', 'Retry charger search'),
    };
  }

  if (reason === 'infeasible_leg') {
    const guidance = gapLabel
      ? tr(
          `Der Abschnitt ca. ${gapLabel} übersteigt die nutzbare Reichweite trotz vollständiger Ladedaten. Senke das Autobahntempo, erhöhe den Start-SoC oder reduziere die Mindestreserve.`,
          `The section around ${gapLabel} exceeds usable range despite complete charger data. Lower highway speed, raise start SoC, or reduce minimum reserve.`,
        )
      : tr(
          'Mindestens eine Etappe übersteigt die nutzbare Reichweite trotz vollständiger Ladedaten. Senke das Autobahntempo, erhöhe den Start-SoC oder reduziere die Mindestreserve.',
          'At least one leg exceeds usable range despite complete charger data. Lower highway speed, raise start SoC, or reduce minimum reserve.',
        );
    return {
      kind: 'infeasible_leg',
      tone: 'rose',
      title: tr(
        'Etappe mit aktuellen Vorgaben nicht schaffbar',
        'Leg infeasible under current settings',
      ),
      guidance,
      gapLabel,
      filteredOutCount,
      provisional: true,
      canStart: false,
      ...filtersPrimary(),
    };
  }

  const legacyMissingChargers = plan.chargerProvider === 'none' && plan.chargingStops.length === 0;
  if (legacyMissingChargers) {
    return {
      kind: 'legacy_missing_chargers',
      tone: 'rose',
      title: tr('Ladestopp erforderlich', 'Charging stop required'),
      guidance: tr(
        'Die Reichweite reicht nicht bis zum Ziel. Für diese Strecke liegen keine passenden Ladestationen vor.',
        'Range is not sufficient to reach the destination. No matching chargers were found along this route.',
      ),
      gapLabel: null,
      filteredOutCount: 0,
      provisional: true,
      canStart: false,
      ...retryPrimary('Ladestationen erneut suchen', 'Search chargers again'),
    };
  }

  return {
    kind: 'legacy_unreachable',
    tone: 'rose',
    title: tr('Ziel nicht erreichbar', 'Destination unreachable'),
    guidance: tr(
      'Der Akku reicht für mindestens eine Etappe nicht aus. Prüfe Startladung, Tempo oder Ladefilter.',
      'Battery is not sufficient for at least one leg. Check start SoC, speed, or charger filters.',
    ),
    gapLabel: null,
    filteredOutCount: 0,
    provisional: true,
    canStart: false,
    ...filtersPrimary(),
  };
}

export function evaluateSpeedComparison(
  speedOptions: SpeedTradeoffOption[],
  plan: Pick<RoutePlanResponse, 'diagnostics'>,
  lang: AppLanguage = getLanguage(),
): SpeedComparisonView {
  const tr = (de: string, en: string) => (lang === 'en' ? en : de);
  const incompleteData = hasIncompleteChargerData(plan);

  const normalized = speedOptions.map((opt) => {
    const dependsOnIncompleteChargers =
      incompleteData &&
      (opt.stopCount > 0 ||
        !opt.reachable ||
        opt.status === 'unreachable' ||
        opt.status === 'incomplete');
    const effectiveStatus: RouteStatus = dependsOnIncompleteChargers ? 'incomplete' : opt.status;
    const selectable =
      !dependsOnIncompleteChargers &&
      opt.reachable &&
      (effectiveStatus === 'ready' || effectiveStatus === 'reserve');
    const provisional =
      dependsOnIncompleteChargers ||
      effectiveStatus === 'unreachable' ||
      effectiveStatus === 'incomplete';
    return {
      option: opt,
      dependsOnIncompleteChargers,
      effectiveStatus,
      selectable,
      provisional,
    };
  });

  const readyItems = normalized.filter(
    (item) => item.effectiveStatus === 'ready' && item.selectable,
  );
  const fastestTime =
    readyItems.length > 0
      ? Math.min(...readyItems.map((item) => item.option.totalTripTimeMin))
      : Infinity;

  const items: SpeedOptionView[] = normalized.map((item) => {
    const isFastest =
      item.effectiveStatus === 'ready' &&
      item.selectable &&
      item.option.totalTripTimeMin === fastestTime;
    const statusLabel =
      item.effectiveStatus === 'ready'
        ? null
        : item.effectiveStatus === 'reserve'
          ? tr('Unter Reserve', 'Below reserve')
          : item.effectiveStatus === 'unreachable'
            ? tr('Nicht erreichbar', 'Unreachable')
            : item.dependsOnIncompleteChargers
              ? tr('Ladedaten fehlen', 'Incomplete data')
              : tr('Nicht bestätigt', 'Unconfirmed');
    return {
      option: item.option,
      effectiveStatus: item.effectiveStatus,
      selectable: item.selectable,
      isFastest,
      provisional: item.provisional,
      statusLabel,
    };
  });

  const footerMessage =
    speedOptions.length < 2 || readyItems.length > 0
      ? null
      : incompleteData
        ? tr(
            'Vorläufiger Tempo-Vergleich — Ladedaten sind unvollständig. Bitte Ladesuche wiederholen.',
            'Provisional speed comparison — charger data is incomplete. Please retry the charger search.',
          )
        : tr(
            'Kein vorgeschlagenes Tempo erfüllt alle Vorgaben.',
            'None of these speeds meets all trip requirements.',
          );

  return {
    items,
    hasReadyOption: readyItems.length > 0,
    footerMessage,
  };
}

export function describeAlternativeBadge(params: {
  candidate: Pick<RouteAlternativeOption, 'label' | 'diagnostics' | 'summary'>;
  state: RouteStatus;
  provisional: boolean;
  isFastest: boolean;
  isCheapest: boolean;
  lang?: AppLanguage;
}): string {
  const { candidate, state, provisional, isFastest, isCheapest } = params;
  const lang = params.lang ?? getLanguage();
  const tr = (de: string, en: string) => (lang === 'en' ? en : de);

  if (state === 'reserve') {
    return provisional
      ? tr('Unter Reserve · vorläufig', 'Below reserve · provisional')
      : tr('Unter Reserve', 'Below reserve');
  }
  if (state === 'unreachable') {
    return hasIncompleteChargerData(candidate)
      ? tr('Ladedaten fehlen', 'Incomplete data')
      : tr('Nicht erreichbar', 'Unreachable');
  }
  if (state === 'incomplete') {
    return tr('Unvollständig', 'Incomplete');
  }
  if (provisional) {
    return tr('Vorläufig', 'Provisional');
  }
  if (isFastest) return tr('Schnellste', 'Fastest');
  if (isCheapest) return tr('Günstigste', 'Cheapest');
  return candidate.label;
}
