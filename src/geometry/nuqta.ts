import type { Contour, NodePoint, Vec2 } from '../types/project';
import { createGeoId } from './bezier';

export interface NuqtaMeasurement {
  distUnits: number;
  distNuqta: number;
  angleDeg: number;
  dx: number;
  dy: number;
}

function createSingleDiamondContour(
  center: Vec2,
  width: number,
  height: number,
  tiltDeg: number,
): Contour {
  const rad = (tiltDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);

  const halfW = width * 0.5;
  const halfH = height * 0.5;

  // Local diamond vertices (top -> right -> bottom -> left)
  const localVerts: Vec2[] = [
    { x: 0, y: halfH },
    { x: halfW, y: 0 },
    { x: 0, y: -halfH },
    { x: -halfW, y: 0 },
  ];

  const nodes: NodePoint[] = localVerts.map((v) => ({
    id: createGeoId('nq'),
    x: center.x + v.x * cos - v.y * sin,
    y: center.y + v.x * sin + v.y * cos,
    type: 'corner',
    inHandle: null,
    outHandle: null,
  }));

  return {
    id: createGeoId('nuqta'),
    closed: true,
    nodes,
  };
}

/**
 * Create 1, 2, or 3 Mamluk Thuluth diamond nuqta contours centered around `center`.
 * Matches `islamic-epigraphy-svg` proportions: `W = nuqtaSize`, `H = nuqtaSize * 1.10`,
 * tilted by `tiltDeg` (default `2.5°`).
 */
export function createNuqtaStampContours(
  center: Vec2,
  nuqtaSize: number,
  count: 1 | 2 | 3,
  tiltDeg = 2.5,
): Contour[] {
  const w = Math.max(4, nuqtaSize);
  const h = w * 1.1;

  let centers: Vec2[];
  if (count === 1) {
    centers = [{ x: center.x, y: center.y }];
  } else if (count === 2) {
    const halfGapX = w * 0.58;
    const staggerY = h * 0.05;
    centers = [
      { x: center.x - halfGapX, y: center.y - staggerY },
      { x: center.x + halfGapX, y: center.y + staggerY },
    ];
  } else {
    // 3-dot Mamluk triangle pyramid (2 base dots + 1 centered apex)
    const halfBaseX = w * 0.58;
    const baseY = center.y - h * 0.36;
    const apexY = center.y + h * 0.44;
    centers = [
      { x: center.x, y: apexY },
      { x: center.x - halfBaseX, y: baseY },
      { x: center.x + halfBaseX, y: baseY },
    ];
  }

  return centers.map((c) => createSingleDiamondContour(c, w, h, tiltDeg));
}

/**
 * Compute distance in Font Design Space units, Nuqta units, and angle between two points.
 */
export function measureNuqtaDistance(
  a: Vec2,
  b: Vec2,
  nuqtaSize: number,
): NuqtaMeasurement {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const distUnits = Math.hypot(dx, dy);
  const safeNuqta = nuqtaSize > 0 ? nuqtaSize : 42;
  const distNuqta = distUnits / safeNuqta;
  const angleDeg = (Math.atan2(dy, dx) * 180) / Math.PI;
  return {
    distUnits,
    distNuqta,
    angleDeg,
    dx,
    dy,
  };
}
