export function forecastAnchorIndices(pointCount: number): number[] {
  if (pointCount === 0) return [];
  const anchorCount = Math.min(7, Math.max(2, Math.ceil(pointCount / 14)));
  return Array.from({ length: anchorCount }, (_, i) =>
    Math.round((i / (anchorCount - 1)) * (pointCount - 1)),
  );
}
