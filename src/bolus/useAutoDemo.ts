import type { AndroidAutoDemoModalProps } from './demoTypes';
import { useEffect, useMemo, useState } from 'react';
import { calculateBolusWizard } from './bolusWizard';

type TrendKey =
  'DoubleUp' | 'SingleUp' | 'FortyFiveUp' | 'Flat' | 'FortyFiveDown' | 'SingleDown' | 'DoubleDown';

type CarScreenMode = 'navigation' | 'wizard' | 'confirm';

export const TRENDS: Array<{
  key: TrendKey;
  arrow: string;
  label: string;
  deltaMgDl: number;
}> = [
  { key: 'DoubleUp', arrow: '⇈', label: 'Stark steigend', deltaMgDl: 14 },
  { key: 'SingleUp', arrow: '↑', label: 'Steigend', deltaMgDl: 8 },
  { key: 'FortyFiveUp', arrow: '↗', label: 'Leicht steigend', deltaMgDl: 4 },
  { key: 'Flat', arrow: '→', label: 'Stabil', deltaMgDl: 1 },
  { key: 'FortyFiveDown', arrow: '↘', label: 'Leicht fallend', deltaMgDl: -4 },
  { key: 'SingleDown', arrow: '↓', label: 'Fallend', deltaMgDl: -9 },
  { key: 'DoubleDown', arrow: '⇊', label: 'Stark fallend', deltaMgDl: -16 },
];

export function useAutoDemo({
  plan,
  startSocPct,
  vehicleName,
}: Pick<AndroidAutoDemoModalProps, 'plan' | 'startSocPct' | 'vehicleName'>) {
  // Car UI screen mode (Map/HUD vs Bolus Wizard vs 2-Step Confirm)
  const [screenMode, setScreenMode] = useState<CarScreenMode>('navigation');

  // Glucose / AAPS state
  const [glucoseMgDl, setGlucoseMgDl] = useState(124);
  const [trendKey, setTrendKey] = useState<TrendKey>('Flat');
  const [unit, setUnit] = useState<'mg/dL' | 'mmol/L'>('mg/dL');
  const [iobUnits, setIobUnits] = useState(1.1);
  const [cobGrams, setCobGrams] = useState(0);
  const [minutesAgo, setMinutesAgo] = useState(1);
  const [lowThresholdMgDl, setLowThresholdMgDl] = useState(75);
  const [highThresholdMgDl] = useState(180);

  // AAPS Profile & Bolus Wizard state
  const [icrGramsPerUnit, setIcrGramsPerUnit] = useState(10);
  const [isfMgDlPerUnit, setIsfMgDlPerUnit] = useState(40);
  const [targetBgMgDl, setTargetBgMgDl] = useState(110);
  const [maxBolusUnits, setMaxBolusUnits] = useState(8.0);
  const [wizardCarbs, setWizardCarbs] = useState(30);
  const [includeBgCorr, setIncludeBgCorr] = useState(true);
  const [includeIob, setIncludeIob] = useState(true);
  const [includeCob, setIncludeCob] = useState(false);
  const [manualAdjustU, setManualAdjustU] = useState(0);
  const [sentFeedback, setSentFeedback] = useState<string | null>(null);

  // Cockpit / HUD sync & simulated drive
  const [directInsulinEnabled, setDirectInsulinEnabled] = useState(false);
  const [hudSyncEnabled, setHudSyncEnabled] = useState(true);
  const [playing, setPlaying] = useState(true);
  const [progressPct, setProgressPct] = useState(18);
  const [nightscoutUrl, setNightscoutUrl] = useState('');
  const [nsStatus, setNsStatus] = useState<string | null>(null);

  const trend = TRENDS.find((t) => t.key === trendKey) ?? TRENDS[3];

  const wizardCalc = useMemo(
    () =>
      calculateBolusWizard(
        {
          carbsGrams: wizardCarbs,
          currentBgMgDl: glucoseMgDl,
          iobUnits,
          cobGrams,
          includeBgCorrection: includeBgCorr,
          includeIob,
          includeCob,
          manualAdjustUnits: manualAdjustU,
        },
        {
          icrGramsPerUnit,
          isfMgDlPerUnit,
          targetBgMgDl,
          pumpStepUnits: 0.05,
          maxBolusUnits,
          lowGuardMgDl: lowThresholdMgDl,
        },
      ),
    [
      wizardCarbs,
      glucoseMgDl,
      iobUnits,
      cobGrams,
      includeBgCorr,
      includeIob,
      includeCob,
      manualAdjustU,
      icrGramsPerUnit,
      isfMgDlPerUnit,
      targetBgMgDl,
      maxBolusUnits,
      lowThresholdMgDl,
    ],
  );

  useEffect(() => {
    if (!playing) return;
    const id = setInterval(() => {
      setProgressPct((p) => (p >= 100 ? 0 : Number((p + 0.7).toFixed(1))));
    }, 350);
    return () => clearInterval(id);
  }, [playing]);

  const simState = useMemo(() => {
    const totalKm = plan?.summary.totalDistanceKm ?? 296;
    const currentKm = (progressPct / 100) * totalKm;
    const remainingKm = Math.max(0, totalKm - currentKm);

    let currentSoc = Math.max(8, Math.round(startSocPct - progressPct * 0.65));
    let currentSpeedKmh = 126;
    let nextStopName = 'IONITY St. Valentin (350 kW)';
    let distToNextStopKm = Math.max(0, 165 - currentKm);
    let nextStopArrivalSoc = 18;
    let nextStopChargeMin = 19;

    if (plan && plan.profile.length > 1) {
      let closest = plan.profile[0];
      let bestDiff = Infinity;
      for (const pt of plan.profile) {
        const diff = Math.abs(pt.distanceKm - currentKm);
        if (diff < bestDiff) {
          bestDiff = diff;
          closest = pt;
        }
      }
      currentSoc = Math.max(1, Math.round(closest.socPct));
      currentSpeedKmh = Math.round(closest.speedKmh || 120);

      const upcomingStop = plan.chargingStops.find((s) => s.distanceFromStartKm > currentKm + 1);
      if (upcomingStop) {
        nextStopName = `${upcomingStop.station.name} (${upcomingStop.station.maxPowerKw} kW)`;
        distToNextStopKm = Math.max(0, upcomingStop.distanceFromStartKm - currentKm);
        nextStopArrivalSoc = Math.round(upcomingStop.arrivalSocPct);
        nextStopChargeMin = Math.round(upcomingStop.chargeTimeMin);
      } else {
        nextStopName = `Ziel: ${plan.destination.label}`;
        distToNextStopKm = remainingKm;
        nextStopArrivalSoc = Math.round(plan.summary.arrivalSocPct);
        nextStopChargeMin = 0;
      }
    }

    const etaMin = Math.round((remainingKm / Math.max(60, currentSpeedKmh)) * 60);
    const nextTurnDistM = Math.max(150, Math.round((distToNextStopKm % 4.5) * 1000));
    const roadLabel = plan
      ? `A1 Richtung ${plan.destination.label.split(',')[0]}`
      : 'A1 Westautobahn Richtung Salzburg';

    return {
      totalKm,
      currentKm,
      remainingKm,
      currentSoc,
      currentSpeedKmh,
      nextStopName,
      distToNextStopKm,
      nextStopArrivalSoc,
      nextStopChargeMin,
      etaMin,
      nextTurnDistM,
      roadLabel,
    };
  }, [plan, progressPct, startSocPct]);

  const isHypo = glucoseMgDl <= lowThresholdMgDl;
  const isFallingFastNearLow =
    glucoseMgDl <= lowThresholdMgDl + 20 &&
    (trendKey === 'SingleDown' || trendKey === 'DoubleDown');
  const isHyper = glucoseMgDl >= highThresholdMgDl;

  const glucoseTheme = isHypo
    ? { bg: 'bg-rose-600/95', border: 'border-rose-300', text: 'text-white' }
    : isFallingFastNearLow || isHyper
      ? { bg: 'bg-amber-500/95', border: 'border-amber-200', text: 'text-slate-950' }
      : { bg: 'bg-emerald-600/95', border: 'border-emerald-300', text: 'text-white' };

  const showCarAlert = isHypo || isFallingFastNearLow;

  const handleConfirmSendAaps = () => {
    const units = directInsulinEnabled ? wizardCalc.recommendedUnits : 0;
    const carbs = wizardCarbs;
    if (units > 0) {
      setIobUnits((prev) => Number((prev + units).toFixed(2)));
    }
    setCobGrams((prev) => prev + carbs);
    setSentFeedback(
      units > 0
        ? `Simulation: ${units.toFixed(2)} U + ${carbs} g KH eingetragen (keine Abgabe).`
        : `Nur Kohlenhydrate erfasst: ${carbs} g KH (kein Bolus-Eintrag — in Settings AUS).`,
    );
    setManualAdjustU(0);
    setScreenMode('navigation');
    setTimeout(() => setSentFeedback(null), 6500);
  };

  const fetchNightscoutLive = async () => {
    const clean = nightscoutUrl.trim().replace(/\/+$/, '');
    if (!clean) return;
    setNsStatus('Lade Nightscout (BZ + Profil)...');
    try {
      const [entriesRes, profileRes] = await Promise.all([
        fetch(`${clean}/api/v1/entries.json?count=2`),
        fetch(`${clean}/api/v1/profile.json?count=1`).catch(() => null),
      ]);
      if (!entriesRes.ok) throw new Error(`HTTP ${entriesRes.status}`);
      const arr = (await entriesRes.json()) as Array<{
        sgv?: number;
        direction?: string;
        date?: number;
      }>;
      const latest = arr[0];
      if (!latest?.sgv) throw new Error('Keine sgv-Werte gefunden.');
      setGlucoseMgDl(Math.round(latest.sgv));
      if (latest.direction && TRENDS.some((t) => t.key === latest.direction)) {
        setTrendKey(latest.direction as TrendKey);
      }
      if (latest.date) {
        setMinutesAgo(Math.max(0, Math.round((Date.now() - latest.date) / 60000)));
      }
      if (profileRes && profileRes.ok) {
        const profArr = (await profileRes.json()) as Array<{
          defaultProfile?: string;
          store?: Record<
            string,
            {
              carbratio?: Array<{ value: number }>;
              sens?: Array<{ value: number }>;
              target_low?: Array<{ value: number }>;
              target_high?: Array<{ value: number }>;
            }
          >;
        }>;
        const activeName = profArr[0]?.defaultProfile;
        const store = activeName ? profArr[0]?.store?.[activeName] : undefined;
        const cr = store?.carbratio?.[0]?.value;
        const sens = store?.sens?.[0]?.value;
        const tLow = store?.target_low?.[0]?.value;
        const tHigh = store?.target_high?.[0]?.value;
        if (cr) setIcrGramsPerUnit(cr);
        if (sens) setIsfMgDlPerUnit(sens < 20 ? Math.round(sens * 18.0182) : Math.round(sens));
        if (tLow && tHigh) {
          const avg = (tLow + tHigh) / 2;
          setTargetBgMgDl(avg < 20 ? Math.round(avg * 18.0182) : Math.round(avg));
        }
      }
      setNsStatus(`Live übernommen: ${latest.sgv} mg/dL (+ Profil falls freigegeben)`);
    } catch (err) {
      setNsStatus(
        `Direktabruf im Browser blockiert (${err instanceof Error ? err.message : 'CORS'}). In der nativen Android-App funktioniert es direkt ohne CORS.`,
      );
    }
  };

  const surfaceRoutePath = useMemo(() => {
    if (!plan || plan.geometry.length < 4) {
      return 'M 40 245 C 120 230, 175 180, 260 165 C 340 150, 410 110, 495 75';
    }
    const lngs = plan.geometry.map((g) => g[0]);
    const lats = plan.geometry.map((g) => g[1]);
    const minLng = Math.min(...lngs);
    const maxLng = Math.max(...lngs);
    const minLat = Math.min(...lats);
    const maxLat = Math.max(...lats);
    const spanLng = Math.max(0.01, maxLng - minLng);
    const spanLat = Math.max(0.01, maxLat - minLat);

    const stride = Math.max(1, Math.floor(plan.geometry.length / 45));
    const pts: string[] = [];
    for (let i = 0; i < plan.geometry.length; i += stride) {
      const [lng, lat] = plan.geometry[i];
      const x = 45 + ((lng - minLng) / spanLng) * 440;
      const y = 250 - ((lat - minLat) / spanLat) * 185;
      pts.push(`${pts.length === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`);
    }
    return pts.join(' ');
  }, [plan]);
  return {
    screenMode,
    setScreenMode,
    glucoseMgDl,
    setGlucoseMgDl,
    trendKey,
    setTrendKey,
    unit,
    setUnit,
    iobUnits,
    setIobUnits,
    cobGrams,
    minutesAgo,
    lowThresholdMgDl,
    setLowThresholdMgDl,
    icrGramsPerUnit,
    setIcrGramsPerUnit,
    isfMgDlPerUnit,
    setIsfMgDlPerUnit,
    targetBgMgDl,
    setTargetBgMgDl,
    maxBolusUnits,
    setMaxBolusUnits,
    wizardCarbs,
    setWizardCarbs,
    includeBgCorr,
    setIncludeBgCorr,
    includeIob,
    setIncludeIob,
    includeCob,
    setIncludeCob,
    setManualAdjustU,
    sentFeedback,
    setSentFeedback,
    directInsulinEnabled,
    setDirectInsulinEnabled,
    hudSyncEnabled,
    setHudSyncEnabled,
    playing,
    setPlaying,
    progressPct,
    setProgressPct,
    nightscoutUrl,
    setNightscoutUrl,
    nsStatus,
    trend,
    wizardCalc,
    simState,
    isHypo,
    isFallingFastNearLow,
    isHyper,
    glucoseTheme,
    showCarAlert,
    handleConfirmSendAaps,
    fetchNightscoutLive,
    surfaceRoutePath,
    vehicleName,
  };
}
export type AutoDemoModel = ReturnType<typeof useAutoDemo>;
