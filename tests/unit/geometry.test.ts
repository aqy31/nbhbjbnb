import { describe, expect, it } from 'vitest';
import {
  addExtremesToContour,
  addExtremesToContours,
  contourBounds,
  createNuqtaStampContours,
  enforceHandleConstraint,
  evalCubic,
  findCubicExtremumTs,
  fitCubicSpline,
  generateQalamContour,
  isPointInContour,
  measureNuqtaDistance,
  rdpSimplify,
  signedArea,
  simplifyContour,
  simplifyContours,
  snapPoint,
  splitCubicAt,
} from '../../src/geometry';
import type { Contour, FontMetrics, Guide, NodePoint, Vec2 } from '../../src/types/project';

const TEST_METRICS: FontMetrics = {
  familyName: 'خط ثلث مملوكي',
  styleName: 'عادي',
  unitsPerEm: 1000,
  ascender: 800,
  capHeight: 720,
  xHeight: 320,
  baseline: 0,
  descender: -200,
  nuqtaSize: 42,
  qalamAngleDeg: 60,
  qalamWidth: 42,
};

function makeNode(
  id: string,
  x: number,
  y: number,
  type: NodePoint['type'] = 'corner',
  inHandle: Vec2 | null = null,
  outHandle: Vec2 | null = null,
): NodePoint {
  return { id, x, y, type, inHandle, outHandle };
}

describe('Bezier primitives & handle constraints', () => {
  it('evaluates cubic Béziers accurately at endpoints and midpoint', () => {
    const p0 = { x: 0, y: 0 };
    const p1 = { x: 0, y: 200 };
    const p2 = { x: 300, y: 200 };
    const p3 = { x: 300, y: 0 };

    expect(evalCubic(p0, p1, p2, p3, 0)).toEqual(p0);
    expect(evalCubic(p0, p1, p2, p3, 1)).toEqual(p3);

    const mid = evalCubic(p0, p1, p2, p3, 0.5);
    expect(mid.x).toBeCloseTo(150, 6);
    expect(mid.y).toBeCloseTo(150, 6);
  });

  it('splits cubic Bézier via De Casteljau while preserving exact curve geometry', () => {
    const p0 = { x: 20, y: 10 };
    const p1 = { x: 40, y: 280 };
    const p2 = { x: 260, y: -60 };
    const p3 = { x: 320, y: 190 };

    const splitT = 0.37;
    const { left, right } = splitCubicAt(p0, p1, p2, p3, splitT);

    // Continuity at join point
    expect(left[3].x).toBeCloseTo(right[0].x, 8);
    expect(left[3].y).toBeCloseTo(right[0].y, 8);
    const expectedJoin = evalCubic(p0, p1, p2, p3, splitT);
    expect(left[3].x).toBeCloseTo(expectedJoin.x, 8);
    expect(left[3].y).toBeCloseTo(expectedJoin.y, 8);

    // Left sub-curve matches original for u in [0, 1] -> t = u * splitT
    for (const u of [0.1, 0.5, 0.9]) {
      const a = evalCubic(left[0], left[1], left[2], left[3], u);
      const b = evalCubic(p0, p1, p2, p3, u * splitT);
      expect(a.x).toBeCloseTo(b.x, 6);
      expect(a.y).toBeCloseTo(b.y, 6);
    }

    // Right sub-curve matches original for u in [0, 1] -> t = splitT + u * (1 - splitT)
    for (const u of [0.1, 0.5, 0.9]) {
      const a = evalCubic(right[0], right[1], right[2], right[3], u);
      const b = evalCubic(p0, p1, p2, p3, splitT + u * (1 - splitT));
      expect(a.x).toBeCloseTo(b.x, 6);
      expect(a.y).toBeCloseTo(b.y, 6);
    }
  });

  it('enforces smooth collinearity (preserving opposite handle length) vs symmetric mirroring', () => {
    const smoothNode = makeNode(
      's1',
      100,
      100,
      'smooth',
      { x: 60, y: 100 }, // dist 40
      { x: 160, y: 160 }, // moved outHandle: vector (60, 60), angle 45 deg
    );

    const enforcedSmooth = enforceHandleConstraint(smoothNode, 'out');
    expect(enforcedSmooth.inHandle).not.toBeNull();
    const inDist = Math.hypot(
      enforcedSmooth.inHandle!.x - 100,
      enforcedSmooth.inHandle!.y - 100,
    );
    expect(inDist).toBeCloseTo(40, 5);
    expect(enforcedSmooth.inHandle!.x).toBeCloseTo(100 - 40 / Math.SQRT2, 4);
    expect(enforcedSmooth.inHandle!.y).toBeCloseTo(100 - 40 / Math.SQRT2, 4);

    const symmetricNode = makeNode(
      'sym1',
      100,
      100,
      'symmetric',
      { x: 80, y: 100 },
      { x: 150, y: 130 },
    );
    const enforcedSym = enforceHandleConstraint(symmetricNode, 'out');
    expect(enforcedSym.inHandle).toEqual({ x: 50, y: 70 });

    const cornerNode = makeNode(
      'c1',
      100,
      100,
      'corner',
      { x: 80, y: 120 },
      { x: 150, y: 130 },
    );
    const enforcedCorner = enforceHandleConstraint(cornerNode, 'out');
    expect(enforcedCorner.inHandle).toEqual({ x: 80, y: 120 });
  });
});

describe('Auto-Add Extremes', () => {
  it('inserts smooth extremum nodes at dx/dt=0 and dy/dt=0 while preserving curve bounds and area', () => {
    // 4-node tilted oval where horizontal/vertical extrema fall inside segments
    const tiltedOval: Contour = {
      id: 'oval',
      closed: true,
      nodes: [
        makeNode('n0', 100, 100, 'corner', { x: 40, y: 160 }, { x: 160, y: 40 }),
        makeNode('n1', 320, 140, 'corner', { x: 260, y: 40 }, { x: 380, y: 240 }),
        makeNode('n2', 300, 320, 'corner', { x: 360, y: 260 }, { x: 240, y: 380 }),
        makeNode('n3', 80, 280, 'corner', { x: 140, y: 380 }, { x: 20, y: 180 }),
      ],
    };

    const ts = findCubicExtremumTs(
      { x: 100, y: 100 },
      { x: 160, y: 40 },
      { x: 260, y: 40 },
      { x: 320, y: 140 },
    );
    expect(ts.length).toBeGreaterThanOrEqual(1);

    const beforeBounds = contourBounds(tiltedOval);
    const beforeArea = signedArea(tiltedOval);
    expect(Math.abs(beforeArea)).toBeGreaterThan(1000);

    const withExtremes = addExtremesToContour(tiltedOval);
    expect(withExtremes.nodes.length).toBeGreaterThan(tiltedOval.nodes.length);

    const insertedExtremes = withExtremes.nodes.filter((n) => n.id.startsWith('ext_'));
    expect(insertedExtremes.length).toBeGreaterThanOrEqual(2);
    for (const ext of insertedExtremes) {
      expect(ext.type).toBe('smooth');
      expect(ext.inHandle).not.toBeNull();
      expect(ext.outHandle).not.toBeNull();
    }

    const afterBounds = contourBounds(withExtremes);
    const afterArea = signedArea(withExtremes);
    expect(afterBounds).not.toBeNull();
    expect(afterBounds!.minX).toBeCloseTo(beforeBounds!.minX, 3);
    expect(afterBounds!.minY).toBeCloseTo(beforeBounds!.minY, 3);
    expect(afterBounds!.maxX).toBeCloseTo(beforeBounds!.maxX, 3);
    expect(afterBounds!.maxY).toBeCloseTo(beforeBounds!.maxY, 3);
    expect(afterArea).toBeCloseTo(beforeArea, 2);

    const batchResult = addExtremesToContours([tiltedOval]);
    expect(batchResult).toHaveLength(1);
    expect(batchResult[0].nodes.length).toBe(withExtremes.nodes.length);
  });
});

describe('Freehand Auto-Smooth (rdpSimplify & fitCubicSpline)', () => {
  it('reduces dense polyline points to smooth cubic Bézier contours while preserving sharp corners', () => {
    // 1. Smooth dense arc with slight jitter (60 points)
    const arcPts: Vec2[] = [];
    for (let i = 0; i <= 60; i++) {
      const t = (i / 60) * Math.PI;
      arcPts.push({
        x: 200 + Math.cos(t) * 180,
        y: 100 + Math.sin(t) * 180,
      });
    }

    const rdp = rdpSimplify(arcPts, 5);
    expect(rdp.length).toBeLessThan(arcPts.length / 2);
    expect(rdp[0]).toEqual(arcPts[0]);
    expect(rdp[rdp.length - 1]).toEqual(arcPts[arcPts.length - 1]);

    const fitted = fitCubicSpline(rdp, false, 4);
    expect(fitted.closed).toBe(false);
    expect(fitted.nodes.length).toBeLessThan(12);
    expect(fitted.nodes.length).toBeGreaterThanOrEqual(2);
    expect(fitted.nodes.some((n) => n.outHandle !== null || n.inHandle !== null)).toBe(true);

    // 2. Sharp L-corner (> 48 deg) preserves corner node type
    const cornerPts: Vec2[] = [];
    for (let i = 0; i <= 15; i++) cornerPts.push({ x: i * 10, y: 0 });
    for (let i = 1; i <= 15; i++) cornerPts.push({ x: 150, y: i * 10 });

    const fittedCorner = fitCubicSpline(cornerPts, false, 4);
    const hasCornerNearTurn = fittedCorner.nodes.some(
      (n) => n.type === 'corner' && Math.hypot(n.x - 150, n.y) < 10,
    );
    expect(hasCornerNearTurn).toBe(true);
  });
});

describe('Calligraphic Reed Pen (Qalam)', () => {
  const assertValidQalamContour = (contour: Contour) => {
    expect(contour.closed).toBe(true);
    expect(contour.nodes.length).toBeGreaterThanOrEqual(3);
    for (const node of contour.nodes) {
      expect(Number.isFinite(node.x)).toBe(true);
      expect(Number.isFinite(node.y)).toBe(true);
      if (node.inHandle) {
        expect(Number.isFinite(node.inHandle.x)).toBe(true);
        expect(Number.isFinite(node.inHandle.y)).toBe(true);
      }
      if (node.outHandle) {
        expect(Number.isFinite(node.outHandle.x)).toBe(true);
        expect(Number.isFinite(node.outHandle.y)).toBe(true);
      }
    }
    const bounds = contourBounds(contour);
    expect(bounds).not.toBeNull();
    const bboxArea = (bounds!.maxX - bounds!.minX) * (bounds!.maxY - bounds!.minY);
    expect(bboxArea).toBeGreaterThan(100);
    expect(Math.abs(signedArea(contour))).toBeGreaterThan(50);
  };

  it('produces valid closed outlines for normal, parallel-to-nib-angle, and sharp 180-degree reversal strokes', () => {
    // 1. Normal curved stroke (vertical/curved Alif-like stroke)
    const normalPts: Vec2[] = [
      { x: 300, y: 760 },
      { x: 300, y: 760 }, // duplicate coincident point test
      { x: 295, y: 600 },
      { x: 305, y: 400 },
      { x: 315, y: 200 },
      { x: 330, y: 40 },
    ];
    assertValidQalamContour(generateQalamContour(normalPts, 60, 42));

    // 2. Stroke running exactly parallel to 60-degree nib angle
    const angleRad = (60 * Math.PI) / 180;
    const parallelPts: Vec2[] = [];
    for (let i = 0; i <= 10; i++) {
      parallelPts.push({
        x: 100 + Math.cos(angleRad) * i * 30,
        y: 100 + Math.sin(angleRad) * i * 30,
      });
    }
    assertValidQalamContour(generateQalamContour(parallelPts, 60, 42));

    // 3. Sharp 180-degree reversal hairpin stroke
    const reversalPts: Vec2[] = [
      { x: 100, y: 200 },
      { x: 250, y: 200 },
      { x: 400, y: 200 },
      { x: 240, y: 204 },
      { x: 100, y: 208 },
    ];
    assertValidQalamContour(generateQalamContour(reversalPts, 60, 42));

    // 4. Minimal 2-point Qalam stroke
    const twoPtQalam = generateQalamContour(
      [
        { x: 0, y: 0 },
        { x: 200, y: 100 },
      ],
      60,
      42,
    );
    expect(twoPtQalam.closed).toBe(true);
    expect(twoPtQalam.nodes.length).toBeGreaterThanOrEqual(4);
    expect(Math.abs(signedArea(twoPtQalam))).toBeGreaterThan(1000);
  });
});

describe('2-node Closed Cubic Circle/Oval Geometry', () => {
  it('computes non-zero signedArea, accurate isPointInContour, and preserves contour in simplifyContours', () => {
    const twoNodeCircle: Contour = {
      id: 'two_node_circle',
      closed: true,
      nodes: [
        makeNode('top', 200, 300, 'symmetric', { x: 67.53, y: 300 }, { x: 332.47, y: 300 }),
        makeNode('bot', 200, 100, 'symmetric', { x: 332.47, y: 100 }, { x: 67.53, y: 100 }),
      ],
    };

    const area = signedArea(twoNodeCircle);
    expect(area).toBeLessThan(-30000);
    expect(area).toBeCloseTo(-31792.8, 0);

    expect(isPointInContour({ x: 200, y: 200 }, twoNodeCircle)).toBe(true);
    expect(isPointInContour({ x: 200, y: 360 }, twoNodeCircle)).toBe(false);
    expect(isPointInContour({ x: 50, y: 200 }, twoNodeCircle)).toBe(false);

    const simplified = simplifyContours([twoNodeCircle], 2.5);
    expect(simplified).toHaveLength(1);
    expect(simplified[0].closed).toBe(true);
    expect(simplified[0].nodes).toHaveLength(2);
    expect(signedArea(simplified[0])).toBeCloseTo(area, 1);
  });
});

describe('Diamond Nuqta Stamper & Nuqta Ruler', () => {
  it('creates 1, 2, and 3 tilted diamond contours with non-zero areas and ~1.10 height ratio', () => {
    const one = createNuqtaStampContours({ x: 300, y: 150 }, 42, 1);
    const two = createNuqtaStampContours({ x: 300, y: 150 }, 42, 2);
    const three = createNuqtaStampContours({ x: 300, y: 150 }, 42, 3);

    expect(one).toHaveLength(1);
    expect(two).toHaveLength(2);
    expect(three).toHaveLength(3);

    for (const contour of [...one, ...two, ...three]) {
      expect(contour.closed).toBe(true);
      expect(contour.nodes).toHaveLength(4);
      const area = Math.abs(signedArea(contour));
      // Diamond area = 0.5 * W * H = 0.5 * 42 * (42 * 1.1) = 970.2
      expect(area).toBeCloseTo(0.5 * 42 * (42 * 1.1), 0);

      // Verify ~2.5 deg tilt (top vertex is slightly shifted left of center x)
      const bounds = contourBounds(contour)!;
      expect(bounds.maxX - bounds.minX).toBeGreaterThan(40);
      expect(bounds.maxY - bounds.minY).toBeGreaterThan(44);
    }

    // Verify 2.5 deg tilt explicitly on single centered nuqta
    const topNode = one[0].nodes[0];
    const tiltRad = Math.atan2(300 - topNode.x, topNode.y - 150);
    expect((tiltRad * 180) / Math.PI).toBeCloseTo(2.5, 2);
  });

  it('computes exact Nuqta ruler distance and angle', () => {
    const m = measureNuqtaDistance({ x: 100, y: 0 }, { x: 100, y: 294 }, 42);
    expect(m.distUnits).toBeCloseTo(294, 6);
    expect(m.distNuqta).toBeCloseTo(7, 6); // 294 / 42 = 7.0 nuqta
    expect(m.angleDeg).toBeCloseTo(90, 6);
  });
});

describe('Auto-Simplify / Clean Up Paths', () => {
  it('reduces redundant collinear & staircase nodes while preserving bounding box and sharp corners', () => {
    // Rectangle with redundant collinear points + dense staircase along top edge
    const nodes: NodePoint[] = [
      makeNode('c0', 0, 0, 'corner'),
      makeNode('c0_dup', 0.4, 0.2, 'corner'), // duplicate node < 1.5
      makeNode('c1', 100, 0, 'corner'), // collinear
      makeNode('c2', 200, 0, 'corner'), // collinear
      makeNode('c3', 300, 0, 'corner'), // corner
      makeNode('c4', 300, 100, 'corner'), // collinear
      makeNode('c5', 300, 200, 'corner'), // corner
      // Staircase micro-segments along top edge from x=300 to x=0
      makeNode('s1', 270, 201, 'corner'),
      makeNode('s2', 266, 199, 'corner'),
      makeNode('s3', 240, 200, 'corner'),
      makeNode('s4', 236, 201, 'corner'),
      makeNode('s5', 210, 199, 'corner'),
      makeNode('s6', 180, 200, 'corner'),
      makeNode('s7', 150, 201, 'corner'),
      makeNode('s8', 120, 199, 'corner'),
      makeNode('s9', 90, 200, 'corner'),
      makeNode('s10', 60, 201, 'corner'),
      makeNode('s11', 30, 199, 'corner'),
      makeNode('c6', 0, 200, 'corner'), // corner
    ];

    const contour: Contour = { id: 'rect_noisy', closed: true, nodes };
    const beforeBox = contourBounds(contour)!;

    const simplified = simplifyContour(contour, 2.5);
    expect(simplified.nodes.length).toBeLessThan(contour.nodes.length / 2);

    const afterBox = contourBounds(simplified)!;
    expect(Math.abs(afterBox.minX - beforeBox.minX)).toBeLessThanOrEqual(2);
    expect(Math.abs(afterBox.minY - beforeBox.minY)).toBeLessThanOrEqual(2);
    expect(Math.abs(afterBox.maxX - beforeBox.maxX)).toBeLessThanOrEqual(2);
    expect(Math.abs(afterBox.maxY - beforeBox.maxY)).toBeLessThanOrEqual(2);

    // Sharp 90-degree corners preserved near (0,0), (300,0), (300,200), (0,200)
    const corners = [
      { x: 0, y: 0 },
      { x: 300, y: 0 },
      { x: 300, y: 200 },
      { x: 0, y: 200 },
    ];
    for (const c of corners) {
      expect(simplified.nodes.some((n) => Math.hypot(n.x - c.x, n.y - c.y) < 3)).toBe(true);
    }
  });
});

describe('Smart Snapping', () => {
  it('enforces priority order: anchors/extrema > metrics/guides > angles > grid', () => {
    const customGuide: Guide = {
      id: 'g1',
      labelAr: 'دليل مخصص',
      orientation: 'horizontal',
      position: 155,
    };

    // 1. Anchor takes priority over nearby baseline (y=0)
    const anchorSnap = snapPoint(
      { x: 102, y: 3 },
      {
        zoom: 1,
        enabled: true,
        anchors: [{ x: 104, y: 4 }],
        metrics: TEST_METRICS,
        guides: [customGuide],
        advanceWidth: 700,
      },
    );
    expect(anchorSnap.snapped).toBe(true);
    expect(anchorSnap.targetType).toBe('node');
    expect(anchorSnap.x).toBe(104);
    expect(anchorSnap.y).toBe(4);

    // 2. Metric baseline (y=0) snaps when no anchor is within threshold
    const metricSnap = snapPoint(
      { x: 250, y: 5 },
      {
        zoom: 1,
        enabled: true,
        anchors: [],
        metrics: TEST_METRICS,
        guides: [customGuide],
        advanceWidth: 700,
      },
    );
    expect(metricSnap.snapped).toBe(true);
    expect(metricSnap.targetType).toBe('metric');
    expect(metricSnap.y).toBe(0);

    // 3. Custom guide snaps
    const guideSnap = snapPoint(
      { x: 250, y: 152 },
      {
        zoom: 1,
        enabled: true,
        anchors: [],
        metrics: TEST_METRICS,
        guides: [customGuide],
      },
    );
    expect(guideSnap.snapped).toBe(true);
    expect(guideSnap.targetType).toBe('guide');
    expect(guideSnap.y).toBe(155);

    // 4. Angle snap (0° horizontal from anchorOrigin)
    const angleSnap = snapPoint(
      { x: 250, y: 204 },
      {
        zoom: 1,
        enabled: true,
        anchors: [],
        metrics: TEST_METRICS,
        guides: [],
        anchorOrigin: { x: 100, y: 200 },
        snapToAngles: true,
      },
    );
    expect(angleSnap.snapped).toBe(true);
    expect(angleSnap.targetType).toBe('angle');
    expect(angleSnap.y).toBeCloseTo(200, 4);

    // 5. Grid snap
    const gridSnap = snapPoint(
      { x: 248, y: 112 },
      {
        zoom: 1,
        enabled: true,
        anchors: [],
        metrics: TEST_METRICS,
        guides: [],
        snapToGrid: true,
        gridStep: 25,
      },
    );
    expect(gridSnap.snapped).toBe(true);
    expect(gridSnap.targetType).toBe('grid');
    expect(gridSnap.x).toBe(250);
  });
});
