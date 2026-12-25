import type { Contour, NodePoint, Vec2 } from '../types/project';
import {
  createGeoId,
  evalCubic,
  resolveSegmentControls,
  vecDist,
  vecDot,
  vecLen,
  vecNormalize,
  vecSub,
} from './bezier';
import { detectCornerIndices, fitCubicSpline, rdpSimplify } from './fitCurve';

const MIN_NODE_DIST = 1.5;
const PRESERVE_CORNER_ANGLE_DEG = 38;

function cloneNode(node: NodePoint): NodePoint {
  return {
    ...node,
    inHandle: node.inHandle ? { ...node.inHandle } : null,
    outHandle: node.outHandle ? { ...node.outHandle } : null,
  };
}

function pointToLineDistance(pt: Vec2, a: Vec2, b: Vec2): { dist: number; t: number } {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-12) {
    return { dist: vecDist(pt, a), t: 0 };
  }
  const t = ((pt.x - a.x) * dx + (pt.y - a.y) * dy) / lenSq;
  const projX = a.x + t * dx;
  const projY = a.y + t * dy;
  return { dist: Math.hypot(pt.x - projX, pt.y - projY), t };
}

function cleanTinyHandles(node: NodePoint): NodePoint {
  const n = cloneNode(node);
  if (n.inHandle && vecDist(n, n.inHandle) < 0.25) {
    n.inHandle = null;
  }
  if (n.outHandle && vecDist(n, n.outHandle) < 0.25) {
    n.outHandle = null;
  }
  return n;
}

/**
 * Step 1: Remove zero-length segments and merge consecutive duplicate nodes (`dist < 1.5`).
 */
function removeDuplicateNodes(nodes: NodePoint[], closed: boolean): NodePoint[] {
  if (nodes.length <= 1) return nodes.map(cleanTinyHandles);

  const deduped: NodePoint[] = [cleanTinyHandles(nodes[0])];
  for (let i = 1; i < nodes.length; i++) {
    const curr = cleanTinyHandles(nodes[i]);
    const prev = deduped[deduped.length - 1];
    const dist = vecDist(prev, curr);
    const hasSignificantCurve =
      (prev.outHandle && vecDist(prev, prev.outHandle) > MIN_NODE_DIST * 2) ||
      (curr.inHandle && vecDist(curr, curr.inHandle) > MIN_NODE_DIST * 2);

    if (dist < MIN_NODE_DIST && !hasSignificantCurve) {
      // Merge `curr` into `prev`, preserving outgoing geometry of `curr`
      prev.outHandle = curr.outHandle ? { ...curr.outHandle } : null;
      if (prev.type === 'corner' || curr.type === 'corner') {
        prev.type = 'corner';
      }
    } else {
      deduped.push(curr);
    }
  }

  if (closed && deduped.length > 2) {
    const first = deduped[0];
    const last = deduped[deduped.length - 1];
    const dist = vecDist(last, first);
    const hasSignificantCurve =
      (last.outHandle && vecDist(last, last.outHandle) > MIN_NODE_DIST * 2) ||
      (first.inHandle && vecDist(first, first.inHandle) > MIN_NODE_DIST * 2);

    if (dist < MIN_NODE_DIST && !hasSignificantCurve) {
      first.inHandle = last.inHandle ? { ...last.inHandle } : null;
      if (last.type === 'corner' || first.type === 'corner') {
        first.type = 'corner';
      }
      deduped.pop();
    }
  }

  return deduped;
}

function isMicroSegment(a: NodePoint, b: NodePoint, microMaxLen: number): boolean {
  const chord = vecDist(a, b);
  if (chord > microMaxLen) return false;
  if (a.outHandle === null && b.inHandle === null) return true;
  const h1 = a.outHandle ? vecDist(a, a.outHandle) : 0;
  const h2 = b.inHandle ? vecDist(b, b.inHandle) : 0;
  return h1 <= microMaxLen && h2 <= microMaxLen;
}

function sampleSegmentPoints(a: NodePoint, b: NodePoint): Vec2[] {
  if (a.outHandle === null && b.inHandle === null) {
    return [{ x: b.x, y: b.y }];
  }
  const { p0, p1, p2, p3 } = resolveSegmentControls(a, b);
  const pts: Vec2[] = [];
  const steps = 4;
  for (let s = 1; s <= steps; s++) {
    pts.push(evalCubic(p0, p1, p2, p3, s / steps));
  }
  return pts;
}

/**
 * Step 2: Detect runs of staircase micro-segments (`>= 3` consecutive short segments)
 * and replace each run with RDP-cleaned + fitted cubic Bézier curves while preserving
 * corners (`angle > 38°`).
 */
function cleanStaircaseRuns(
  nodes: NodePoint[],
  closed: boolean,
  tolerance: number,
): NodePoint[] {
  const n = nodes.length;
  if (n < 4) return nodes;

  const microMaxLen = Math.max(10, tolerance * 4.5);
  const segCount = closed ? n : n - 1;
  const isMicro: boolean[] = new Array(segCount);
  let microCount = 0;

  for (let i = 0; i < segCount; i++) {
    const a = nodes[i];
    const b = nodes[(i + 1) % n];
    const flag = isMicroSegment(a, b, microMaxLen);
    isMicro[i] = flag;
    if (flag) microCount++;
  }

  if (microCount < 3) return nodes;

  // Case A: Entire closed contour consists of micro-segments (e.g., dense VTracer/staircase contour)
  if (closed && microCount === segCount) {
    const polyPts: Vec2[] = [{ x: nodes[0].x, y: nodes[0].y }];
    for (let i = 0; i < segCount; i++) {
      polyPts.push(...sampleSegmentPoints(nodes[i], nodes[(i + 1) % n]));
    }
    if (polyPts.length > 2) polyPts.pop();

    // Preserve macro corners while stripping staircase jitter
    const rdpPts = rdpClosedRing(polyPts, Math.max(1.2, tolerance * 1.25));
    if (rdpPts.length >= 3) {
      const fitted = fitCubicWithCornerThreshold(rdpPts, true, Math.max(0.9, tolerance));
      if (fitted.nodes.length >= 3) {
        return fitted.nodes;
      }
    }
    return nodes;
  }

  // Case B: Replace contiguous runs of >= 3 micro-segments
  const out: NodePoint[] = [];
  let i = 0;
  while (i < segCount) {
    if (!isMicro[i]) {
      out.push(cloneNode(nodes[i]));
      i++;
      continue;
    }

    let j = i;
    while (j < segCount && isMicro[j]) {
      j++;
    }
    const runLen = j - i;
    if (runLen < 3) {
      for (let k = i; k < j; k++) {
        out.push(cloneNode(nodes[k]));
      }
      i = j;
      continue;
    }

    // Collect polyline across segments [i .. j-1]
    const startNode = nodes[i];
    const endNode = nodes[j % n];
    const runPts: Vec2[] = [{ x: startNode.x, y: startNode.y }];
    for (let k = i; k < j; k++) {
      runPts.push(...sampleSegmentPoints(nodes[k], nodes[(k + 1) % n]));
    }

    const rdpPts = rdpSimplify(runPts, Math.max(1.2, tolerance * 1.25));
    const fitted = fitCubicWithCornerThreshold(rdpPts, false, Math.max(0.9, tolerance));

    if (fitted.nodes.length >= 2) {
      const fNodes = fitted.nodes;
      fNodes[0].inHandle = startNode.inHandle ? { ...startNode.inHandle } : null;
      fNodes[0].type = startNode.type === 'corner' ? 'corner' : fNodes[0].type;
      // Push all nodes except the final one (which is `endNode`, pushed on the next iteration or at loop end)
      for (let m = 0; m < fNodes.length - 1; m++) {
        out.push(fNodes[m]);
      }
      if (j < n) {
        nodes[j] = {
          ...endNode,
          inHandle: fNodes[fNodes.length - 1].inHandle,
          type: endNode.type === 'corner' ? 'corner' : fNodes[fNodes.length - 1].type,
        };
      } else if (closed && out.length > 0) {
        out[0].inHandle = fNodes[fNodes.length - 1].inHandle;
      }
    } else {
      for (let k = i; k < j; k++) {
        out.push(cloneNode(nodes[k]));
      }
    }

    i = j;
  }

  if (!closed && n > 0) {
    out.push(cloneNode(nodes[n - 1]));
  }

  return out;
}

function rdpClosedRing(points: Vec2[], epsilon: number): Vec2[] {
  if (points.length <= 4) return points;
  // Find two farthest points (approximate diameter) to split closed ring reliably
  let idxA = 0;
  let maxD = -1;
  for (let i = 1; i < points.length; i++) {
    const d = vecDist(points[0], points[i]);
    if (d > maxD) {
      maxD = d;
      idxA = i;
    }
  }
  let idxB = 0;
  maxD = -1;
  for (let i = 0; i < points.length; i++) {
    const d = vecDist(points[idxA], points[i]);
    if (d > maxD) {
      maxD = d;
      idxB = i;
    }
  }

  const lo = Math.min(idxA, idxB);
  const hi = Math.max(idxA, idxB);
  if (lo === hi) return rdpSimplify(points, epsilon);

  const half1 = points.slice(lo, hi + 1);
  const half2 = [...points.slice(hi), ...points.slice(0, lo + 1)];
  const s1 = rdpSimplify(half1, epsilon);
  const s2 = rdpSimplify(half2, epsilon);
  return [...s1.slice(0, -1), ...s2.slice(0, -1)];
}

function fitCubicWithCornerThreshold(
  points: Vec2[],
  closed: boolean,
  maxError: number,
): Contour {
  if (points.length < 3) {
    return fitCubicSpline(points, closed, maxError);
  }
  const corners = detectCornerIndices(points, closed, PRESERVE_CORNER_ANGLE_DEG);
  if (!closed && corners.length > 0) {
    const bounds = [0, ...corners, points.length - 1];
    const combinedNodes: NodePoint[] = [];
    for (let i = 0; i < bounds.length - 1; i++) {
      const a = bounds[i];
      const b = bounds[i + 1];
      if (b <= a) continue;
      const piece = fitCubicSpline(points.slice(a, b + 1), false, maxError);
      if (piece.nodes.length === 0) continue;
      if (combinedNodes.length === 0) {
        combinedNodes.push(...piece.nodes);
      } else {
        const last = combinedNodes[combinedNodes.length - 1];
        last.outHandle = piece.nodes[0].outHandle;
        last.type = 'corner';
        combinedNodes.push(...piece.nodes.slice(1));
      }
    }
    return { id: createGeoId('cnt'), closed: false, nodes: combinedNodes };
  }
  return fitCubicSpline(points, closed, maxError);
}

/**
 * Step 3: Collapse nearly collinear nodes (`perpDev < tolerance`).
 */
function collapseCollinearNodes(
  nodes: NodePoint[],
  closed: boolean,
  tolerance: number,
): NodePoint[] {
  const minKeep = closed ? 2 : 2;
  if (nodes.length <= minKeep) return nodes;

  let current = nodes.map(cloneNode);
  let changed = true;

  while (changed && current.length > minKeep) {
    changed = false;
    const n = current.length;
    const startIdx = closed ? 0 : 1;
    const endIdx = closed ? n : n - 1;

    for (let i = startIdx; i < endIdx; i++) {
      if (current.length <= minKeep) break;
      const prev = current[(i - 1 + n) % n];
      const curr = current[i];
      const next = current[(i + 1) % n];

      // Never collapse a 3-node closed contour down to 2 nodes unless the remaining
      // 2-node contour has at least one cubic curve handle.
      if (closed && current.length === 3) {
        const remainingHaveCubic =
          prev.outHandle !== null ||
          next.inHandle !== null ||
          next.outHandle !== null ||
          prev.inHandle !== null;
        if (!remainingHaveCubic) continue;
      }

      const isStraightFlanked =
        prev.outHandle === null &&
        curr.inHandle === null &&
        curr.outHandle === null &&
        next.inHandle === null;

      // Also allow collapsing collinear smooth nodes whose handles all lie within tolerance of chord
      const isCollinearFlatCurve =
        curr.type !== 'corner' &&
        (prev.outHandle === null || pointToLineDistance(prev.outHandle, prev, next).dist < tolerance) &&
        (curr.inHandle === null || pointToLineDistance(curr.inHandle, prev, next).dist < tolerance) &&
        (curr.outHandle === null || pointToLineDistance(curr.outHandle, prev, next).dist < tolerance) &&
        (next.inHandle === null || pointToLineDistance(next.inHandle, prev, next).dist < tolerance);

      if (!isStraightFlanked && !isCollinearFlatCurve) continue;

      const { dist, t } = pointToLineDistance(curr, prev, next);
      // Ensure it is an intermediate point (not a sharp reversal spike!)
      const v1 = vecNormalize(vecSub(curr, prev));
      const v2 = vecNormalize(vecSub(next, curr));
      const sameDirection = vecDot(v1, v2) > Math.cos((PRESERVE_CORNER_ANGLE_DEG * Math.PI) / 180);

      if (dist < tolerance && t >= -0.05 && t <= 1.05 && sameDirection) {
        if (isStraightFlanked) {
          prev.outHandle = null;
          next.inHandle = null;
        }
        current.splice(i, 1);
        changed = true;
        break;
      }
    }
  }

  return current;
}

/**
 * Step 4: Harmonize handle collinearity on `smooth` nodes and mirroring on `symmetric` nodes.
 */
function harmonizeSmoothHandles(nodes: NodePoint[]): NodePoint[] {
  return nodes.map((raw) => {
    const node = cloneNode(raw);
    if (node.type === 'corner') return node;
    if (!node.inHandle || !node.outHandle) return node;

    const inVec = vecSub(node.inHandle, node);
    const outVec = vecSub(node.outHandle, node);
    const inLen = vecLen(inVec);
    const outLen = vecLen(outVec);

    if (inLen < 1e-6 || outLen < 1e-6) return node;

    const inDir = { x: inVec.x / inLen, y: inVec.y / inLen };
    const outDir = { x: outVec.x / outLen, y: outVec.y / outLen };
    const avgDir = vecNormalize({
      x: outDir.x - inDir.x,
      y: outDir.y - inDir.y,
    });

    if (vecLen(avgDir) < 1e-6) {
      // Handles point in exact same direction — demote to corner to avoid destroying geometry
      node.type = 'corner';
      return node;
    }

    if (node.type === 'symmetric') {
      const avgLen = 0.5 * (inLen + outLen);
      node.outHandle = {
        x: node.x + avgDir.x * avgLen,
        y: node.y + avgDir.y * avgLen,
      };
      node.inHandle = {
        x: node.x - avgDir.x * avgLen,
        y: node.y - avgDir.y * avgLen,
      };
    } else {
      // smooth: enforce exact collinearity while preserving each handle's length
      node.outHandle = {
        x: node.x + avgDir.x * outLen,
        y: node.y + avgDir.y * outLen,
      };
      node.inHandle = {
        x: node.x - avgDir.x * inLen,
        y: node.y - avgDir.y * inLen,
      };
    }
    return node;
  });
}

/**
 * Clean up and simplify a contour:
 * - Removes zero-length segments & duplicate consecutive nodes (`dist < 1.5`)
 * - Cleans staircase micro-segments into fitted smooth cubic Béziers while preserving corners (`angle > 38°`)
 * - Collapses nearly collinear nodes (`perpDev < tolerance`)
 * - Harmonizes `smooth` & `symmetric` handle collinearity
 */
export function simplifyContour(contour: Contour, tolerance = 2.5): Contour {
  const safeTolerance = Math.max(0.2, tolerance);
  if (contour.nodes.length === 0) {
    return { ...contour, nodes: [] };
  }

  let nodes = removeDuplicateNodes(contour.nodes, contour.closed);
  nodes = cleanStaircaseRuns(nodes, contour.closed, safeTolerance);
  nodes = removeDuplicateNodes(nodes, contour.closed);
  nodes = collapseCollinearNodes(nodes, contour.closed, safeTolerance);
  nodes = harmonizeSmoothHandles(nodes);

  return {
    ...contour,
    nodes,
  };
}

/** Validate that a contour has non-degenerate drawable geometry (including 2-node closed cubic loops). */
export function isValidContour(c: Contour): boolean {
  if (!c.closed) return c.nodes.length >= 2;
  if (c.nodes.length >= 3) return true;
  if (c.nodes.length === 2) {
    return (
      c.nodes[0].outHandle !== null ||
      c.nodes[1].inHandle !== null ||
      c.nodes[1].outHandle !== null ||
      c.nodes[0].inHandle !== null
    );
  }
  return false;
}

/** Simplify an array of contours, dropping degenerate empty contours. */
export function simplifyContours(contours: Contour[], tolerance = 2.5): Contour[] {
  return contours
    .map((c) => simplifyContour(c, tolerance))
    .filter(isValidContour);
}
