export function formatGlucose(mgDl: number, unit: 'mg/dL' | 'mmol/L'): string {
  return unit === 'mmol/L' ? (mgDl / 18.0182).toFixed(1) : String(Math.round(mgDl));
}

export function formatDelta(deltaMgDl: number, unit: 'mg/dL' | 'mmol/L'): string {
  const sign = deltaMgDl >= 0 ? '+' : '';
  return unit === 'mmol/L'
    ? `${sign}${(deltaMgDl / 18.0182).toFixed(1)}`
    : `${sign}${Math.round(deltaMgDl)}`;
}
