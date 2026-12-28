export function forecastAnchorIndices(pointCount: number): number[] {
  if (pointCount === 0) return [];
  const anchorCount = Math.min(7, Math.max(2, Math.ceil(pointCount / 14)));
  return Array.from({ length: anchorCount }, (_, i) =>
    Math.round((i / (anchorCount - 1)) * (pointCount - 1)),
  );
}

export function forecastAnchorHours(pointArrivalTimesMs: number[]): string {
  return (
    forecastAnchorIndices(pointArrivalTimesMs.length)
      // At exactly half past the hour the provider selects the earlier hourly sample.
      .map((index) => Math.ceil(pointArrivalTimesMs[index] / 3_600_000 - 0.5))
      .join(',')
  );
}
