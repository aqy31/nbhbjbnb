import type { FontMetrics, Guide, SnapResult, Vec2 } from '../types/project';
import { vecDist } from './bezier';

export interface SnapOptions {
  zoom: number;
  enabled: boolean;
  anchors: Vec2[];
  extrema?: Vec2[];
  metrics: FontMetrics;
  guides: Guide[];
  anchorOrigin?: Vec2 | null;
  advanceWidth?: number;
  gridStep?: number;
  snapToGrid?: boolean;
  snapToAngles?: boolean;
}

/**
 * Smart snapping in Font Design Space within `8 / zoom` font units.
 * Priority:
 * 1. Existing anchors / extrema
 * 2. Metric lines & custom guides
 * 3. Angle constraints (0° / 90° / 45° / 135° / qalamAngleDeg) relative to anchorOrigin
 * 4. Optional grid (10 / 25)
 */
export function snapPoint(pt: Vec2, options: SnapOptions): SnapResult {
  if (!options.enabled) {
    return { x: pt.x, y: pt.y, snapped: false };
  }

  const zoom = Math.max(0.05, options.zoom);
  const threshold = 8 / zoom;

  // 1. Existing anchors & extrema
  let bestPoint: Vec2 | null = null;
  let bestPointDist = threshold;
  let bestPointType: 'node' | 'extremum' = 'node';

  for (const a of options.anchors) {
    const d = vecDist(pt, a);
    if (d <= bestPointDist) {
      bestPointDist = d;
      bestPoint = a;
      bestPointType = 'node';
    }
  }

  if (options.extrema) {
    for (const e of options.extrema) {
      const d = vecDist(pt, e);
      if (d <= bestPointDist) {
        bestPointDist = d;
        bestPoint = e;
        bestPointType = 'extremum';
      }
    }
  }

  if (bestPoint) {
    return {
      x: bestPoint.x,
      y: bestPoint.y,
      snapped: true,
      targetType: bestPointType,
      labelAr: bestPointType === 'extremum' ? 'نقطة تطرف' : 'عقدة',
    };
  }

  // 2. Metric lines & custom guides
  interface AxisSnap {
    value: number;
    dist: number;
    targetType: 'metric' | 'guide';
    labelAr: string;
  }

  let bestH: AxisSnap | null = null;
  let bestV: AxisSnap | null = null;

  const checkH = (yVal: number, targetType: 'metric' | 'guide', labelAr: string) => {
    const dist = Math.abs(pt.y - yVal);
    if (dist <= threshold && (!bestH || dist < bestH.dist)) {
      bestH = { value: yVal, dist, targetType, labelAr };
    }
  };

  const checkV = (xVal: number, targetType: 'metric' | 'guide', labelAr: string) => {
    const dist = Math.abs(pt.x - xVal);
    if (dist <= threshold && (!bestV || dist < bestV.dist)) {
      bestV = { value: xVal, dist, targetType, labelAr };
    }
  };

  const { metrics } = options;
  checkH(metrics.ascender, 'metric', 'خط الألف');
  checkH(metrics.capHeight, 'metric', 'ارتفاع الصاعد');
  checkH(metrics.xHeight, 'metric', 'خط الأسنان');
  checkH(metrics.baseline, 'metric', 'السطر');
  checkH(metrics.descender, 'metric', 'خط الكاس');

  checkV(0, 'metric', 'بداية العرض');
  if (typeof options.advanceWidth === 'number') {
    checkV(options.advanceWidth, 'metric', 'عرض المحرف');
  }

  let bestAngled: {
    proj: Vec2;
    dist: number;
    labelAr: string;
    guideLine: { x1: number; y1: number; x2: number; y2: number };
  } | null = null;

  for (const guide of options.guides) {
    if (guide.orientation === 'horizontal') {
      checkH(guide.position, 'guide', guide.labelAr);
    } else if (guide.orientation === 'vertical') {
      checkV(guide.position, 'guide', guide.labelAr);
    } else {
      const deg = guide.angleDeg ?? metrics.qalamAngleDeg;
      const rad = (deg * Math.PI) / 180;
      const dx = Math.cos(rad);
      const dy = Math.sin(rad);
      const originY = guide.position;
      const vx = pt.x;
      const vy = pt.y - originY;
      const t = vx * dx + vy * dy;
      const proj = { x: t * dx, y: originY + t * dy };
      const dist = vecDist(pt, proj);
      if (dist <= threshold && (!bestAngled || dist < bestAngled.dist)) {
        bestAngled = {
          proj,
          dist,
          labelAr: guide.labelAr,
          guideLine: {
            x1: -2000 * dx,
            y1: originY - 2000 * dy,
            x2: 2000 * dx,
            y2: originY + 2000 * dy,
          },
        };
      }
    }
  }

  const hSnap = bestH as AxisSnap | null;
  const vSnap = bestV as AxisSnap | null;
  const minOrthDist = Math.min(hSnap ? hSnap.dist : Infinity, vSnap ? vSnap.dist : Infinity);

  if (bestAngled && bestAngled.dist < minOrthDist) {
    return {
      x: bestAngled.proj.x,
      y: bestAngled.proj.y,
      snapped: true,
      targetType: 'guide',
      labelAr: bestAngled.labelAr,
      guideLine: bestAngled.guideLine,
    };
  }

  if (hSnap || vSnap) {
    const snappedX = vSnap ? vSnap.value : pt.x;
    const snappedY = hSnap ? hSnap.value : pt.y;
    const primary = hSnap && (!vSnap || hSnap.dist <= vSnap.dist) ? hSnap : vSnap!;
    const guideLine =
      primary === hSnap
        ? { x1: -2500, y1: snappedY, x2: 2500, y2: snappedY }
        : { x1: snappedX, y1: -2500, x2: snappedX, y2: 2500 };

    return {
      x: snappedX,
      y: snappedY,
      snapped: true,
      targetType: primary.targetType,
      labelAr: hSnap && vSnap ? `${hSnap.labelAr} × ${vSnap.labelAr}` : primary.labelAr,
      guideLine,
    };
  }

  // 3. Angle constraints relative to anchorOrigin
  if (options.anchorOrigin && options.snapToAngles !== false) {
    const origin = options.anchorOrigin;
    if (vecDist(pt, origin) > threshold) {
      const candidateAngles = [
        0,
        90,
        45,
        135,
        metrics.qalamAngleDeg,
        metrics.qalamAngleDeg + 90,
      ];

      let bestAngleProj: Vec2 | null = null;
      let bestAngleDir: Vec2 | null = null;
      let bestAngleDist = threshold;
      let bestAngleDeg = 0;

      for (const deg of candidateAngles) {
        const rad = (deg * Math.PI) / 180;
        const dir = { x: Math.cos(rad), y: Math.sin(rad) };
        const t = (pt.x - origin.x) * dir.x + (pt.y - origin.y) * dir.y;
        const proj = { x: origin.x + t * dir.x, y: origin.y + t * dir.y };
        const dist = vecDist(pt, proj);
        if (dist <= bestAngleDist) {
          bestAngleDist = dist;
          bestAngleProj = proj;
          bestAngleDir = dir;
          bestAngleDeg = deg;
        }
      }

      if (bestAngleProj && bestAngleDir) {
        const normDeg = ((bestAngleDeg % 180) + 180) % 180;
        return {
          x: bestAngleProj.x,
          y: bestAngleProj.y,
          snapped: true,
          targetType: 'angle',
          labelAr: `زاوية ${Math.round(normDeg)}°`,
          guideLine: {
            x1: origin.x - bestAngleDir.x * 1500,
            y1: origin.y - bestAngleDir.y * 1500,
            x2: origin.x + bestAngleDir.x * 1500,
            y2: origin.y + bestAngleDir.y * 1500,
          },
        };
      }
    }
  }

  // 4. Optional grid snap
  if (options.snapToGrid) {
    const step = Math.max(1, options.gridStep ?? 10);
    const gx = Math.round(pt.x / step) * step;
    const gy = Math.round(pt.y / step) * step;
    const dx = Math.abs(pt.x - gx);
    const dy = Math.abs(pt.y - gy);
    if (dx <= threshold || dy <= threshold) {
      return {
        x: dx <= threshold ? gx : pt.x,
        y: dy <= threshold ? gy : pt.y,
        snapped: true,
        targetType: 'grid',
        labelAr: 'الشبكة',
      };
    }
  }

  return { x: pt.x, y: pt.y, snapped: false };
}
