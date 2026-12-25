import type { Contour, NodePoint, Vec2 } from '../types/project';
import { createGeoId, resolveSegmentControls, splitCubicAt } from './bezier';

const EXTREMUM_MIN_T = 0.015;
const EXTREMUM_MAX_T = 0.985;
const EXTREMUM_DEDUPE_EPS = 0.01;

function solveQuadraticDerivativeRoots(v0: number, v1: number, v2: number, v3: number): number[] {
  // B(t) = (1-t)^3 v0 + 3(1-t)^2 t v1 + 3(1-t) t^2 v2 + t^3 v3
  // B'(t) = 3 [ a t^2 + b t + c ] where:
  // a = -v0 + 3v1 - 3v2 + v3
  // b = 2(v0 - 2v1 + v2)
  // c = v1 - v0
  const a = -v0 + 3 * v1 - 3 * v2 + v3;
  const b = 2 * (v0 - 2 * v1 + v2);
  const c = v1 - v0;

  const roots: number[] = [];
  if (Math.abs(a) < 1e-9) {
    if (Math.abs(b) > 1e-9) {
      roots.push(-c / b);
    }
    return roots;
  }

  const disc = b * b - 4 * a * c;
  if (disc < 0) return roots;

  if (disc < 1e-12) {
    roots.push(-b / (2 * a));
    return roots;
  }

  const sqrtDisc = Math.sqrt(disc);
  roots.push((-b - sqrtDisc) / (2 * a));
  roots.push((-b + sqrtDisc) / (2 * a));
  return roots;
}

/**
 * Find all interior parameter values t in (0.015, 0.985) where dx/dt = 0 or dy/dt = 0
 * for cubic Bézier [p0, p1, p2, p3], sorted ascending and deduplicated.
 */
export function findCubicExtremumTs(p0: Vec2, p1: Vec2, p2: Vec2, p3: Vec2): number[] {
  const candidates = [
    ...solveQuadraticDerivativeRoots(p0.x, p1.x, p2.x, p3.x),
    ...solveQuadraticDerivativeRoots(p0.y, p1.y, p2.y, p3.y),
  ]
    .filter((t) => Number.isFinite(t) && t > EXTREMUM_MIN_T && t < EXTREMUM_MAX_T)
    .sort((a, b) => a - b);

  const deduped: number[] = [];
  for (const t of candidates) {
    if (deduped.length === 0 || t - deduped[deduped.length - 1] > EXTREMUM_DEDUPE_EPS) {
      deduped.push(t);
    }
  }
  return deduped;
}

/**
 * Insert smooth extremum nodes on all curved segments of `contour` via sequential
 * De Casteljau subdivision.
 */
export function addExtremesToContour(contour: Contour): Contour {
  const nodes = contour.nodes;
  const n = nodes.length;
  if (n < 2) {
    return {
      ...contour,
      nodes: nodes.map((node) => ({
        ...node,
        inHandle: node.inHandle ? { ...node.inHandle } : null,
        outHandle: node.outHandle ? { ...node.outHandle } : null,
      })),
    };
  }

  const working: NodePoint[] = nodes.map((node) => ({
    ...node,
    inHandle: node.inHandle ? { ...node.inHandle } : null,
    outHandle: node.outHandle ? { ...node.outHandle } : null,
  }));

  const outNodes: NodePoint[] = [];
  const segCount = contour.closed ? n : n - 1;

  for (let i = 0; i < segCount; i++) {
    const a = working[i];
    const b = working[(i + 1) % n];

    if (i === 0) {
      outNodes.push(a);
    }

    if (a.outHandle !== null || b.inHandle !== null) {
      const { p0, p1, p2, p3 } = resolveSegmentControls(a, b);
      const ts = findCubicExtremumTs(p0, p1, p2, p3);

      if (ts.length > 0) {
        let curP0 = p0;
        let curP1 = p1;
        let curP2 = p2;
        const curP3 = p3;
        let prevT = 0;
        let prevNode = outNodes[outNodes.length - 1];

        for (const tOrig of ts) {
          const denom = 1 - prevT;
          if (denom <= 1e-6) break;
          const tLocal = (tOrig - prevT) / denom;
          if (tLocal <= 0.005 || tLocal >= 0.995) continue;

          const { left, right } = splitCubicAt(curP0, curP1, curP2, curP3, tLocal);
          prevNode.outHandle = left[1];

          const extremumNode: NodePoint = {
            id: createGeoId('ext'),
            x: left[3].x,
            y: left[3].y,
            type: 'smooth',
            inHandle: left[2],
            outHandle: right[1],
          };
          outNodes.push(extremumNode);

          prevNode = extremumNode;
          curP0 = right[0];
          curP1 = right[1];
          curP2 = right[2];
          prevT = tOrig;
        }

        b.inHandle = curP2;
      }
    }

    if (i < segCount - 1) {
      outNodes.push(b);
    } else if (!contour.closed) {
      outNodes.push(b);
    }
  }

  return {
    ...contour,
    nodes: outNodes,
  };
}

/** Add extremum nodes across an array of contours. */
export function addExtremesToContours(contours: Contour[]): Contour[] {
  return contours.map(addExtremesToContour);
}
