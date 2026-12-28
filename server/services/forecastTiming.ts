const BASE_MAX_ANCHORS = 7;
const LONG_ROUTE_MAX_ANCHORS = 12;

export function forecastAnchorIndices(pointCount: number): number[] {
  if (pointCount <= 0) return [];
  if (pointCount === 1) return [0];
  const anchorCount =
    pointCount <= 98
      ? Math.min(BASE_MAX_ANCHORS, Math.max(2, Math.ceil(pointCount / 14)))
      : Math.min(LONG_ROUTE_MAX_ANCHORS, BASE_MAX_ANCHORS + Math.ceil((pointCount - 98) / 70));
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
