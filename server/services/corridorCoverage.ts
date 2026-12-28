import { haversineDistanceM } from '../../shared/physics.js';
import type { RawRoutePoint } from './routing.js';

export type RouteCoordPoint = Pick<RawRoutePoint, 'lat' | 'lng' | 'distanceKm'>;

export interface DistanceInterval {
  startKm: number;
  endKm: number;
}

export interface CorridorAnchor {
  lat: number;
  lng: number;
  radiusM: number;
  routeKm: number;
  cellId?: string;
}

export interface PlanCorridorAnchorsOptions {
  /** Search radius in metres for each anchor circle. */
  radiusM: number;
  /** Hard budget cap on unique anchors returned. */
  maxAnchors: number;
  /** Optional lat/lng quantization step in degrees (e.g. 0.1 for ~11 km grid cell caching). */
  snapStepDeg?: number;
  /**
   * Fraction of `radiusM` used when placing anchors so snapped circles stay inside the
   * actual provider radius (default 0.99).
   */
  coverageFactor?: number;
  /** Minimum uncovered interval length in km to report (default 2 km). */
  minGapKm?: number;
}

export interface CorridorAnchorPlan {
  anchors: CorridorAnchor[];
  totalKm: number;
  /** True when `maxAnchors` was reached before covering the entire route. */
  truncated: boolean;
  /** Uncovered `[startKm, endKm]` intervals along the route after snapping and deduplication. */
  uncoveredIntervals: DistanceInterval[];
}

const DEFAULT_COVERAGE_FACTOR = 0.99;
const DEFAULT_MIN_GAP_KM = 2;
const DEFAULT_SLICE_PAD_KM = 12;
const DEFAULT_SPARSE_INTERNAL_GAP_KM = 160;
const DEFAULT_SPARSE_EDGE_GAP_KM = 160;
const DEFAULT_SPARSE_MIN_ROUTE_KM = 180;
const HARD_INTERNAL_ANCHOR_LIMIT = 250;

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

/**
 * Normalizes, sorts, and merges overlapping or adjacent `[startKm, endKm]` intervals.
 */
export function mergeDistanceIntervals(
  intervals: DistanceInterval[],
  toleranceKm = 0.5,
): DistanceInterval[] {
  const valid = intervals
    .filter(
      (iv) => Number.isFinite(iv.startKm) && Number.isFinite(iv.endKm) && iv.endKm > iv.startKm,
    )
    .map((iv) => ({ startKm: round1(iv.startKm), endKm: round1(iv.endKm) }))
    .sort((a, b) => a.startKm - b.startKm || a.endKm - b.endKm);

  const merged: DistanceInterval[] = [];
  for (const iv of valid) {
    const prev = merged[merged.length - 1];
    if (prev && iv.startKm <= prev.endKm + toleranceKm) {
      prev.endKm = Math.max(prev.endKm, iv.endKm);
    } else {
      merged.push({ ...iv });
    }
  }
  return merged;
}

/**
 * Extracts contiguous route point slices covering each requested `[startKm, endKm]` interval,
 * padded by `padKm` on both sides so boundary stations are included in targeted queries.
 */
export function sliceRoutePointsForIntervals<T extends RouteCoordPoint>(
  routePoints: T[],
  intervals: DistanceInterval[],
  options?: { padKm?: number },
): T[][] {
  if (routePoints.length < 2 || intervals.length === 0) return [];
  const padKm = Math.max(0, options?.padKm ?? DEFAULT_SLICE_PAD_KM);
  const routeStartKm = routePoints[0].distanceKm;
  const routeEndKm = routePoints[routePoints.length - 1].distanceKm;
  const padded = mergeDistanceIntervals(
    intervals.map((iv) => ({
      startKm: Math.max(routeStartKm, iv.startKm - padKm),
      endKm: Math.min(routeEndKm, iv.endKm + padKm),
    })),
    1,
  );

  const slices: T[][] = [];
  for (const iv of padded) {
    let startIdx = routePoints.findIndex((pt) => pt.distanceKm >= iv.startKm);
    if (startIdx === -1) continue;
    let endIdx = routePoints.length - 1;
    for (let i = startIdx; i < routePoints.length; i++) {
      if (routePoints[i].distanceKm >= iv.endKm) {
        endIdx = i;
        break;
      }
    }
    startIdx = Math.max(0, startIdx - 1);
    endIdx = Math.min(routePoints.length - 1, endIdx + 1);
    if (endIdx - startIdx + 1 >= 2) {
      slices.push(routePoints.slice(startIdx, endIdx + 1));
    }
  }
  return slices;
}

/**
 * Detects long station-free stretches along a corridor (even when a provider returned HTTP 200
 * with nonempty results elsewhere). Returns `[]` for short routes below `minRouteKm`.
 */
export function findSparseStationIntervals(
  routePoints: RouteCoordPoint[],
  stations: Array<{ routeKm: number }>,
  options?: {
    maxInternalGapKm?: number;
    maxEdgeGapKm?: number;
    minRouteKm?: number;
  },
): DistanceInterval[] {
  if (routePoints.length < 2) return [];
  const startKm = routePoints[0].distanceKm;
  const endKm = routePoints[routePoints.length - 1].distanceKm;
  const totalKm = endKm - startKm;
  const minRouteKm = options?.minRouteKm ?? DEFAULT_SPARSE_MIN_ROUTE_KM;
  if (totalKm < minRouteKm) return [];

  const maxInternalGapKm = options?.maxInternalGapKm ?? DEFAULT_SPARSE_INTERNAL_GAP_KM;
  const maxEdgeGapKm = options?.maxEdgeGapKm ?? DEFAULT_SPARSE_EDGE_GAP_KM;

  const kms = stations
    .map((s) => s.routeKm)
    .filter((km) => Number.isFinite(km) && km >= startKm - 1 && km <= endKm + 1)
    .sort((a, b) => a - b);

  if (kms.length === 0) {
    return [{ startKm: round1(startKm), endKm: round1(endKm) }];
  }

  const gaps: DistanceInterval[] = [];
  if (kms[0] - startKm >= maxEdgeGapKm) {
    gaps.push({ startKm: round1(startKm), endKm: round1(kms[0]) });
  }
  for (let i = 1; i < kms.length; i++) {
    if (kms[i] - kms[i - 1] >= maxInternalGapKm) {
      gaps.push({ startKm: round1(kms[i - 1]), endKm: round1(kms[i]) });
    }
  }
  const lastKm = kms[kms.length - 1];
  if (endKm - lastKm >= maxEdgeGapKm) {
    gaps.push({ startKm: round1(lastKm), endKm: round1(endKm) });
  }

  return mergeDistanceIntervals(gaps);
}

function snapCoord(lat: number, lng: number, snapStepDeg?: number): { lat: number; lng: number } {
  if (!snapStepDeg || snapStepDeg <= 0) return { lat, lng };
  const inv = 1 / snapStepDeg;
  return {
    lat: Math.round(lat * inv) / inv,
    lng: Math.round(lng * inv) / inv,
  };
}

function makeCellId(lat: number, lng: number, radiusM: number, snapStepDeg?: number): string {
  const decimals = snapStepDeg && snapStepDeg >= 0.1 ? 1 : 4;
  return `${lat.toFixed(decimals)},${lng.toFixed(decimals)}:${radiusM}`;
}

/**
 * Computes uncovered `[startKm, endKm]` intervals along `routePoints` given a set of
 * already-snapped, deduplicated search anchors. Intervals are merged, rounded to 1 decimal,
 * and tiny slivers shorter than `minGapKm` (default 2 km) are filtered out.
 */
export function findUncoveredIntervals(
  routePoints: RouteCoordPoint[],
  anchors: Array<Pick<CorridorAnchor, 'lat' | 'lng' | 'radiusM'>>,
  options?: { minGapKm?: number; coverageFactor?: number },
): DistanceInterval[] {
  if (routePoints.length < 2) return [];
  const minGapKm = options?.minGapKm ?? DEFAULT_MIN_GAP_KM;
  const coverageFactor = options?.coverageFactor ?? 1;
  const firstKm = routePoints[0].distanceKm;
  const lastKm = routePoints[routePoints.length - 1].distanceKm;

  if (anchors.length === 0) {
    const span = round1(lastKm) - round1(firstKm);
    return span >= minGapKm ? [{ startKm: round1(firstKm), endKm: round1(lastKm) }] : [];
  }

  const covered = routePoints.map((pt) =>
    anchors.some((a) => haversineDistanceM(a, pt) <= a.radiusM * coverageFactor),
  );

  const raw: DistanceInterval[] = [];
  let i = 0;
  while (i < covered.length) {
    if (covered[i]) {
      i += 1;
      continue;
    }
    const startIdx = i;
    while (i < covered.length && !covered[i]) i += 1;
    const endIdx = i - 1;

    const gapStart =
      startIdx === 0
        ? routePoints[0].distanceKm
        : (routePoints[startIdx - 1].distanceKm + routePoints[startIdx].distanceKm) / 2;
    const gapEnd =
      endIdx === routePoints.length - 1
        ? routePoints[endIdx].distanceKm
        : (routePoints[endIdx].distanceKm + routePoints[endIdx + 1].distanceKm) / 2;

    raw.push({ startKm: round1(gapStart), endKm: round1(gapEnd) });
  }

  // Merge adjacent or overlapping intervals and filter tiny slivers.
  const merged: DistanceInterval[] = [];
  for (const iv of raw) {
    const prev = merged[merged.length - 1];
    if (prev && iv.startKm <= prev.endKm + 0.1) {
      prev.endKm = Math.max(prev.endKm, iv.endKm);
    } else {
      merged.push({ ...iv });
    }
  }

  return merged.filter((iv) => round1(iv.endKm - iv.startKm) >= minGapKm);
}

/**
 * Plans corridor search centres directly from actual route geometry and search radius.
 *
 * - Walks route coordinates greedily so every point (including first and last sections and
 *   winding bends) is covered by the snapped anchor circle.
 * - Deduplicates snapped grid cells and verifies actual post-snap coverage.
 * - When the required anchors exceed `maxAnchors`, retains both endpoint anchors and evenly
 *   distributes the remaining budget across the corridor, explicitly reporting all remaining
 *   `uncoveredIntervals`.
 */
export function planCorridorAnchors(
  routePoints: RouteCoordPoint[],
  options: PlanCorridorAnchorsOptions,
): CorridorAnchorPlan {
  if (routePoints.length === 0) {
    return { anchors: [], totalKm: 0, truncated: false, uncoveredIntervals: [] };
  }

  const totalKm = routePoints[routePoints.length - 1].distanceKm;
  const minGapKm = options.minGapKm ?? DEFAULT_MIN_GAP_KM;
  const coverageFactor = options.coverageFactor ?? DEFAULT_COVERAGE_FACTOR;
  const radiusM = Math.max(1000, Math.round(options.radiusM));
  const effectiveRadiusM = Math.max(1000, radiusM * coverageFactor);
  const maxAnchors = Math.max(0, Math.floor(options.maxAnchors));

  if (maxAnchors === 0) {
    return {
      anchors: [],
      totalKm,
      truncated: routePoints.length >= 2 && totalKm > routePoints[0].distanceKm,
      uncoveredIntervals: findUncoveredIntervals(routePoints, [], { minGapKm }),
    };
  }

  if (routePoints.length === 1) {
    const pt = routePoints[0];
    const snapped = snapCoord(pt.lat, pt.lng, options.snapStepDeg);
    return {
      anchors: [
        {
          lat: snapped.lat,
          lng: snapped.lng,
          radiusM,
          routeKm: round1(pt.distanceKm),
          cellId: makeCellId(snapped.lat, snapped.lng, radiusM, options.snapStepDeg),
        },
      ],
      totalKm,
      truncated: false,
      uncoveredIntervals: [],
    };
  }

  const maxSnapShiftM = options.snapStepDeg ? options.snapStepDeg * 111_320 * 0.75 : 0;
  const scanStopDistM = effectiveRadiusM + maxSnapShiftM + 5000;

  const covered = new Array<boolean>(routePoints.length).fill(false);
  const seenCells = new Set<string>();
  const fullAnchors: CorridorAnchor[] = [];

  while (fullAnchors.length < HARD_INTERNAL_ANCHOR_LIMIT) {
    const firstUncovered = covered.indexOf(false);
    if (firstUncovered === -1) break;

    const startPt = routePoints[firstUncovered];
    let bestIdx = firstUncovered;
    let bestCoord = snapCoord(startPt.lat, startPt.lng, options.snapStepDeg);
    let foundCoveringCandidate = haversineDistanceM(bestCoord, startPt) <= effectiveRadiusM;

    for (let j = firstUncovered; j < routePoints.length; j++) {
      const pt = routePoints[j];
      const rawDistM = haversineDistanceM(pt, startPt);
      if (rawDistM > scanStopDistM) break;

      const cand = snapCoord(pt.lat, pt.lng, options.snapStepDeg);
      if (haversineDistanceM(cand, startPt) <= effectiveRadiusM) {
        bestIdx = j;
        bestCoord = cand;
        foundCoveringCandidate = true;
      }
    }

    // If snapping pushed even the start point's own cell outside effectiveRadiusM (only possible
    // with an unusually large snapStepDeg), fall back to the exact point coordinates.
    if (!foundCoveringCandidate) {
      bestIdx = firstUncovered;
      bestCoord = { lat: startPt.lat, lng: startPt.lng };
    }

    const cellId = makeCellId(bestCoord.lat, bestCoord.lng, radiusM, options.snapStepDeg);
    if (seenCells.has(cellId)) {
      // Guard against degenerate inputs where a previously emitted cell still left a point uncovered.
      covered[firstUncovered] = true;
      continue;
    }

    seenCells.add(cellId);
    fullAnchors.push({
      lat: bestCoord.lat,
      lng: bestCoord.lng,
      radiusM,
      routeKm: round1(routePoints[bestIdx].distanceKm),
      cellId,
    });

    // Mark every route point covered by this snapped anchor (including overlapping winding bends).
    for (let k = 0; k < routePoints.length; k++) {
      if (!covered[k] && haversineDistanceM(bestCoord, routePoints[k]) <= effectiveRadiusM) {
        covered[k] = true;
      }
    }
  }

  let selectedAnchors = fullAnchors;
  let truncated = covered.includes(false);

  if (fullAnchors.length > maxAnchors) {
    truncated = true;
    if (maxAnchors === 1) {
      selectedAnchors = [fullAnchors[0]];
    } else {
      // Preserve first and last endpoint anchors and distribute the remaining budget evenly.
      const picked: CorridorAnchor[] = [];
      const used = new Set<number>();
      for (let k = 0; k < maxAnchors; k++) {
        const idx = Math.round((k * (fullAnchors.length - 1)) / (maxAnchors - 1));
        if (!used.has(idx)) {
          used.add(idx);
          picked.push(fullAnchors[idx]);
        }
      }
      selectedAnchors = picked;
    }
  }

  const uncoveredIntervals = findUncoveredIntervals(routePoints, selectedAnchors, { minGapKm });

  return {
    anchors: selectedAnchors,
    totalKm,
    truncated,
    uncoveredIntervals,
  };
}
