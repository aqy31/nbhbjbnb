import type { Contour, FontMetrics, NodePoint, Vec2 } from '../types/project';
import {
  evalCubic,
  resolveSegmentControls,
  vecDist,
  vecDot,
  vecLen,
  vecNormalize,
  vecSub,
} from './bezier';
import { addExtremesToContour } from './extremes';
import { detectCornerIndices, fitCubicSpline, rdpSimplify } from './fitCurve';
import { isValidContour, simplifyContour } from './simplify';

export interface UltraSmoothResult {
  contours: Contour[];
  beforeNodes: number;
  afterNodes: number;
}

export interface AutoArrangeResult {
  contours: Contour[];
  snappedMetrics: number;
  straightenedSegments: number;
  alignedHandles: number;
}

function sampleContourDense(contour: Contour, samplesPerCurve = 12): Vec2[] {
  const { nodes, closed } = contour;
  if (nodes.length === 0) return [];
  if (nodes.length === 1) return [{ x: nodes[0].x, y: nodes[0].y }];

  const segCount = closed ? nodes.length : nodes.length - 1;
  const pts: Vec2[] = [{ x: nodes[0].x, y: nodes[0].y }];
  for (let i = 0; i < segCount; i++) {
    const a = nodes[i];
    const b = nodes[(i + 1) % nodes.length];
    if (a.outHandle === null && b.inHandle === null) {
      const dist = vecDist(a, b);
      const steps = Math.max(1, Math.min(8, Math.round(dist / 24)));
      for (let s = 1; s <= steps; s++) {
        const t = s / steps;
        pts.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
      }
    } else {
      const { p0, p1, p2, p3 } = resolveSegmentControls(a, b);
      for (let s = 1; s <= samplesPerCurve; s++) {
        pts.push(evalCubic(p0, p1, p2, p3, s / samplesPerCurve));
      }
    }
  }
  if (closed && pts.length > 2) pts.pop();
  return pts;
}

/**
 * Corner-preserving Laplacian smoothing to eliminate hand-drawn tremor & jagged wobble
 * while keeping real sharp calligraphic reed-pen corners (> 44°) razor-sharp.
 */
function smoothPolylinePreserveCorners(
  points: Vec2[],
  closed: boolean,
  iterations = 5,
  strength = 0.48,
  cornerAngleDeg = 44,
): Vec2[] {
  if (points.length < 4) return points;
  const n = points.length;
  const cornerMask = new Array<boolean>(n).fill(false);

  // Detect true macro corners across a wider stride so micro-wobble never masquerades as a corner
  const stride = Math.min(3, Math.max(1, Math.floor(n / 10)));
  const cosThresh = Math.cos((cornerAngleDeg * Math.PI) / 180);

  for (let i = 0; i < n; i++) {
    if (!closed && (i === 0 || i === n - 1)) {
      cornerMask[i] = true;
      continue;
    }
    const prev = points[(i - stride + n) % n];
    const curr = points[i];
    const next = points[(i + stride) % n];
    const v1 = vecNormalize(vecSub(curr, prev));
    const v2 = vecNormalize(vecSub(next, curr));
    if (vecLen(v1) > 1e-6 && vecLen(v2) > 1e-6) {
      if (vecDot(v1, v2) < cosThresh) {
        cornerMask[i] = true;
      }
    }
  }

  let curr = points.map((p) => ({ x: p.x, y: p.y }));
  for (let it = 0; it < iterations; it++) {
    const next = curr.map((p) => ({ x: p.x, y: p.y }));
    for (let i = 0; i < n; i++) {
      if (cornerMask[i]) continue;
      if (!closed && (i === 0 || i === n - 1)) continue;
      const pPrev = curr[(i - 1 + n) % n];
      const pNext = curr[(i + 1) % n];
      const avgX = 0.5 * (pPrev.x + pNext.x);
      const avgY = 0.5 * (pPrev.y + pNext.y);
      next[i] = {
        x: curr[i].x + (avgX - curr[i].x) * strength,
        y: curr[i].y + (avgY - curr[i].y) * strength,
      };
    }
    curr = next;
  }
  return curr;
}

/**
 * Ultra-Smooth / Anti-Wobble tool («إزالة التعرجات»):
 * Turns shaky hand-drawn or wavy contours into silky-smooth, minimal cubic Bézier curves
 * while preserving genuine sharp calligraphic corners.
 */
export function ultraSmoothContours(contours: Contour[]): UltraSmoothResult {
  const beforeNodes = contours.reduce((acc, c) => acc + c.nodes.length, 0);

  const out: Contour[] = [];
  for (const contour of contours) {
    if (contour.nodes.length < 2) {
      out.push(contour);
      continue;
    }

    // Small 4-node diamond nuqta polygons stay untouched as crisp geometry
    if (
      contour.closed &&
      contour.nodes.length === 4 &&
      contour.nodes.every((n) => n.inHandle === null && n.outHandle === null)
    ) {
      out.push(contour);
      continue;
    }

    const dense = sampleContourDense(contour, 12);
    if (dense.length < 4) {
      out.push(simplifyContour(contour, 3.0));
      continue;
    }

    const smoothed = smoothPolylinePreserveCorners(dense, contour.closed, 5, 0.5, 44);
    const cleaned = contour.closed
      ? rdpSimplify([...smoothed, smoothed[0]], 3.2).slice(0, -1)
      : rdpSimplify(smoothed, 3.2);

    if (cleaned.length < (contour.closed ? 3 : 2)) {
      out.push(simplifyContour(contour, 3.5));
      continue;
    }

    // Refit smooth cubic spline respecting macro corners
    const corners = detectCornerIndices(cleaned, contour.closed, 46);
    let fitted: Contour;
    if (!contour.closed && corners.length > 0) {
      const bounds = [0, ...corners, cleaned.length - 1];
      const merged: NodePoint[] = [];
      for (let i = 0; i < bounds.length - 1; i++) {
        const a = bounds[i];
        const b = bounds[i + 1];
        if (b <= a) continue;
        const piece = fitCubicSpline(cleaned.slice(a, b + 1), false, 3.8);
        if (piece.nodes.length === 0) continue;
        if (merged.length === 0) {
          merged.push(...piece.nodes);
        } else {
          merged[merged.length - 1].outHandle = piece.nodes[0].outHandle;
          merged[merged.length - 1].type = 'corner';
          merged.push(...piece.nodes.slice(1));
        }
      }
      fitted = { id: contour.id, closed: false, nodes: merged };
    } else {
      fitted = {
        ...fitCubicSpline(cleaned, contour.closed, 3.8),
        id: contour.id,
      };
    }

    const polished = addExtremesToContour(simplifyContour(fitted, 3.2));
    out.push(isValidContour(polished) ? polished : contour);
  }

  const valid = out.filter(isValidContour);
  const afterNodes = valid.reduce((acc, c) => acc + c.nodes.length, 0);
  return { contours: valid, beforeNodes, afterNodes };
}

/**
 * Smart Auto-Arrange & Snap tool («رتّب واضبط»):
 * 1) Snaps anchor Y coordinates near key Arabic metric lines (السطر، الأسنان، الصاعد، الألف، الكاس).
 * 2) Straightens nearly horizontal, vertical, or 45° straight segments.
 * 3) Aligns nearly horizontal/vertical Bézier handles for crisp extremes and smooth curves.
 */
export function autoArrangeContours(
  contours: Contour[],
  metrics: FontMetrics,
  metricSnapThreshold = 26,
  angleSnapDeg = 9,
): AutoArrangeResult {
  const metricLines = [
    metrics.baseline,
    metrics.xHeight,
    metrics.capHeight,
    metrics.ascender,
    metrics.descender,
  ];

  let snappedMetrics = 0;
  let straightenedSegments = 0;
  let alignedHandles = 0;

  const cosAngleSnap = Math.cos(((90 - angleSnapDeg) * Math.PI) / 180);

  const arranged = contours.map((rawContour) => {
    const contour: Contour = {
      ...rawContour,
      nodes: rawContour.nodes.map((n) => ({
        ...n,
        inHandle: n.inHandle ? { ...n.inHandle } : null,
        outHandle: n.outHandle ? { ...n.outHandle } : null,
      })),
    };

    // 1) Snap anchors cleanly onto nearest Arabic metric line when close
    for (const node of contour.nodes) {
      let bestLine: number | null = null;
      let bestDist = metricSnapThreshold + 0.001;
      for (const yLine of metricLines) {
        const d = Math.abs(node.y - yLine);
        if (d > 0.25 && d < bestDist) {
          bestDist = d;
          bestLine = yLine;
        }
      }
      if (bestLine !== null) {
        const dy = bestLine - node.y;
        node.y = bestLine;
        if (node.inHandle) node.inHandle.y += dy;
        if (node.outHandle) node.outHandle.y += dy;
        snappedMetrics++;
      }
    }

    // 2) Straighten nearly horizontal or vertical straight segments
    const n = contour.nodes.length;
    const segCount = contour.closed ? n : Math.max(0, n - 1);
    for (let i = 0; i < segCount; i++) {
      const a = contour.nodes[i];
      const b = contour.nodes[(i + 1) % n];
      if (a.outHandle !== null || b.inHandle !== null) continue;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len = Math.hypot(dx, dy);
      if (len < 12) continue;

      const absSin = Math.abs(dy) / len;
      const absCos = Math.abs(dx) / len;
      if (absSin < cosAngleSnap && Math.abs(dy) > 0.25) {
        const midY = Math.round(0.5 * (a.y + b.y));
        a.y = midY;
        b.y = midY;
        straightenedSegments++;
      } else if (absCos < cosAngleSnap && Math.abs(dx) > 0.25) {
        const midX = Math.round(0.5 * (a.x + b.x));
        a.x = midX;
        b.x = midX;
        straightenedSegments++;
      }
    }

    // 3) Align off-curve handles near H/V tangents for silky curve transitions
    for (const node of contour.nodes) {
      const snapHandle = (h: Vec2 | null): Vec2 | null => {
        if (!h) return null;
        const dx = h.x - node.x;
        const dy = h.y - node.y;
        const len = Math.hypot(dx, dy);
        if (len < 4) return h;
        if (Math.abs(dy) / len < cosAngleSnap && Math.abs(dy) > 0.25) {
          alignedHandles++;
          return { x: h.x, y: node.y };
        }
        if (Math.abs(dx) / len < cosAngleSnap && Math.abs(dx) > 0.25) {
          alignedHandles++;
          return { x: node.x, y: h.y };
        }
        return h;
      };
      node.inHandle = snapHandle(node.inHandle);
      node.outHandle = snapHandle(node.outHandle);
    }

    return addExtremesToContour(contour);
  });

  return {
    contours: arranged.filter(isValidContour),
    snappedMetrics,
    straightenedSegments,
    alignedHandles,
  };
}
