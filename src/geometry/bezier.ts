import type { Contour, NodePoint, Vec2 } from '../types/project';

export interface BBox {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface ClosestSegmentPoint {
  point: Vec2;
  t: number;
  distance: number;
}

export interface ClosestContourPoint extends ClosestSegmentPoint {
  segmentIndex: number;
}

export interface CubicSplitResult {
  left: [Vec2, Vec2, Vec2, Vec2];
  right: [Vec2, Vec2, Vec2, Vec2];
}

let geoIdCounter = 0;

export function createGeoId(prefix = 'pt'): string {
  geoIdCounter += 1;
  return `${prefix}_${geoIdCounter.toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

export function vecDistSq(a: Vec2, b: Vec2): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  return dx * dx + dy * dy;
}

export function vecDist(a: Vec2, b: Vec2): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

export function vecAdd(a: Vec2, b: Vec2): Vec2 {
  return { x: a.x + b.x, y: a.y + b.y };
}

export function vecSub(a: Vec2, b: Vec2): Vec2 {
  return { x: a.x - b.x, y: a.y - b.y };
}

export function vecScale(v: Vec2, s: number): Vec2 {
  return { x: v.x * s, y: v.y * s };
}

export function vecDot(a: Vec2, b: Vec2): number {
  return a.x * b.x + a.y * b.y;
}

export function vecCross(a: Vec2, b: Vec2): number {
  return a.x * b.y - a.y * b.x;
}

export function vecLen(v: Vec2): number {
  return Math.hypot(v.x, v.y);
}

export function vecNormalize(v: Vec2): Vec2 {
  const len = Math.hypot(v.x, v.y);
  if (len < 1e-9) return { x: 0, y: 0 };
  return { x: v.x / len, y: v.y / len };
}

export function vecLerp(a: Vec2, b: Vec2, t: number): Vec2 {
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
  };
}

/** Resolve effective cubic control points for a segment from `a` to `b`. */
export function resolveSegmentControls(
  a: Pick<NodePoint, 'x' | 'y' | 'outHandle'>,
  b: Pick<NodePoint, 'x' | 'y' | 'inHandle'>,
): { p0: Vec2; p1: Vec2; p2: Vec2; p3: Vec2; isLine: boolean } {
  const p0: Vec2 = { x: a.x, y: a.y };
  const p3: Vec2 = { x: b.x, y: b.y };
  const isLine = a.outHandle === null && b.inHandle === null;
  const p1: Vec2 = a.outHandle ? { x: a.outHandle.x, y: a.outHandle.y } : vecLerp(p0, p3, 1 / 3);
  const p2: Vec2 = b.inHandle ? { x: b.inHandle.x, y: b.inHandle.y } : vecLerp(p0, p3, 2 / 3);
  return { p0, p1, p2, p3, isLine };
}

/** Exact cubic Bézier evaluation at parameter t in [0, 1]. */
export function evalCubic(p0: Vec2, p1: Vec2, p2: Vec2, p3: Vec2, t: number): Vec2 {
  const u = 1 - t;
  const uu = u * u;
  const tt = t * t;
  const uuu = uu * u;
  const ttt = tt * t;
  const threeUUT = 3 * uu * t;
  const threeUTT = 3 * u * tt;
  return {
    x: uuu * p0.x + threeUUT * p1.x + threeUTT * p2.x + ttt * p3.x,
    y: uuu * p0.y + threeUUT * p1.y + threeUTT * p2.y + ttt * p3.y,
  };
}

/** Exact first derivative B'(t) of a cubic Bézier curve. */
export function evalCubicDerivative(p0: Vec2, p1: Vec2, p2: Vec2, p3: Vec2, t: number): Vec2 {
  const u = 1 - t;
  const uu = u * u;
  const tt = t * t;
  const twoUT = 2 * u * t;
  return {
    x: 3 * (uu * (p1.x - p0.x) + twoUT * (p2.x - p1.x) + tt * (p3.x - p2.x)),
    y: 3 * (uu * (p1.y - p0.y) + twoUT * (p2.y - p1.y) + tt * (p3.y - p2.y)),
  };
}

/** Exact second derivative B''(t) of a cubic Bézier curve. */
export function evalCubicSecondDerivative(p0: Vec2, p1: Vec2, p2: Vec2, p3: Vec2, t: number): Vec2 {
  const u = 1 - t;
  return {
    x: 6 * (u * (p2.x - 2 * p1.x + p0.x) + t * (p3.x - 2 * p2.x + p1.x)),
    y: 6 * (u * (p2.y - 2 * p1.y + p0.y) + t * (p3.y - 2 * p2.y + p1.y)),
  };
}

/** Exact De Casteljau subdivision of cubic Bézier [p0, p1, p2, p3] at parameter t. */
export function splitCubicAt(p0: Vec2, p1: Vec2, p2: Vec2, p3: Vec2, t: number): CubicSplitResult {
  const q0 = vecLerp(p0, p1, t);
  const q1 = vecLerp(p1, p2, t);
  const q2 = vecLerp(p2, p3, t);
  const r0 = vecLerp(q0, q1, t);
  const r1 = vecLerp(q1, q2, t);
  const s = vecLerp(r0, r1, t);
  return {
    left: [p0, q0, r0, s],
    right: [s, r1, q2, p3],
  };
}

/**
 * Closest point and Euclidean distance from `pt` to a segment from `p0` to `p3`
 * with optional cubic control points `p1` and `p2` (null defaults to straight-line handles).
 */
export function closestPointOnSegment(
  pt: Vec2,
  p0: Vec2,
  p1: Vec2 | null,
  p2: Vec2 | null,
  p3: Vec2,
): ClosestSegmentPoint {
  if (p1 === null && p2 === null) {
    const dx = p3.x - p0.x;
    const dy = p3.y - p0.y;
    const lenSq = dx * dx + dy * dy;
    if (lenSq < 1e-12) {
      return { point: { x: p0.x, y: p0.y }, t: 0, distance: vecDist(pt, p0) };
    }
    const rawT = ((pt.x - p0.x) * dx + (pt.y - p0.y) * dy) / lenSq;
    const t = Math.max(0, Math.min(1, rawT));
    const point = { x: p0.x + t * dx, y: p0.y + t * dy };
    return { point, t, distance: vecDist(pt, point) };
  }

  const c1 = p1 ?? vecLerp(p0, p3, 1 / 3);
  const c2 = p2 ?? vecLerp(p0, p3, 2 / 3);

  const samples = 32;
  let bestT = 0;
  let bestPt = p0;
  let bestDistSq = vecDistSq(pt, p0);

  for (let i = 1; i <= samples; i++) {
    const t = i / samples;
    const candidate = evalCubic(p0, c1, c2, p3, t);
    const dSq = vecDistSq(pt, candidate);
    if (dSq < bestDistSq) {
      bestDistSq = dSq;
      bestT = t;
      bestPt = candidate;
    }
  }

  // Local golden-section / ternary refinement around bestT, plus Newton polish
  let lo = Math.max(0, bestT - 1 / samples);
  let hi = Math.min(1, bestT + 1 / samples);
  for (let iter = 0; iter < 16; iter++) {
    const m1 = lo + (hi - lo) / 3;
    const m2 = hi - (hi - lo) / 3;
    const d1 = vecDistSq(pt, evalCubic(p0, c1, c2, p3, m1));
    const d2 = vecDistSq(pt, evalCubic(p0, c1, c2, p3, m2));
    if (d1 < d2) {
      hi = m2;
    } else {
      lo = m1;
    }
  }

  let t = 0.5 * (lo + hi);
  for (let iter = 0; iter < 4; iter++) {
    const pos = evalCubic(p0, c1, c2, p3, t);
    const d1 = evalCubicDerivative(p0, c1, c2, p3, t);
    const d2 = evalCubicSecondDerivative(p0, c1, c2, p3, t);
    const diff = vecSub(pos, pt);
    const fPrime = vecDot(diff, d1);
    const fDoublePrime = vecDot(d1, d1) + vecDot(diff, d2);
    if (Math.abs(fDoublePrime) < 1e-9) break;
    const nextT = Math.max(lo, Math.min(hi, t - fPrime / fDoublePrime));
    if (Math.abs(nextT - t) < 1e-7) {
      t = nextT;
      break;
    }
    t = nextT;
  }

  const refinedPt = evalCubic(p0, c1, c2, p3, t);
  const refinedDistSq = vecDistSq(pt, refinedPt);
  if (refinedDistSq <= bestDistSq) {
    bestT = t;
    bestPt = refinedPt;
    bestDistSq = refinedDistSq;
  }

  return {
    point: bestPt,
    t: bestT,
    distance: Math.sqrt(bestDistSq),
  };
}

/** Find closest point across all segments of a contour. */
export function closestPointOnContour(pt: Vec2, contour: Contour): ClosestContourPoint | null {
  const n = contour.nodes.length;
  if (n === 0) return null;
  if (n === 1) {
    const only = contour.nodes[0];
    return {
      point: { x: only.x, y: only.y },
      t: 0,
      distance: vecDist(pt, only),
      segmentIndex: 0,
    };
  }

  const segCount = contour.closed ? n : n - 1;
  let best: ClosestContourPoint | null = null;

  for (let i = 0; i < segCount; i++) {
    const a = contour.nodes[i];
    const b = contour.nodes[(i + 1) % n];
    const hit = closestPointOnSegment(pt, { x: a.x, y: a.y }, a.outHandle, b.inHandle, { x: b.x, y: b.y });
    if (!best || hit.distance < best.distance) {
      best = { ...hit, segmentIndex: i };
    }
  }
  return best;
}

/** Exact analytical bounding box of a single cubic Bézier segment. */
export function segmentBounds(p0: Vec2, p1: Vec2 | null, p2: Vec2 | null, p3: Vec2): BBox {
  let minX = Math.min(p0.x, p3.x);
  let maxX = Math.max(p0.x, p3.x);
  let minY = Math.min(p0.y, p3.y);
  let maxY = Math.max(p0.y, p3.y);

  if (p1 === null && p2 === null) {
    return { minX, minY, maxX, maxY };
  }

  const c1 = p1 ?? vecLerp(p0, p3, 1 / 3);
  const c2 = p2 ?? vecLerp(p0, p3, 2 / 3);

  const checkAxis = (v0: number, v1: number, v2: number, v3: number, isX: boolean) => {
    const a = 3 * (-v0 + 3 * v1 - 3 * v2 + v3);
    const b = 6 * (v0 - 2 * v1 + v2);
    const c = 3 * (v1 - v0);

    const roots: number[] = [];
    if (Math.abs(a) < 1e-9) {
      if (Math.abs(b) > 1e-9) {
        roots.push(-c / b);
      }
    } else {
      const disc = b * b - 4 * a * c;
      if (disc >= 0) {
        const sqrtDisc = Math.sqrt(disc);
        roots.push((-b + sqrtDisc) / (2 * a));
        if (disc > 1e-12) {
          roots.push((-b - sqrtDisc) / (2 * a));
        }
      }
    }

    for (const t of roots) {
      if (t > 0 && t < 1) {
        const pt = evalCubic(p0, c1, c2, p3, t);
        if (isX) {
          minX = Math.min(minX, pt.x);
          maxX = Math.max(maxX, pt.x);
        } else {
          minY = Math.min(minY, pt.y);
          maxY = Math.max(maxY, pt.y);
        }
      }
    }
  };

  checkAxis(p0.x, c1.x, c2.x, p3.x, true);
  checkAxis(p0.y, c1.y, c2.y, p3.y, false);

  return { minX, minY, maxX, maxY };
}

/** Exact bounding box of a contour. Returns null if contour has no nodes. */
export function contourBounds(contour: Contour): BBox | null {
  const n = contour.nodes.length;
  if (n === 0) return null;
  if (n === 1) {
    const p = contour.nodes[0];
    return { minX: p.x, minY: p.y, maxX: p.x, maxY: p.y };
  }

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  const segCount = contour.closed ? n : n - 1;
  for (let i = 0; i < segCount; i++) {
    const a = contour.nodes[i];
    const b = contour.nodes[(i + 1) % n];
    const box = segmentBounds({ x: a.x, y: a.y }, a.outHandle, b.inHandle, { x: b.x, y: b.y });
    minX = Math.min(minX, box.minX);
    minY = Math.min(minY, box.minY);
    maxX = Math.max(maxX, box.maxX);
    maxY = Math.max(maxY, box.maxY);
  }

  return { minX, minY, maxX, maxY };
}

/** Combined bounding box across multiple contours. */
export function contoursBounds(contours: Contour[]): BBox | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let hasAny = false;

  for (const contour of contours) {
    const box = contourBounds(contour);
    if (!box) continue;
    hasAny = true;
    minX = Math.min(minX, box.minX);
    minY = Math.min(minY, box.minY);
    maxX = Math.max(maxX, box.maxX);
    maxY = Math.max(maxY, box.maxY);
  }

  return hasAny ? { minX, minY, maxX, maxY } : null;
}

function fmtNum(v: number): string {
  const rounded = Math.round(v * 1000) / 1000;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(3).replace(/\.?0+$/, '');
}

/**
 * Convert a Contour into an SVG path `d` string using only `M`, `L`, `C`, `Z` commands.
 * Optional `transformFn` maps points from Font Design Space to target SVG/screen space.
 */
export function contourToSvgPathD(
  contour: Contour,
  transformFn?: (pt: Vec2) => Vec2,
): string {
  const nodes = contour.nodes;
  if (nodes.length === 0) return '';

  const tx = transformFn ?? ((p: Vec2) => p);
  const start = tx({ x: nodes[0].x, y: nodes[0].y });
  const parts: string[] = [`M ${fmtNum(start.x)} ${fmtNum(start.y)}`];

  const segCount = contour.closed ? nodes.length : nodes.length - 1;
  for (let i = 0; i < segCount; i++) {
    const a = nodes[i];
    const b = nodes[(i + 1) % nodes.length];
    const end = tx({ x: b.x, y: b.y });
    if (a.outHandle === null && b.inHandle === null) {
      parts.push(`L ${fmtNum(end.x)} ${fmtNum(end.y)}`);
    } else {
      const p0: Vec2 = { x: a.x, y: a.y };
      const p3: Vec2 = { x: b.x, y: b.y };
      const c1 = tx(a.outHandle ?? vecLerp(p0, p3, 1 / 3));
      const c2 = tx(b.inHandle ?? vecLerp(p0, p3, 2 / 3));
      parts.push(
        `C ${fmtNum(c1.x)} ${fmtNum(c1.y)} ${fmtNum(c2.x)} ${fmtNum(c2.y)} ${fmtNum(end.x)} ${fmtNum(end.y)}`,
      );
    }
  }

  if (contour.closed && nodes.length >= 2) {
    parts.push('Z');
  }
  return parts.join(' ');
}

/** Flatten a contour into a dense polyline for exact area / containment checks. */
export function flattenContourToPolygon(contour: Contour, stepsPerCurve = 16): Vec2[] {
  const nodes = contour.nodes;
  if (nodes.length === 0) return [];
  const pts: Vec2[] = [];
  const segCount = contour.closed ? nodes.length : nodes.length - 1;

  for (let i = 0; i < segCount; i++) {
    const a = nodes[i];
    const b = nodes[(i + 1) % nodes.length];
    if (i === 0) {
      pts.push({ x: a.x, y: a.y });
    }
    if (a.outHandle === null && b.inHandle === null) {
      pts.push({ x: b.x, y: b.y });
    } else {
      const { p0, p1, p2, p3 } = resolveSegmentControls(a, b);
      for (let s = 1; s <= stepsPerCurve; s++) {
        pts.push(evalCubic(p0, p1, p2, p3, s / stepsPerCurve));
      }
    }
  }
  return pts;
}

/**
 * Signed area of a contour in Font Design Space (Y-up).
 * Positive (> 0) = counter-clockwise in Y-up.
 * Negative (< 0) = clockwise in Y-up.
 */
export function signedArea(contour: Contour): number {
  const nodes = contour.nodes;
  if (nodes.length < 2) return 0;
  if (nodes.length === 2 && !contour.closed) return 0;

  // Exact Green's theorem integral over cubic Bézier boundary segments
  // Area = 0.5 * sum( integral (x dy - y dx) )
  // Using high-precision adaptive Gauss-Legendre or dense polygon (16-step) is exact to <1e-4,
  // and exact cubic integral formula is analytical:
  let sum = 0;
  for (let i = 0; i < nodes.length; i++) {
    const a = nodes[i];
    const b = nodes[(i + 1) % nodes.length];
    if (a.outHandle === null && b.inHandle === null) {
      sum += a.x * b.y - b.x * a.y;
    } else {
      const { p0, p1, p2, p3 } = resolveSegmentControls(a, b);
      // Exact cubic Bézier Green's theorem integral:
      // 2 * Area_seg = (
      //   6*x0*y1 + 3*x0*y2 + x0*y3 - 6*x1*y0 + 3*x1*y2 + 3*x1*y3
      //   - 3*x2*y0 - 3*x2*y1 + 6*x2*y3 - x3*y0 - 3*x3*y1 - 6*x3*y2
      // ) / 10
      const segArea2 =
        (6 * (p0.x * p1.y - p1.x * p0.y) +
          3 * (p0.x * p2.y - p2.x * p0.y) +
          (p0.x * p3.y - p3.x * p0.y) +
          3 * (p1.x * p2.y - p2.x * p1.y) +
          3 * (p1.x * p3.y - p3.x * p1.y) +
          6 * (p2.x * p3.y - p3.x * p2.y)) /
        10;
      sum += segArea2;
    }
  }
  return 0.5 * sum;
}

/** Ray-casting point-in-contour test on flattened contour polygon. */
export function isPointInContour(pt: Vec2, contour: Contour): boolean {
  if (contour.nodes.length < 2) return false;
  if (contour.nodes.length === 2 && !contour.closed) return false;
  const poly = flattenContourToPolygon(contour, 16);
  let inside = false;
  const len = poly.length;
  for (let i = 0, j = len - 1; i < len; j = i++) {
    const xi = poly[i].x;
    const yi = poly[i].y;
    const xj = poly[j].x;
    const yj = poly[j].y;

    const intersects =
      (yi > pt.y) !== (yj > pt.y) &&
      pt.x < ((xj - xi) * (pt.y - yi)) / (yj - yi + 1e-18) + xi;
    if (intersects) inside = !inside;
  }
  return inside;
}

/** Reverse the winding direction of a contour while preserving exact geometry. */
export function reverseContour(contour: Contour): Contour {
  const reversedNodes = [...contour.nodes].reverse().map((node) => ({
    ...node,
    inHandle: node.outHandle ? { ...node.outHandle } : null,
    outHandle: node.inHandle ? { ...node.inHandle } : null,
  }));
  return {
    ...contour,
    nodes: reversedNodes,
  };
}

/**
 * Enforce `smooth` collinearity or `symmetric` mirroring after moving a handle.
 * - `smooth`: rotates the opposite handle to remain collinear (`angle = movedAngle + pi`)
 *   while preserving the opposite handle's distance from the anchor.
 * - `symmetric`: mirrors the opposite handle (`opposite = 2*anchor - moved`).
 * - `corner`: leaves handles independent.
 */
export function enforceHandleConstraint(
  node: NodePoint,
  movedHandle: 'in' | 'out',
): NodePoint {
  const anchor: Vec2 = { x: node.x, y: node.y };
  const clone: NodePoint = {
    ...node,
    inHandle: node.inHandle ? { ...node.inHandle } : null,
    outHandle: node.outHandle ? { ...node.outHandle } : null,
  };

  if (clone.type === 'corner') {
    return clone;
  }

  const moved = movedHandle === 'out' ? clone.outHandle : clone.inHandle;
  const oppositeKey = movedHandle === 'out' ? 'inHandle' : 'outHandle';
  const opposite = clone[oppositeKey];

  if (clone.type === 'symmetric') {
    if (moved === null) {
      clone[oppositeKey] = null;
    } else {
      clone[oppositeKey] = {
        x: 2 * anchor.x - moved.x,
        y: 2 * anchor.y - moved.y,
      };
    }
    return clone;
  }

  // smooth
  if (moved === null || opposite === null) {
    return clone;
  }

  const dx = moved.x - anchor.x;
  const dy = moved.y - anchor.y;
  const movedLen = Math.hypot(dx, dy);
  if (movedLen < 1e-6) {
    return clone;
  }

  const oppLen = Math.hypot(opposite.x - anchor.x, opposite.y - anchor.y);
  if (oppLen < 1e-6) {
    return clone;
  }

  const ux = dx / movedLen;
  const uy = dy / movedLen;
  clone[oppositeKey] = {
    x: anchor.x - ux * oppLen,
    y: anchor.y - uy * oppLen,
  };
  return clone;
}
