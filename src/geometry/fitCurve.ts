import type { Contour, NodePoint, Vec2 } from '../types/project';
import {
  createGeoId,
  evalCubic,
  evalCubicDerivative,
  evalCubicSecondDerivative,
  vecAdd,
  vecDist,
  vecDistSq,
  vecDot,
  vecLen,
  vecNormalize,
  vecScale,
  vecSub,
} from './bezier';

const DEFAULT_CORNER_ANGLE_DEG = 48;

function perpendicularDistance(pt: Vec2, a: Vec2, b: Vec2): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-12) return vecDist(pt, a);
  const t = ((pt.x - a.x) * dx + (pt.y - a.y) * dy) / lenSq;
  const projX = a.x + t * dx;
  const projY = a.y + t * dy;
  return Math.hypot(pt.x - projX, pt.y - projY);
}

/** Ramer-Douglas-Peucker polyline simplification. */
export function rdpSimplify(points: Vec2[], epsilon: number): Vec2[] {
  if (points.length <= 2 || epsilon <= 0) {
    return points.map((p) => ({ x: p.x, y: p.y }));
  }

  let maxDist = -1;
  let maxIndex = 0;
  const first = points[0];
  const last = points[points.length - 1];

  for (let i = 1; i < points.length - 1; i++) {
    const d = perpendicularDistance(points[i], first, last);
    if (d > maxDist) {
      maxDist = d;
      maxIndex = i;
    }
  }

  if (maxDist > epsilon) {
    const left = rdpSimplify(points.slice(0, maxIndex + 1), epsilon);
    const right = rdpSimplify(points.slice(maxIndex), epsilon);
    return [...left.slice(0, -1), ...right];
  }

  return [
    { x: first.x, y: first.y },
    { x: last.x, y: last.y },
  ];
}

function deduplicatePoints(points: Vec2[], minDist = 1e-3): Vec2[] {
  const out: Vec2[] = [];
  for (const p of points) {
    if (out.length === 0 || vecDist(out[out.length - 1], p) >= minDist) {
      out.push({ x: p.x, y: p.y });
    }
  }
  return out;
}

/**
 * Detect sharp corner indices where turning angle exceeds `angleThresholdDeg`.
 */
export function detectCornerIndices(
  points: Vec2[],
  closed: boolean,
  angleThresholdDeg = DEFAULT_CORNER_ANGLE_DEG,
): number[] {
  const n = points.length;
  if (n < 3) return [];

  const cosThreshold = Math.cos((angleThresholdDeg * Math.PI) / 180);
  const corners: number[] = [];

  const start = closed ? 0 : 1;
  const end = closed ? n : n - 1;

  for (let i = start; i < end; i++) {
    const prev = points[(i - 1 + n) % n];
    const curr = points[i];
    const next = points[(i + 1) % n];

    const v1 = vecNormalize(vecSub(curr, prev));
    const v2 = vecNormalize(vecSub(next, curr));
    if (vecLen(v1) < 1e-6 || vecLen(v2) < 1e-6) continue;

    const dot = Math.max(-1, Math.min(1, vecDot(v1, v2)));
    // Turning angle > angleThresholdDeg <=> dot < cos(angleThresholdDeg)
    if (dot < cosThreshold) {
      corners.push(i);
    }
  }

  return corners;
}

interface FittedSegment {
  p0: Vec2;
  p1: Vec2;
  p2: Vec2;
  p3: Vec2;
}

function computeLeftTangent(pts: Vec2[], end: number): Vec2 {
  const d = vecSub(pts[end + 1], pts[end]);
  const n = vecNormalize(d);
  return vecLen(n) > 1e-6 ? n : { x: 1, y: 0 };
}

function computeRightTangent(pts: Vec2[], end: number): Vec2 {
  const d = vecSub(pts[end - 1], pts[end]);
  const n = vecNormalize(d);
  return vecLen(n) > 1e-6 ? n : { x: -1, y: 0 };
}

function computeCenterTangent(pts: Vec2[], center: number): Vec2 {
  const v1 = vecSub(pts[center - 1], pts[center]);
  const v2 = vecSub(pts[center], pts[center + 1]);
  const avg = {
    x: (v1.x + v2.x) * 0.5,
    y: (v1.y + v2.y) * 0.5,
  };
  const len = vecLen(avg);
  if (len > 1e-6) {
    return { x: avg.x / len, y: avg.y / len };
  }
  const chord = vecSub(pts[center - 1], pts[center + 1]);
  const chordNorm = vecNormalize(chord);
  if (vecLen(chordNorm) > 1e-6) return chordNorm;
  const perp = vecNormalize({ x: -v1.y, y: v1.x });
  return vecLen(perp) > 1e-6 ? perp : { x: 0, y: 1 };
}

function chordLengthParameterize(pts: Vec2[], first: number, last: number): number[] {
  const u: number[] = [0];
  for (let i = first + 1; i <= last; i++) {
    u.push(u[u.length - 1] + vecDist(pts[i], pts[i - 1]));
  }
  const total = u[u.length - 1];
  if (total < 1e-9) {
    const count = last - first;
    return u.map((_, idx) => (count > 0 ? idx / count : 0));
  }
  return u.map((val) => val / total);
}

function generateBezier(
  pts: Vec2[],
  first: number,
  last: number,
  uPrime: number[],
  tHat1: Vec2,
  tHat2: Vec2,
): FittedSegment {
  const nPts = last - first + 1;
  const p0 = pts[first];
  const p3 = pts[last];

  const a1: Vec2[] = new Array(nPts);
  const a2: Vec2[] = new Array(nPts);

  for (let i = 0; i < nPts; i++) {
    const u = uPrime[i];
    const omt = 1 - u;
    const b1 = 3 * omt * omt * u;
    const b2 = 3 * omt * u * u;
    a1[i] = vecScale(tHat1, b1);
    a2[i] = vecScale(tHat2, b2);
  }

  let c00 = 0;
  let c01 = 0;
  let c11 = 0;
  let x0 = 0;
  let x1 = 0;

  for (let i = 0; i < nPts; i++) {
    c00 += vecDot(a1[i], a1[i]);
    c01 += vecDot(a1[i], a2[i]);
    c11 += vecDot(a2[i], a2[i]);

    const u = uPrime[i];
    const omt = 1 - u;
    const b0 = omt * omt * omt;
    const b1 = 3 * omt * omt * u;
    const b2 = 3 * omt * u * u;
    const b3 = u * u * u;

    const tmp = vecSub(pts[first + i], {
      x: p0.x * (b0 + b1) + p3.x * (b2 + b3),
      y: p0.y * (b0 + b1) + p3.y * (b2 + b3),
    });

    x0 += vecDot(a1[i], tmp);
    x1 += vecDot(a2[i], tmp);
  }

  const c10 = c01;
  const detC0C1 = c00 * c11 - c10 * c01;
  const detC0X = c00 * x1 - c10 * x0;
  const detXC1 = x0 * c11 - x1 * c01;

  const alphaL = Math.abs(detC0C1) < 1e-10 ? 0 : detXC1 / detC0C1;
  const alphaR = Math.abs(detC0C1) < 1e-10 ? 0 : detC0X / detC0C1;

  const segLength = vecDist(p0, p3);
  const epsilon = 1e-6 * segLength;

  if (alphaL < epsilon || alphaR < epsilon) {
    const dist = segLength / 3;
    return {
      p0,
      p1: vecAdd(p0, vecScale(tHat1, dist)),
      p2: vecAdd(p3, vecScale(tHat2, dist)),
      p3,
    };
  }

  return {
    p0,
    p1: vecAdd(p0, vecScale(tHat1, alphaL)),
    p2: vecAdd(p3, vecScale(tHat2, alphaR)),
    p3,
  };
}

function reparameterize(
  pts: Vec2[],
  first: number,
  last: number,
  u: number[],
  bez: FittedSegment,
): number[] {
  const nPts = last - first + 1;
  const uPrime = new Array<number>(nPts);
  for (let i = 0; i < nPts; i++) {
    const ui = u[i];
    const p = pts[first + i];
    const q = evalCubic(bez.p0, bez.p1, bez.p2, bez.p3, ui);
    const q1 = evalCubicDerivative(bez.p0, bez.p1, bez.p2, bez.p3, ui);
    const q2 = evalCubicSecondDerivative(bez.p0, bez.p1, bez.p2, bez.p3, ui);
    const diff = vecSub(q, p);
    const numerator = vecDot(diff, q1);
    const denominator = vecDot(q1, q1) + vecDot(diff, q2);
    if (Math.abs(denominator) < 1e-9) {
      uPrime[i] = ui;
    } else {
      uPrime[i] = Math.max(0, Math.min(1, ui - numerator / denominator));
    }
  }
  uPrime[0] = 0;
  uPrime[nPts - 1] = 1;
  return uPrime;
}

function computeMaxError(
  pts: Vec2[],
  first: number,
  last: number,
  bez: FittedSegment,
  u: number[],
): { maxErrorSq: number; splitPoint: number } {
  let maxErrorSq = 0;
  let splitPoint = Math.floor((last - first + 1) / 2) + first;

  for (let i = first + 1; i < last; i++) {
    const p = evalCubic(bez.p0, bez.p1, bez.p2, bez.p3, u[i - first]);
    const distSq = vecDistSq(p, pts[i]);
    if (distSq >= maxErrorSq) {
      maxErrorSq = distSq;
      splitPoint = i;
    }
  }

  return { maxErrorSq, splitPoint };
}

function fitCubicRange(
  pts: Vec2[],
  first: number,
  last: number,
  tHat1: Vec2,
  tHat2: Vec2,
  maxError: number,
  outSegments: FittedSegment[],
): void {
  const nPts = last - first + 1;
  if (nPts < 2) return;

  if (nPts === 2) {
    const dist = vecDist(pts[first], pts[last]) / 3;
    outSegments.push({
      p0: pts[first],
      p1: vecAdd(pts[first], vecScale(tHat1, dist)),
      p2: vecAdd(pts[last], vecScale(tHat2, dist)),
      p3: pts[last],
    });
    return;
  }

  const errorSq = maxError * maxError;
  const iterationErrorSq = errorSq * 4;

  let u = chordLengthParameterize(pts, first, last);
  let bez = generateBezier(pts, first, last, u, tHat1, tHat2);
  let { maxErrorSq, splitPoint } = computeMaxError(pts, first, last, bez, u);

  if (maxErrorSq <= errorSq) {
    outSegments.push(bez);
    return;
  }

  if (maxErrorSq <= iterationErrorSq) {
    for (let iter = 0; iter < 4; iter++) {
      const uPrime = reparameterize(pts, first, last, u, bez);
      bez = generateBezier(pts, first, last, uPrime, tHat1, tHat2);
      const errInfo = computeMaxError(pts, first, last, bez, uPrime);
      u = uPrime;
      maxErrorSq = errInfo.maxErrorSq;
      splitPoint = errInfo.splitPoint;
      if (maxErrorSq <= errorSq) {
        outSegments.push(bez);
        return;
      }
    }
  }

  const safeSplit = Math.max(first + 1, Math.min(last - 1, splitPoint));
  const tHatCenter = computeCenterTangent(pts, safeSplit);
  fitCubicRange(pts, first, safeSplit, tHat1, tHatCenter, maxError, outSegments);
  fitCubicRange(
    pts,
    safeSplit,
    last,
    { x: -tHatCenter.x, y: -tHatCenter.y },
    tHat2,
    maxError,
    outSegments,
  );
}

/**
 * Fit an open polyline into smooth cubic Bézier segments with corner preservation.
 */
function fitOpenChain(
  pts: Vec2[],
  maxError: number,
  startTangent?: Vec2,
  endTangent?: Vec2,
): { segments: FittedSegment[]; cornerAtEnd: boolean[] } {
  if (pts.length < 2) return { segments: [], cornerAtEnd: [] };
  const tHat1 = startTangent ?? computeLeftTangent(pts, 0);
  const tHat2 = endTangent ?? computeRightTangent(pts, pts.length - 1);
  const segments: FittedSegment[] = [];
  fitCubicRange(pts, 0, pts.length - 1, tHat1, tHat2, maxError, segments);
  const cornerAtEnd = segments.map((_, idx) => idx === segments.length - 1);
  return { segments, cornerAtEnd };
}

/**
 * Fit a smooth cubic Bézier Contour from raw polyline points using Schneider's
 * algorithm with sharp-corner splitting (`angle > 48°`).
 */
export function fitCubicSpline(
  points: Vec2[],
  closed: boolean,
  maxError = 4,
): Contour {
  const cleaned = deduplicatePoints(points, 0.5);
  if (cleaned.length === 0) {
    return { id: createGeoId('cnt'), closed, nodes: [] };
  }

  // Strip duplicate closing point if caller included it
  if (closed && cleaned.length > 2 && vecDist(cleaned[0], cleaned[cleaned.length - 1]) < 1.5) {
    cleaned.pop();
  }

  if (cleaned.length === 1) {
    return {
      id: createGeoId('cnt'),
      closed: false,
      nodes: [
        {
          id: createGeoId('nd'),
          x: cleaned[0].x,
          y: cleaned[0].y,
          type: 'corner',
          inHandle: null,
          outHandle: null,
        },
      ],
    };
  }

  if (cleaned.length === 2) {
    return {
      id: createGeoId('cnt'),
      closed: false,
      nodes: cleaned.map((p) => ({
        id: createGeoId('nd'),
        x: p.x,
        y: p.y,
        type: 'corner',
        inHandle: null,
        outHandle: null,
      })),
    };
  }

  if (!closed) {
    const cornerIndices = detectCornerIndices(cleaned, false, DEFAULT_CORNER_ANGLE_DEG);
    const splitBounds = [0, ...cornerIndices, cleaned.length - 1];
    const allSegments: FittedSegment[] = [];
    const boundaryCorner = new Set<number>([0]);

    for (let i = 0; i < splitBounds.length - 1; i++) {
      const a = splitBounds[i];
      const b = splitBounds[i + 1];
      if (b <= a) continue;
      const sub = cleaned.slice(a, b + 1);
      const { segments } = fitOpenChain(sub, maxError);
      allSegments.push(...segments);
      boundaryCorner.add(allSegments.length);
    }

    if (allSegments.length === 0) {
      return { id: createGeoId('cnt'), closed: false, nodes: [] };
    }

    const nodes: NodePoint[] = [];
    for (let i = 0; i <= allSegments.length; i++) {
      const pos = i === 0 ? allSegments[0].p0 : allSegments[i - 1].p3;
      const inHandle = i > 0 ? allSegments[i - 1].p2 : null;
      const outHandle = i < allSegments.length ? allSegments[i].p1 : null;
      const isCorner = boundaryCorner.has(i) || i === 0 || i === allSegments.length;
      nodes.push({
        id: createGeoId('nd'),
        x: pos.x,
        y: pos.y,
        type: isCorner ? 'corner' : 'smooth',
        inHandle,
        outHandle,
      });
    }

    return {
      id: createGeoId('cnt'),
      closed: false,
      nodes,
    };
  }

  // Closed contour
  const corners = detectCornerIndices(cleaned, true, DEFAULT_CORNER_ANGLE_DEG);
  const allSegments: FittedSegment[] = [];
  const cornerSegmentJoints = new Set<number>();

  if (corners.length > 0) {
    // Rotate points to start at first corner
    const firstCorner = corners[0];
    const rotated = [...cleaned.slice(firstCorner), ...cleaned.slice(0, firstCorner)];
    const rotatedCorners = corners.map((idx) => (idx - firstCorner + cleaned.length) % cleaned.length);
    rotatedCorners.push(rotated.length); // wrap back to index 0

    for (let i = 0; i < rotatedCorners.length - 1; i++) {
      const startIdx = rotatedCorners[i];
      const endIdx = rotatedCorners[i + 1];
      const chain: Vec2[] = [];
      for (let k = startIdx; k <= endIdx; k++) {
        chain.push(rotated[k % rotated.length]);
      }
      cornerSegmentJoints.add(allSegments.length);
      const { segments } = fitOpenChain(chain, maxError);
      allSegments.push(...segments);
    }
  } else {
    // Smooth closed loop: split into two halves with opposing tangents at index 0 and mid
    const n = cleaned.length;
    const mid = Math.floor(n / 2);
    const tangentAt0 = vecNormalize(vecSub(cleaned[1], cleaned[n - 1]));
    const tangentAtMid = vecNormalize(vecSub(cleaned[(mid + 1) % n], cleaned[mid - 1]));

    const firstHalf = cleaned.slice(0, mid + 1);
    const secondHalf = [...cleaned.slice(mid), cleaned[0]];

    const fit1 = fitOpenChain(
      firstHalf,
      maxError,
      tangentAt0,
      { x: -tangentAtMid.x, y: -tangentAtMid.y },
    );
    const fit2 = fitOpenChain(
      secondHalf,
      maxError,
      tangentAtMid,
      { x: -tangentAt0.x, y: -tangentAt0.y },
    );
    allSegments.push(...fit1.segments, ...fit2.segments);
  }

  if (allSegments.length === 0) {
    return { id: createGeoId('cnt'), closed: true, nodes: [] };
  }

  const m = allSegments.length;
  const nodes: NodePoint[] = [];
  for (let i = 0; i < m; i++) {
    const prevSeg = allSegments[(i - 1 + m) % m];
    const currSeg = allSegments[i];
    const isCorner = cornerSegmentJoints.has(i);
    nodes.push({
      id: createGeoId('nd'),
      x: currSeg.p0.x,
      y: currSeg.p0.y,
      type: isCorner ? 'corner' : 'smooth',
      inHandle: prevSeg.p2,
      outHandle: currSeg.p1,
    });
  }

  return {
    id: createGeoId('cnt'),
    closed: true,
    nodes,
  };
}
