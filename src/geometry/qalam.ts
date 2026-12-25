import type { Contour, NodePoint, Vec2 } from '../types/project';
import {
  createGeoId,
  vecAdd,
  vecCross,
  vecDist,
  vecDot,
  vecLen,
  vecNormalize,
  vecScale,
  vecSub,
} from './bezier';
import { fitCubicSpline } from './fitCurve';

const MIN_DEDUPE_DIST = 1.5;

function deduplicateStrokePoints(points: Vec2[], minDist = MIN_DEDUPE_DIST): Vec2[] {
  const out: Vec2[] = [];
  for (const pt of points) {
    if (out.length === 0 || vecDist(out[out.length - 1], pt) >= minDist) {
      out.push({ x: pt.x, y: pt.y });
    }
  }
  return out;
}

/** Light Chaikin-style Laplacian centerline smoothing preserving endpoints. */
function smoothCenterline(points: Vec2[], passes = 2): Vec2[] {
  if (points.length <= 2) return points.map((p) => ({ x: p.x, y: p.y }));
  let current = points.map((p) => ({ x: p.x, y: p.y }));
  for (let p = 0; p < passes; p++) {
    const next: Vec2[] = [{ ...current[0] }];
    for (let i = 1; i < current.length - 1; i++) {
      next.push({
        x: 0.25 * current[i - 1].x + 0.5 * current[i].x + 0.25 * current[i + 1].x,
        y: 0.25 * current[i - 1].y + 0.5 * current[i].y + 0.25 * current[i + 1].y,
      });
    }
    next.push({ ...current[current.length - 1] });
    current = next;
  }
  return current;
}

function intersectLines(
  p1: Vec2,
  d1: Vec2,
  p2: Vec2,
  d2: Vec2,
): Vec2 | null {
  const denom = vecCross(d1, d2);
  if (Math.abs(denom) < 1e-6) return null;
  const diff = vecSub(p2, p1);
  const t = vecCross(diff, d2) / denom;
  return {
    x: p1.x + t * d1.x,
    y: p1.y + t * d1.y,
  };
}

function computeLeftOffset(
  tangent: Vec2,
  nibDir: Vec2,
  width: number,
  chiselRatio: number,
): Vec2 {
  const normal: Vec2 = { x: -tangent.y, y: tangent.x };
  const halfW = 0.5 * width;
  const minHalf = 0.5 * chiselRatio * width;
  const minPerp = Math.max(0.18, chiselRatio);

  const crossVal = vecCross(tangent, nibDir); // equals nibDir · normal
  const absCross = Math.abs(crossVal);
  const nibHalf = vecScale(nibDir, halfW);

  if (absCross >= minPerp) {
    return crossVal >= 0 ? nibHalf : vecScale(nibHalf, -1);
  }

  // Stroke runs nearly parallel to nib angle: smoothly blend toward normal minHalf
  // so leftOffset · normal >= minHalf strictly and never collapses to zero-area or twists.
  const alpha = crossVal / minPerp; // in (-1, 1)
  const nibPart = vecScale(nibHalf, alpha);
  const normalPart = vecScale(normal, minHalf * (1 - Math.abs(alpha)));
  return vecAdd(nibPart, normalPart);
}

function removeCollinearAndShort(pts: Vec2[], minDist = 0.75): Vec2[] {
  const deduped: Vec2[] = [];
  for (const p of pts) {
    if (deduped.length === 0 || vecDist(deduped[deduped.length - 1], p) >= minDist) {
      deduped.push(p);
    }
  }
  if (deduped.length > 2 && vecDist(deduped[0], deduped[deduped.length - 1]) < minDist) {
    deduped.pop();
  }
  return deduped;
}

/**
 * Remove immediate 180° hairpin spike folds on a closed polygon ring caused by tight inner bends.
 */
function cleanRingSelfBacktracks(pts: Vec2[], maxClampDist: number): Vec2[] {
  if (pts.length < 4) return pts;
  const out: Vec2[] = [];
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const prev = pts[(i - 1 + n) % n];
    const curr = pts[i];
    const next = pts[(i + 1) % n];
    const d1 = vecDist(prev, curr);
    const d2 = vecDist(curr, next);
    if (d1 < 0.5 || d2 < 0.5) continue;
    const v1 = vecNormalize(vecSub(curr, prev));
    const v2 = vecNormalize(vecSub(next, curr));
    // Extreme spike reversal where vertex shoots out and doubles straight back
    if (vecDot(v1, v2) < -0.96 && d1 > maxClampDist && d2 > maxClampDist) {
      continue;
    }
    out.push(curr);
  }
  return out.length >= 3 ? out : pts;
}

/**
 * Generate a closed calligraphic Reed Pen (Qalam) outline Contour from raw centerline points.
 *
 * Handles:
 * - Consecutive coincident point deduplication (`dist < 1.5`)
 * - Light centerline smoothing
 * - Minimum perpendicular half-thickness `0.5 * chiselRatio * width` when parallel to `angleDeg`
 * - Sharp reversals (`dot(t_prev, t_next) < -0.5`) with clamped miter (`<= 1.5 * width`) & bevels
 * - Beveled chisel start/end caps
 * - Light cubic Bézier smoothing (`closed: true`)
 */
export function generateQalamContour(
  points: Vec2[],
  angleDeg: number,
  width: number,
  chiselRatio = 0.14,
): Contour {
  const safeWidth = Math.max(2, width);
  const safeRatio = Math.max(0.05, Math.min(0.6, chiselRatio));
  const theta = (angleDeg * Math.PI) / 180;
  const nibDir: Vec2 = { x: Math.cos(theta), y: Math.sin(theta) };
  const nibPerp: Vec2 = { x: -nibDir.y, y: nibDir.x };

  const deduped = deduplicateStrokePoints(points, MIN_DEDUPE_DIST);
  if (deduped.length === 0) {
    return { id: createGeoId('qal'), closed: true, nodes: [] };
  }

  // Single tap -> angled beveled chisel stamp
  if (deduped.length === 1) {
    const c = deduped[0];
    const hw = vecScale(nibDir, 0.5 * safeWidth);
    const ht = vecScale(nibPerp, 0.5 * safeWidth * Math.max(0.25, safeRatio));
    const corners: Vec2[] = [
      vecAdd(c, vecAdd(hw, ht)),
      vecAdd(c, vecSub(ht, hw)),
      vecSub(c, vecAdd(hw, ht)),
      vecAdd(c, vecSub(hw, ht)),
    ];
    const nodes: NodePoint[] = corners.map((pt) => ({
      id: createGeoId('nd'),
      x: pt.x,
      y: pt.y,
      type: 'corner',
      inHandle: null,
      outHandle: null,
    }));
    return { id: createGeoId('qal'), closed: true, nodes };
  }

  const smoothed = smoothCenterline(deduped, deduped.length > 4 ? 2 : 1);
  const m = smoothed.length;

  // Segment tangents & left/right offsets per segment
  const segTangents: Vec2[] = [];
  const segLeftOff: Vec2[] = [];
  const segRightOff: Vec2[] = [];

  for (let i = 0; i < m - 1; i++) {
    const rawT = vecSub(smoothed[i + 1], smoothed[i]);
    const t = vecLen(rawT) > 1e-6 ? vecNormalize(rawT) : (segTangents[i - 1] ?? { x: 1, y: 0 });
    segTangents.push(t);
    const lOff = computeLeftOffset(t, nibDir, safeWidth, safeRatio);
    segLeftOff.push(lOff);
    segRightOff.push(vecScale(lOff, -1));
  }

  // 2-point straight stroke -> preserve crisp 4-corner beveled chisel parallelogram directly
  if (m === 2) {
    const t = segTangents[0];
    const lOff = segLeftOff[0];
    const rOff = segRightOff[0];
    const minPerp = Math.max(0.18, safeRatio);
    const isParallel = Math.abs(vecCross(t, nibDir)) < minPerp;
    const capExt = isParallel ? vecScale(t, 0.25 * safeRatio * safeWidth) : { x: 0, y: 0 };

    const corners: Vec2[] = [
      vecAdd(vecSub(smoothed[0], capExt), lOff),
      vecAdd(vecAdd(smoothed[1], capExt), lOff),
      vecAdd(vecAdd(smoothed[1], capExt), rOff),
      vecAdd(vecSub(smoothed[0], capExt), rOff),
    ];
    const nodes: NodePoint[] = corners.map((pt) => ({
      id: createGeoId('nd'),
      x: pt.x,
      y: pt.y,
      type: 'corner',
      inHandle: null,
      outHandle: null,
    }));
    return { id: createGeoId('qal'), closed: true, nodes };
  }

  const maxMiterDist = 1.5 * safeWidth;
  const leftVertices: Vec2[] = [];
  const rightVertices: Vec2[] = [];

  // Start point
  const startL = vecAdd(smoothed[0], segLeftOff[0]);
  const startR = vecAdd(smoothed[0], segRightOff[0]);
  leftVertices.push(startL);
  rightVertices.push(startR);

  // Interior joints
  for (let i = 1; i < m - 1; i++) {
    const p = smoothed[i];
    const tPrev = segTangents[i - 1];
    const tNext = segTangents[i];
    const lPrev = segLeftOff[i - 1];
    const lNext = segLeftOff[i];
    const rPrev = segRightOff[i - 1];
    const rNext = segRightOff[i];

    const dotVal = vecDot(tPrev, tNext);
    const isSharpReversal = dotVal < -0.5;

    const pLPrev = vecAdd(p, lPrev);
    const pLNext = vecAdd(p, lNext);
    const pRPrev = vecAdd(p, rPrev);
    const pRNext = vecAdd(p, rNext);

    if (isSharpReversal) {
      // Clamp miter <= 1.5 * width on outer side and collapse inner side cleanly
      // so edges never cross into self-intersecting twists.
      const turnCross = vecCross(tPrev, tNext);
      const outerIsLeft = turnCross <= 0;

      if (outerIsLeft) {
        const miterL = intersectLines(pLPrev, tPrev, pLNext, tNext);
        if (miterL && vecDist(p, miterL) <= maxMiterDist) {
          leftVertices.push(miterL);
        } else {
          const avgDirL = vecNormalize(vecAdd(lPrev, lNext));
          if (vecLen(avgDirL) > 1e-6) {
            const clampedL = vecAdd(p, vecScale(avgDirL, Math.min(maxMiterDist, safeWidth * 0.75)));
            leftVertices.push(pLPrev, clampedL, pLNext);
          } else {
            leftVertices.push(pLPrev, pLNext);
          }
        }
        const miterR = intersectLines(pRPrev, tPrev, pRNext, tNext);
        if (miterR && vecDist(p, miterR) <= safeWidth * 0.75) {
          rightVertices.push(miterR);
        } else {
          rightVertices.push(vecAdd(p, vecScale(vecAdd(rPrev, rNext), 0.5)));
        }
      } else {
        const miterL = intersectLines(pLPrev, tPrev, pLNext, tNext);
        if (miterL && vecDist(p, miterL) <= safeWidth * 0.75) {
          leftVertices.push(miterL);
        } else {
          leftVertices.push(vecAdd(p, vecScale(vecAdd(lPrev, lNext), 0.5)));
        }
        const miterR = intersectLines(pRPrev, tPrev, pRNext, tNext);
        if (miterR && vecDist(p, miterR) <= maxMiterDist) {
          rightVertices.push(miterR);
        } else {
          const avgDirR = vecNormalize(vecAdd(rPrev, rNext));
          if (vecLen(avgDirR) > 1e-6) {
            const clampedR = vecAdd(p, vecScale(avgDirR, Math.min(maxMiterDist, safeWidth * 0.75)));
            rightVertices.push(pRPrev, clampedR, pRNext);
          } else {
            rightVertices.push(pRPrev, pRNext);
          }
        }
      }
      continue;
    }

    // Normal or moderate corner: try miter if bounded, else bevel
    const turnCross = vecCross(tPrev, tNext);
    const miterL = intersectLines(pLPrev, tPrev, pLNext, tNext);
    const miterR = intersectLines(pRPrev, tPrev, pRNext, tNext);

    if (turnCross < 0) {
      // Turning right: Left is outer, Right is inner
      if (miterL && vecDist(p, miterL) <= maxMiterDist) {
        leftVertices.push(miterL);
      } else {
        leftVertices.push(pLPrev, pLNext);
      }
      if (miterR && vecDist(p, miterR) <= maxMiterDist) {
        rightVertices.push(miterR);
      } else {
        rightVertices.push(vecAdd(p, vecScale(vecAdd(rPrev, rNext), 0.5)));
      }
    } else if (turnCross > 0) {
      // Turning left: Right is outer, Left is inner
      if (miterL && vecDist(p, miterL) <= maxMiterDist) {
        leftVertices.push(miterL);
      } else {
        leftVertices.push(vecAdd(p, vecScale(vecAdd(lPrev, lNext), 0.5)));
      }
      if (miterR && vecDist(p, miterR) <= maxMiterDist) {
        rightVertices.push(miterR);
      } else {
        rightVertices.push(pRPrev, pRNext);
      }
    } else {
      leftVertices.push(vecAdd(p, vecScale(vecAdd(lPrev, lNext), 0.5)));
      rightVertices.push(vecAdd(p, vecScale(vecAdd(rPrev, rNext), 0.5)));
    }
  }

  // End point
  const lastIdx = m - 2;
  const endCenter = smoothed[m - 1];
  const endL = vecAdd(endCenter, segLeftOff[lastIdx]);
  const endR = vecAdd(endCenter, segRightOff[lastIdx]);
  leftVertices.push(endL);
  rightVertices.push(endR);

  // Beveled chisel end cap & start cap
  const capThickness = 0.5 * safeRatio * safeWidth;
  const tStart = segTangents[0];
  const tEnd = segTangents[lastIdx];

  const endCapExtend = vecScale(tEnd, capThickness);
  const startCapExtend = vecScale(tStart, -capThickness);

  const endCapPts: Vec2[] = [
    vecAdd(endL, vecScale(endCapExtend, 0.5)),
    vecAdd(endR, vecScale(endCapExtend, 0.5)),
  ];
  const startCapPts: Vec2[] = [
    vecAdd(startR, vecScale(startCapExtend, 0.5)),
    vecAdd(startL, vecScale(startCapExtend, 0.5)),
  ];

  // Assemble closed polygon ring (Left forward -> End cap -> Right backward -> Start cap)
  const rawRing: Vec2[] = [
    ...leftVertices,
    ...endCapPts,
    ...[...rightVertices].reverse(),
    ...startCapPts,
  ];

  const cleanedRing = cleanRingSelfBacktracks(
    removeCollinearAndShort(rawRing, 0.75),
    maxMiterDist,
  );

  // If the outline polygon has <= 6 vertices (straight / minimal-corner stroke), preserve crisp corners directly
  if (cleanedRing.length <= 6) {
    return {
      id: createGeoId('qal'),
      closed: true,
      nodes: cleanedRing.map((pt) => ({
        id: createGeoId('nd'),
        x: pt.x,
        y: pt.y,
        type: 'corner',
        inHandle: null,
        outHandle: null,
      })),
    };
  }

  // Apply light cubic Bézier smoothing (closed: true) while preserving chisel corners
  const maxFitError = Math.max(1.25, safeWidth * 0.045);
  const fitted = fitCubicSpline(cleanedRing, true, maxFitError);
  return {
    ...fitted,
    closed: true,
  };
}
