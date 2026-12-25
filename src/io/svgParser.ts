import type { Contour, FontMetrics, NodePoint, PointType, Vec2 } from '../types/project';

type AffineMatrix = [number, number, number, number, number, number]; // [a, b, c, d, e, f]

interface XmlNode {
  tag: string;
  attrs: Record<string, string>;
  children: XmlNode[];
}

interface RawContour {
  closed: boolean;
  nodes: NodePoint[];
  layerHint: 'letterforms' | 'nuqat' | 'bare';
}

export interface ParsedSvgResult {
  letterforms: Contour[];
  nuqat: Contour[];
  viewBox: {
    x: number;
    y: number;
    width: number;
    height: number;
  };
}

const IDENTITY_MATRIX: AffineMatrix = [1, 0, 0, 1, 0, 0];
const KAPPA = 0.5522847498307936;
const SKIPPED_CONTAINER_TAGS = new Set([
  'defs',
  'clippath',
  'mask',
  'pattern',
  'symbol',
  'marker',
  'title',
  'desc',
  'metadata',
  'style',
  'script',
  'lineargradient',
  'radialgradient',
  'filter',
]);

let svgIdCounter = 1;
function nextSvgId(prefix: string): string {
  svgIdCounter += 1;
  return `${prefix}_${svgIdCounter.toString(36)}`;
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(Number.parseInt(dec, 10)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) => String.fromCodePoint(Number.parseInt(hex, 16)));
}

function parseAttributes(rawAttrs: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const attrRegex = /([a-zA-Z_:][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let match: RegExpExecArray | null;
  while ((match = attrRegex.exec(rawAttrs)) !== null) {
    const key = match[1];
    const value = match[2] ?? match[3] ?? '';
    attrs[key] = decodeXmlEntities(value);
  }
  return attrs;
}

function parseXmlTree(svgText: string): XmlNode | null {
  const cleaned = svgText
    .replace(/^\uFEFF/, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<\?[\s\S]*?\?>/g, '')
    .replace(/<!DOCTYPE[\s\S]*?>/gi, '')
    .replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, '');

  const tagRegex = /<\/?([a-zA-Z_:][\w:.-]*)((?:\s+[a-zA-Z_:][\w:.-]*\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/g;
  const stack: XmlNode[] = [];
  let root: XmlNode | null = null;
  let match: RegExpExecArray | null;

  while ((match = tagRegex.exec(cleaned)) !== null) {
    const full = match[0];
    const tag = match[1].toLowerCase();
    const rawAttrs = match[2] ?? '';
    const selfClosing = match[3] === '/';
    const isClosing = full.startsWith('</');

    if (isClosing) {
      for (let i = stack.length - 1; i >= 0; i--) {
        if (stack[i].tag === tag) {
          stack.length = i;
          break;
        }
      }
      continue;
    }

    const node: XmlNode = {
      tag,
      attrs: parseAttributes(rawAttrs),
      children: [],
    };

    if (stack.length > 0) {
      stack[stack.length - 1].children.push(node);
    } else if (tag === 'svg' || root === null) {
      root = node;
    }

    if (!selfClosing) {
      stack.push(node);
    }
  }

  return root;
}

function findSvgRoot(node: XmlNode | null): XmlNode | null {
  if (!node) return null;
  if (node.tag === 'svg') return node;
  for (const child of node.children) {
    const found = findSvgRoot(child);
    if (found) return found;
  }
  return null;
}

function multiplyMatrices(m1: AffineMatrix, m2: AffineMatrix): AffineMatrix {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
  ];
}

function applyMatrix(m: AffineMatrix, x: number, y: number): Vec2 {
  return {
    x: m[0] * x + m[2] * y + m[4],
    y: m[1] * x + m[3] * y + m[5],
  };
}

function parseTransformAttr(transformStr: string | undefined): AffineMatrix {
  if (!transformStr) return IDENTITY_MATRIX;
  let current: AffineMatrix = IDENTITY_MATRIX;
  const fnRegex = /(matrix|translate|scale|rotate|skewX|skewY)\s*\(([^)]*)\)/gi;
  let match: RegExpExecArray | null;

  while ((match = fnRegex.exec(transformStr)) !== null) {
    const fnName = match[1].toLowerCase();
    const args = (match[2].match(/[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/g) ?? []).map(Number);
    let local: AffineMatrix = IDENTITY_MATRIX;

    if (fnName === 'matrix' && args.length >= 6) {
      local = [args[0], args[1], args[2], args[3], args[4], args[5]];
    } else if (fnName === 'translate' && args.length >= 1) {
      const tx = args[0];
      const ty = args.length >= 2 ? args[1] : 0;
      local = [1, 0, 0, 1, tx, ty];
    } else if (fnName === 'scale' && args.length >= 1) {
      const sx = args[0];
      const sy = args.length >= 2 ? args[1] : sx;
      local = [sx, 0, 0, sy, 0, 0];
    } else if (fnName === 'rotate' && args.length >= 1) {
      const rad = (args[0] * Math.PI) / 180;
      const cos = Math.cos(rad);
      const sin = Math.sin(rad);
      if (args.length >= 3) {
        const cx = args[1];
        const cy = args[2];
        const t1: AffineMatrix = [1, 0, 0, 1, cx, cy];
        const r: AffineMatrix = [cos, sin, -sin, cos, 0, 0];
        const t2: AffineMatrix = [1, 0, 0, 1, -cx, -cy];
        local = multiplyMatrices(multiplyMatrices(t1, r), t2);
      } else {
        local = [cos, sin, -sin, cos, 0, 0];
      }
    } else if (fnName === 'skewx' && args.length >= 1) {
      const tan = Math.tan((args[0] * Math.PI) / 180);
      local = [1, 0, tan, 1, 0, 0];
    } else if (fnName === 'skewy' && args.length >= 1) {
      const tan = Math.tan((args[0] * Math.PI) / 180);
      local = [1, tan, 0, 1, 0, 0];
    }

    current = multiplyMatrices(current, local);
  }

  return current;
}

function pointsClose(a: Vec2, b: Vec2, eps = 1e-2): boolean {
  return Math.hypot(a.x - b.x, a.y - b.y) <= eps;
}

function inferPointType(anchor: Vec2, inHandle: Vec2 | null, outHandle: Vec2 | null): PointType {
  if (!inHandle || !outHandle) return 'corner';
  const ix = inHandle.x - anchor.x;
  const iy = inHandle.y - anchor.y;
  const ox = outHandle.x - anchor.x;
  const oy = outHandle.y - anchor.y;
  const li = Math.hypot(ix, iy);
  const lo = Math.hypot(ox, oy);
  if (li < 1e-4 || lo < 1e-4) return 'corner';
  const dot = (ix * ox + iy * oy) / (li * lo);
  if (dot > -0.996) return 'corner';
  if (Math.abs(li - lo) <= Math.max(0.5, 0.03 * Math.max(li, lo))) {
    return 'symmetric';
  }
  return 'smooth';
}

function vectorAngle(ux: number, uy: number, vx: number, vy: number): number {
  const dot = ux * vx + uy * vy;
  const len = Math.hypot(ux, uy) * Math.hypot(vx, vy);
  if (len === 0) return 0;
  const clamped = Math.max(-1, Math.min(1, dot / len));
  const angle = Math.acos(clamped);
  return ux * vy - uy * vx < 0 ? -angle : angle;
}

function arcToCubicBeziers(
  x1: number,
  y1: number,
  rxIn: number,
  ryIn: number,
  phiDeg: number,
  largeArc: boolean,
  sweep: boolean,
  x2: number,
  y2: number,
): Array<[Vec2, Vec2, Vec2]> {
  if (Math.hypot(x2 - x1, y2 - y1) < 1e-6) return [];
  let rx = Math.abs(rxIn);
  let ry = Math.abs(ryIn);
  if (rx < 1e-6 || ry < 1e-6) {
    return [
      [
        { x: x1 + (x2 - x1) / 3, y: y1 + (y2 - y1) / 3 },
        { x: x1 + (2 * (x2 - x1)) / 3, y: y1 + (2 * (y2 - y1)) / 3 },
        { x: x2, y: y2 },
      ],
    ];
  }

  const phi = (phiDeg * Math.PI) / 180;
  const cosPhi = Math.cos(phi);
  const sinPhi = Math.sin(phi);

  const dx2 = (x1 - x2) / 2;
  const dy2 = (y1 - y2) / 2;
  const x1p = cosPhi * dx2 + sinPhi * dy2;
  const y1p = -sinPhi * dx2 + cosPhi * dy2;

  const lambda = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
  if (lambda > 1) {
    const scale = Math.sqrt(lambda);
    rx *= scale;
    ry *= scale;
  }

  const rxSq = rx * rx;
  const rySq = ry * ry;
  const x1pSq = x1p * x1p;
  const y1pSq = y1p * y1p;

  const num = Math.max(0, rxSq * rySq - rxSq * y1pSq - rySq * x1pSq);
  const den = rxSq * y1pSq + rySq * x1pSq;
  const factor = den === 0 ? 0 : Math.sqrt(num / den) * (largeArc === sweep ? -1 : 1);

  const cxp = factor * ((rx * y1p) / ry);
  const cyp = factor * (-(ry * x1p) / rx);

  const cx = cosPhi * cxp - sinPhi * cyp + (x1 + x2) / 2;
  const cy = sinPhi * cxp + cosPhi * cyp + (y1 + y2) / 2;

  const ux = (x1p - cxp) / rx;
  const uy = (y1p - cyp) / ry;
  const vx = (-x1p - cxp) / rx;
  const vy = (-y1p - cyp) / ry;

  const theta1 = vectorAngle(1, 0, ux, uy);
  let deltaTheta = vectorAngle(ux, uy, vx, vy);
  if (!sweep && deltaTheta > 0) deltaTheta -= Math.PI * 2;
  if (sweep && deltaTheta < 0) deltaTheta += Math.PI * 2;

  const segments = Math.max(1, Math.ceil(Math.abs(deltaTheta) / (Math.PI / 2)));
  const delta = deltaTheta / segments;
  const alpha = (4 / 3) * Math.tan(delta / 4);

  const cubics: Array<[Vec2, Vec2, Vec2]> = [];
  for (let i = 0; i < segments; i++) {
    const t1 = theta1 + i * delta;
    const t2 = theta1 + (i + 1) * delta;

    const cosT1 = Math.cos(t1);
    const sinT1 = Math.sin(t1);
    const cosT2 = Math.cos(t2);
    const sinT2 = Math.sin(t2);

    const e1x = cosT1 - alpha * sinT1;
    const e1y = sinT1 + alpha * cosT1;
    const e2x = cosT2 + alpha * sinT2;
    const e2y = sinT2 - alpha * cosT2;

    const mapPoint = (px: number, py: number): Vec2 => {
      const sx = rx * px;
      const sy = ry * py;
      return {
        x: cosPhi * sx - sinPhi * sy + cx,
        y: sinPhi * sx + cosPhi * sy + cy,
      };
    };

    cubics.push([
      mapPoint(e1x, e1y),
      mapPoint(e2x, e2y),
      i === segments - 1 ? { x: x2, y: y2 } : mapPoint(cosT2, sinT2),
    ]);
  }

  return cubics;
}

class PathDataReader {
  private readonly src: string;
  private pos = 0;

  constructor(d: string) {
    this.src = d;
  }

  private skipSeparators(): void {
    while (this.pos < this.src.length) {
      const ch = this.src[this.pos];
      if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n' || ch === ',') {
        this.pos += 1;
      } else {
        break;
      }
    }
  }

  hasNext(): boolean {
    this.skipSeparators();
    return this.pos < this.src.length;
  }

  peekIsCommand(): boolean {
    this.skipSeparators();
    if (this.pos >= this.src.length) return false;
    return /[a-zA-Z]/.test(this.src[this.pos]);
  }

  readCommand(): string {
    this.skipSeparators();
    const ch = this.src[this.pos];
    this.pos += 1;
    return ch;
  }

  readNumber(): number | null {
    this.skipSeparators();
    if (this.pos >= this.src.length) return null;
    const slice = this.src.slice(this.pos);
    const match = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/.exec(slice);
    if (!match) return null;
    this.pos += match[0].length;
    return Number.parseFloat(match[0]);
  }

  readFlag(): number | null {
    this.skipSeparators();
    if (this.pos >= this.src.length) return null;
    const ch = this.src[this.pos];
    if (ch === '0' || ch === '1') {
      this.pos += 1;
      return ch === '1' ? 1 : 0;
    }
    return null;
  }
}

function finalizeContourNodes(nodes: NodePoint[], closed: boolean): NodePoint[] {
  if (nodes.length === 0) return nodes;
  const cleaned = [...nodes];

  if (closed && cleaned.length > 1) {
    const first = cleaned[0];
    const last = cleaned[cleaned.length - 1];
    if (pointsClose(first, last)) {
      if (last.inHandle && !first.inHandle) {
        first.inHandle = last.inHandle;
      }
      cleaned.pop();
    }
  }

  for (const node of cleaned) {
    node.type = inferPointType(node, node.inHandle, node.outHandle);
  }

  return cleaned;
}

function parsePathData(
  d: string,
  matrix: AffineMatrix,
  layerHint: RawContour['layerHint'],
): RawContour[] {
  const reader = new PathDataReader(d);
  const contours: RawContour[] = [];

  let currentContour: RawContour | null = null;
  let curX = 0;
  let curY = 0;
  let startX = 0;
  let startY = 0;
  let lastCmd = '';
  let lastCubicCtrl: Vec2 | null = null;
  let lastQuadCtrl: Vec2 | null = null;
  let activeCmd = '';

  const createContour = (x: number, y: number): RawContour => {
    const p = applyMatrix(matrix, x, y);
    curX = x;
    curY = y;
    startX = x;
    startY = y;
    return {
      closed: false,
      nodes: [
        {
          id: nextSvgId('n'),
          x: p.x,
          y: p.y,
          type: 'corner',
          inHandle: null,
          outHandle: null,
        },
      ],
      layerHint,
    };
  };

  const ensureContour = (): RawContour => {
    if (!currentContour) {
      currentContour = createContour(curX, curY);
    }
    return currentContour;
  };

  const pushLine = (x: number, y: number) => {
    const contour = ensureContour();
    const prev = contour.nodes[contour.nodes.length - 1];
    prev.outHandle = null;
    const p = applyMatrix(matrix, x, y);
    contour.nodes.push({
      id: nextSvgId('n'),
      x: p.x,
      y: p.y,
      type: 'corner',
      inHandle: null,
      outHandle: null,
    });
    curX = x;
    curY = y;
  };

  const pushCubic = (c1x: number, c1y: number, c2x: number, c2y: number, x: number, y: number) => {
    const contour = ensureContour();
    const prev = contour.nodes[contour.nodes.length - 1];
    prev.outHandle = applyMatrix(matrix, c1x, c1y);
    const p = applyMatrix(matrix, x, y);
    contour.nodes.push({
      id: nextSvgId('n'),
      x: p.x,
      y: p.y,
      type: 'corner',
      inHandle: applyMatrix(matrix, c2x, c2y),
      outHandle: null,
    });
    curX = x;
    curY = y;
  };

  while (reader.hasNext()) {
    if (reader.peekIsCommand()) {
      activeCmd = reader.readCommand();
    } else if (!activeCmd) {
      break;
    }

    const cmd = activeCmd;
    const isRel = cmd === cmd.toLowerCase();
    const upper = cmd.toUpperCase();

    if (upper === 'Z') {
      if (currentContour) {
        currentContour.closed = true;
        currentContour.nodes = finalizeContourNodes(currentContour.nodes, true);
        contours.push(currentContour);
        currentContour = null;
      }
      curX = startX;
      curY = startY;
      lastCubicCtrl = null;
      lastQuadCtrl = null;
      lastCmd = cmd;
      activeCmd = '';
      continue;
    }

    if (upper === 'M') {
      const x = reader.readNumber();
      const y = reader.readNumber();
      if (x === null || y === null) break;
      const nx = isRel ? curX + x : x;
      const ny = isRel ? curY + y : y;
      if (currentContour && currentContour.nodes.length > 0) {
        currentContour.nodes = finalizeContourNodes(currentContour.nodes, currentContour.closed);
        contours.push(currentContour);
      }
      currentContour = createContour(nx, ny);
      lastCubicCtrl = null;
      lastQuadCtrl = null;
      lastCmd = cmd;
      activeCmd = isRel ? 'l' : 'L';
      continue;
    }

    if (upper === 'L') {
      const x = reader.readNumber();
      const y = reader.readNumber();
      if (x === null || y === null) break;
      pushLine(isRel ? curX + x : x, isRel ? curY + y : y);
      lastCubicCtrl = null;
      lastQuadCtrl = null;
      lastCmd = cmd;
      continue;
    }

    if (upper === 'H') {
      const x = reader.readNumber();
      if (x === null) break;
      pushLine(isRel ? curX + x : x, curY);
      lastCubicCtrl = null;
      lastQuadCtrl = null;
      lastCmd = cmd;
      continue;
    }

    if (upper === 'V') {
      const y = reader.readNumber();
      if (y === null) break;
      pushLine(curX, isRel ? curY + y : y);
      lastCubicCtrl = null;
      lastQuadCtrl = null;
      lastCmd = cmd;
      continue;
    }

    if (upper === 'C') {
      const x1 = reader.readNumber();
      const y1 = reader.readNumber();
      const x2 = reader.readNumber();
      const y2 = reader.readNumber();
      const x = reader.readNumber();
      const y = reader.readNumber();
      if (x1 === null || y1 === null || x2 === null || y2 === null || x === null || y === null) break;
      const ax1 = isRel ? curX + x1 : x1;
      const ay1 = isRel ? curY + y1 : y1;
      const ax2 = isRel ? curX + x2 : x2;
      const ay2 = isRel ? curY + y2 : y2;
      const ax = isRel ? curX + x : x;
      const ay = isRel ? curY + y : y;
      pushCubic(ax1, ay1, ax2, ay2, ax, ay);
      lastCubicCtrl = { x: ax2, y: ay2 };
      lastQuadCtrl = null;
      lastCmd = cmd;
      continue;
    }

    if (upper === 'S') {
      const x2 = reader.readNumber();
      const y2 = reader.readNumber();
      const x = reader.readNumber();
      const y = reader.readNumber();
      if (x2 === null || y2 === null || x === null || y === null) break;
      const prevUpper = lastCmd.toUpperCase();
      const ax1 =
        (prevUpper === 'C' || prevUpper === 'S') && lastCubicCtrl
          ? 2 * curX - lastCubicCtrl.x
          : curX;
      const ay1 =
        (prevUpper === 'C' || prevUpper === 'S') && lastCubicCtrl
          ? 2 * curY - lastCubicCtrl.y
          : curY;
      const ax2 = isRel ? curX + x2 : x2;
      const ay2 = isRel ? curY + y2 : y2;
      const ax = isRel ? curX + x : x;
      const ay = isRel ? curY + y : y;
      pushCubic(ax1, ay1, ax2, ay2, ax, ay);
      lastCubicCtrl = { x: ax2, y: ay2 };
      lastQuadCtrl = null;
      lastCmd = cmd;
      continue;
    }

    if (upper === 'Q') {
      const qx = reader.readNumber();
      const qy = reader.readNumber();
      const x = reader.readNumber();
      const y = reader.readNumber();
      if (qx === null || qy === null || x === null || y === null) break;
      const aqx = isRel ? curX + qx : qx;
      const aqy = isRel ? curY + qy : qy;
      const ax = isRel ? curX + x : x;
      const ay = isRel ? curY + y : y;
      const c1x = curX + (2 / 3) * (aqx - curX);
      const c1y = curY + (2 / 3) * (aqy - curY);
      const c2x = ax + (2 / 3) * (aqx - ax);
      const c2y = ay + (2 / 3) * (aqy - ay);
      pushCubic(c1x, c1y, c2x, c2y, ax, ay);
      lastQuadCtrl = { x: aqx, y: aqy };
      lastCubicCtrl = null;
      lastCmd = cmd;
      continue;
    }

    if (upper === 'T') {
      const x = reader.readNumber();
      const y = reader.readNumber();
      if (x === null || y === null) break;
      const prevUpper = lastCmd.toUpperCase();
      const aqx: number =
        (prevUpper === 'Q' || prevUpper === 'T') && lastQuadCtrl
          ? 2 * curX - lastQuadCtrl.x
          : curX;
      const aqy: number =
        (prevUpper === 'Q' || prevUpper === 'T') && lastQuadCtrl
          ? 2 * curY - lastQuadCtrl.y
          : curY;
      const ax = isRel ? curX + x : x;
      const ay = isRel ? curY + y : y;
      const c1x = curX + (2 / 3) * (aqx - curX);
      const c1y = curY + (2 / 3) * (aqy - curY);
      const c2x = ax + (2 / 3) * (aqx - ax);
      const c2y = ay + (2 / 3) * (aqy - ay);
      pushCubic(c1x, c1y, c2x, c2y, ax, ay);
      lastQuadCtrl = { x: aqx, y: aqy };
      lastCubicCtrl = null;
      lastCmd = cmd;
      continue;
    }

    if (upper === 'A') {
      const rx = reader.readNumber();
      const ry = reader.readNumber();
      const xAxisRotation = reader.readNumber();
      const largeArcFlag = reader.readFlag();
      const sweepFlag = reader.readFlag();
      const x = reader.readNumber();
      const y = reader.readNumber();
      if (
        rx === null ||
        ry === null ||
        xAxisRotation === null ||
        largeArcFlag === null ||
        sweepFlag === null ||
        x === null ||
        y === null
      ) {
        break;
      }
      const ax = isRel ? curX + x : x;
      const ay = isRel ? curY + y : y;
      const cubics = arcToCubicBeziers(
        curX,
        curY,
        rx,
        ry,
        xAxisRotation,
        largeArcFlag === 1,
        sweepFlag === 1,
        ax,
        ay,
      );
      for (const [c1, c2, end] of cubics) {
        pushCubic(c1.x, c1.y, c2.x, c2.y, end.x, end.y);
      }
      lastCubicCtrl = null;
      lastQuadCtrl = null;
      lastCmd = cmd;
      continue;
    }

    break;
  }

  if (currentContour && currentContour.nodes.length > 0) {
    currentContour.nodes = finalizeContourNodes(currentContour.nodes, currentContour.closed);
    contours.push(currentContour);
  }

  return contours;
}

function numAttr(attrs: Record<string, string>, key: string, fallback = 0): number {
  const raw = attrs[key];
  if (!raw) return fallback;
  const parsed = Number.parseFloat(raw.replace(/(px|pt|em|rem|%)$/i, '').trim());
  return Number.isFinite(parsed) ? parsed : fallback;
}

function parsePointsAttr(pointsStr: string): Vec2[] {
  const nums = (pointsStr.match(/[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/g) ?? []).map(Number);
  const pts: Vec2[] = [];
  for (let i = 0; i + 1 < nums.length; i += 2) {
    pts.push({ x: nums[i], y: nums[i + 1] });
  }
  return pts;
}

function makeEllipseRawContour(
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  matrix: AffineMatrix,
  layerHint: RawContour['layerHint'],
): RawContour | null {
  if (rx <= 0 || ry <= 0) return null;
  const kx = rx * KAPPA;
  const ky = ry * KAPPA;
  const specs = [
    { a: { x: cx, y: cy - ry }, inH: { x: cx - kx, y: cy - ry }, outH: { x: cx + kx, y: cy - ry } },
    { a: { x: cx + rx, y: cy }, inH: { x: cx + rx, y: cy - ky }, outH: { x: cx + rx, y: cy + ky } },
    { a: { x: cx, y: cy + ry }, inH: { x: cx + kx, y: cy + ry }, outH: { x: cx - kx, y: cy + ry } },
    { a: { x: cx - rx, y: cy }, inH: { x: cx - rx, y: cy + ky }, outH: { x: cx - rx, y: cy - ky } },
  ];
  const nodes: NodePoint[] = specs.map((item) => {
    const anchor = applyMatrix(matrix, item.a.x, item.a.y);
    const inH = applyMatrix(matrix, item.inH.x, item.inH.y);
    const outH = applyMatrix(matrix, item.outH.x, item.outH.y);
    return {
      id: nextSvgId('n'),
      x: anchor.x,
      y: anchor.y,
      type: inferPointType(anchor, inH, outH),
      inHandle: inH,
      outHandle: outH,
    };
  });
  return { closed: true, nodes, layerHint };
}

function makeRectRawContour(
  attrs: Record<string, string>,
  matrix: AffineMatrix,
  layerHint: RawContour['layerHint'],
): RawContour[] {
  const x = numAttr(attrs, 'x', 0);
  const y = numAttr(attrs, 'y', 0);
  const w = numAttr(attrs, 'width', 0);
  const h = numAttr(attrs, 'height', 0);
  if (w <= 0 || h <= 0) return [];
  let rx = numAttr(attrs, 'rx', 0);
  let ry = numAttr(attrs, 'ry', 0);
  if (rx > 0 && ry === 0) ry = rx;
  if (ry > 0 && rx === 0) rx = ry;
  rx = Math.min(rx, w / 2);
  ry = Math.min(ry, h / 2);

  if (rx > 0 && ry > 0) {
    const d = [
      `M ${x + rx} ${y}`,
      `H ${x + w - rx}`,
      `A ${rx} ${ry} 0 0 1 ${x + w} ${y + ry}`,
      `V ${y + h - ry}`,
      `A ${rx} ${ry} 0 0 1 ${x + w - rx} ${y + h}`,
      `H ${x + rx}`,
      `A ${rx} ${ry} 0 0 1 ${x} ${y + h - ry}`,
      `V ${y + ry}`,
      `A ${rx} ${ry} 0 0 1 ${x + rx} ${y}`,
      'Z',
    ].join(' ');
    return parsePathData(d, matrix, layerHint);
  }

  const corners = [
    applyMatrix(matrix, x, y),
    applyMatrix(matrix, x + w, y),
    applyMatrix(matrix, x + w, y + h),
    applyMatrix(matrix, x, y + h),
  ];
  return [
    {
      closed: true,
      nodes: corners.map((pt) => ({
        id: nextSvgId('n'),
        x: pt.x,
        y: pt.y,
        type: 'corner',
        inHandle: null,
        outHandle: null,
      })),
      layerHint,
    },
  ];
}

function resolveLayerHint(attrs: Record<string, string>, inherited: RawContour['layerHint']): RawContour['layerHint'] {
  const id = (attrs.id ?? '').toLowerCase();
  if (id === 'thuluth-letterforms' || id === 'letterform' || id === 'letterforms') {
    return 'letterforms';
  }
  if (id === 'nuqat-diamonds' || id === 'nuqat') {
    return 'nuqat';
  }
  return inherited;
}

function collectRawContours(
  node: XmlNode,
  parentMatrix: AffineMatrix,
  inheritedHint: RawContour['layerHint'],
  out: RawContour[],
): void {
  if (SKIPPED_CONTAINER_TAGS.has(node.tag)) return;
  const localMatrix = parseTransformAttr(node.attrs.transform);
  const matrix = multiplyMatrices(parentMatrix, localMatrix);
  const layerHint = resolveLayerHint(node.attrs, inheritedHint);

  if (node.tag === 'path' && node.attrs.d) {
    out.push(...parsePathData(node.attrs.d, matrix, layerHint));
  } else if (node.tag === 'rect') {
    out.push(...makeRectRawContour(node.attrs, matrix, layerHint));
  } else if (node.tag === 'circle') {
    const c = makeEllipseRawContour(
      numAttr(node.attrs, 'cx', 0),
      numAttr(node.attrs, 'cy', 0),
      numAttr(node.attrs, 'r', 0),
      numAttr(node.attrs, 'r', 0),
      matrix,
      layerHint,
    );
    if (c) out.push(c);
  } else if (node.tag === 'ellipse') {
    const c = makeEllipseRawContour(
      numAttr(node.attrs, 'cx', 0),
      numAttr(node.attrs, 'cy', 0),
      numAttr(node.attrs, 'rx', 0),
      numAttr(node.attrs, 'ry', 0),
      matrix,
      layerHint,
    );
    if (c) out.push(c);
  } else if ((node.tag === 'polygon' || node.tag === 'polyline') && node.attrs.points) {
    const pts = parsePointsAttr(node.attrs.points);
    if (pts.length >= 2) {
      const closed = node.tag === 'polygon';
      const nodes: NodePoint[] = pts.map((pt) => {
        const mapped = applyMatrix(matrix, pt.x, pt.y);
        return {
          id: nextSvgId('n'),
          x: mapped.x,
          y: mapped.y,
          type: 'corner',
          inHandle: null,
          outHandle: null,
        };
      });
      out.push({
        closed,
        nodes: finalizeContourNodes(nodes, closed),
        layerHint,
      });
    }
  }

  for (const child of node.children) {
    collectRawContours(child, matrix, layerHint, out);
  }
}

function sampleContourPolygon(nodes: NodePoint[], closed: boolean): Vec2[] {
  const poly: Vec2[] = [];
  if (nodes.length === 0) return poly;
  const segCount = closed ? nodes.length : nodes.length - 1;
  const steps = 8;

  for (let i = 0; i < segCount; i++) {
    const p0 = nodes[i];
    const p3 = nodes[(i + 1) % nodes.length];
    if (!p0.outHandle && !p3.inHandle) {
      poly.push({ x: p0.x, y: p0.y });
      continue;
    }
    const p1 = p0.outHandle ?? { x: p0.x, y: p0.y };
    const p2 = p3.inHandle ?? { x: p3.x, y: p3.y };
    for (let s = 0; s < steps; s++) {
      const t = s / steps;
      const mt = 1 - t;
      poly.push({
        x: mt * mt * mt * p0.x + 3 * mt * mt * t * p1.x + 3 * mt * t * t * p2.x + t * t * t * p3.x,
        y: mt * mt * mt * p0.y + 3 * mt * mt * t * p1.y + 3 * mt * t * t * p2.y + t * t * t * p3.y,
      });
    }
  }
  if (!closed && nodes.length > 0) {
    const last = nodes[nodes.length - 1];
    poly.push({ x: last.x, y: last.y });
  }
  return poly;
}

function computePolygonBBox(poly: Vec2[]): { minX: number; minY: number; maxX: number; maxY: number } {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const pt of poly) {
    if (pt.x < minX) minX = pt.x;
    if (pt.y < minY) minY = pt.y;
    if (pt.x > maxX) maxX = pt.x;
    if (pt.y > maxY) maxY = pt.y;
  }
  return { minX, minY, maxX, maxY };
}

function computePolygonSignedArea(poly: Vec2[]): number {
  let sum = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    sum += a.x * b.y - b.x * a.y;
  }
  return 0.5 * sum;
}

function pointInPolygon(pt: Vec2, poly: Vec2[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x;
    const yi = poly[i].y;
    const xj = poly[j].x;
    const yj = poly[j].y;
    const intersects = yi > pt.y !== yj > pt.y && pt.x < ((xj - xi) * (pt.y - yi)) / (yj - yi + 1e-12) + xi;
    if (intersects) inside = !inside;
  }
  return inside;
}

function parseDimensionAttr(raw: string | undefined): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  const match = /^([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)\s*(px|pt|em|rem|%)?$/i.exec(trimmed);
  if (!match) return null;
  const val = Number.parseFloat(match[1]);
  if (!Number.isFinite(val) || val <= 0) return null;
  return val;
}

function parseViewBox(
  svgRoot: XmlNode,
  rawContours: RawContour[],
): { x: number; y: number; width: number; height: number } {
  const vbAttr = svgRoot.attrs.viewBox;
  if (vbAttr) {
    const parts = (vbAttr.match(/[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/g) ?? []).map(Number);
    if (parts.length === 4 && parts[2] > 0 && parts[3] > 0) {
      return { x: parts[0], y: parts[1], width: parts[2], height: parts[3] };
    }
  }

  const w = parseDimensionAttr(svgRoot.attrs.width);
  const h = parseDimensionAttr(svgRoot.attrs.height);
  if (w !== null && h !== null) {
    return { x: 0, y: 0, width: w, height: h };
  }

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const contour of rawContours) {
    const poly = sampleContourPolygon(contour.nodes, contour.closed);
    for (const pt of poly) {
      if (pt.x < minX) minX = pt.x;
      if (pt.y < minY) minY = pt.y;
      if (pt.x > maxX) maxX = pt.x;
      if (pt.y > maxY) maxY = pt.y;
    }
  }

  if (Number.isFinite(minX) && Number.isFinite(minY) && maxX > minX && maxY > minY) {
    return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
  }

  return { x: 0, y: 0, width: w ?? 1000, height: h ?? 1000 };
}

function isBareDiamondNuqta(
  index: number,
  contours: RawContour[],
  polys: Vec2[][],
  bboxes: Array<{ minX: number; minY: number; maxX: number; maxY: number }>,
  bboxAreas: number[],
  maxArea: number,
): boolean {
  if (contours.length <= 1 || maxArea <= 0) return false;
  const area = bboxAreas[index];
  if (area <= 0 || area >= maxArea * 0.15) return false;

  const box = bboxes[index];
  const width = box.maxX - box.minX;
  const height = box.maxY - box.minY;
  if (width <= 0 || height <= 0) return false;

  const aspect = width / height;
  if (aspect < 0.4 || aspect > 2.5) return false;

  const poly = polys[index];
  const samplePt = poly[0];
  for (let j = 0; j < contours.length; j++) {
    if (j === index) continue;
    if (bboxAreas[j] > area && pointInPolygon(samplePt, polys[j])) {
      // Nested counter-hole inside a larger letter body -> keep in letterforms
      return false;
    }
  }

  const polyArea = Math.abs(computePolygonSignedArea(poly));
  const fillRatio = polyArea / area;
  return contours[index].nodes.length <= 8 || (fillRatio >= 0.3 && fillRatio <= 0.85);
}

export function parseSvgToContours(svgText: string, metrics: FontMetrics): ParsedSvgResult {
  if (typeof svgText !== 'string' || svgText.trim().length === 0) {
    throw new Error('محتوى ملف SVG فارغ ولا يمكن استيراده.');
  }

  const tree = parseXmlTree(svgText);
  const svgRoot = findSvgRoot(tree);
  if (!svgRoot) {
    throw new Error('تعذر العثور على عنصر <svg> صالح داخل الملف.');
  }

  const rawContours: RawContour[] = [];
  collectRawContours(svgRoot, IDENTITY_MATRIX, 'bare', rawContours);

  const viewBox = parseViewBox(svgRoot, rawContours);
  const exactRoundTrip = viewBox.y === 0 && Math.abs(viewBox.height - metrics.unitsPerEm) < 0.01;
  const scale = exactRoundTrip ? 1 : metrics.unitsPerEm / viewBox.height;

  const mapPoint = (pt: Vec2): Vec2 => {
    if (exactRoundTrip) {
      return {
        x: pt.x,
        y: metrics.ascender - pt.y,
      };
    }
    return {
      x: (pt.x - viewBox.x) * scale,
      y: metrics.ascender - (pt.y - viewBox.y) * scale,
    };
  };

  const bareIndices: number[] = [];
  for (let i = 0; i < rawContours.length; i++) {
    if (rawContours[i].layerHint === 'bare') {
      bareIndices.push(i);
    }
  }

  const bareContours = bareIndices.map((idx) => rawContours[idx]);
  const barePolys = bareContours.map((c) => sampleContourPolygon(c.nodes, c.closed));
  const bareBBoxes = barePolys.map(computePolygonBBox);
  const bareAreas = bareBBoxes.map((b) => Math.max(0, b.maxX - b.minX) * Math.max(0, b.maxY - b.minY));
  const maxBareArea = bareAreas.length > 0 ? Math.max(...bareAreas) : 0;

  const bareIsNuqta = new Map<number, boolean>();
  for (let b = 0; b < bareContours.length; b++) {
    bareIsNuqta.set(
      bareIndices[b],
      isBareDiamondNuqta(b, bareContours, barePolys, bareBBoxes, bareAreas, maxBareArea),
    );
  }

  const letterforms: Contour[] = [];
  const nuqat: Contour[] = [];

  for (let i = 0; i < rawContours.length; i++) {
    const raw = rawContours[i];
    if (raw.nodes.length < 2) continue;

    const mappedNodes: NodePoint[] = raw.nodes.map((node) => {
      const anchor = mapPoint(node);
      const inH = node.inHandle ? mapPoint(node.inHandle) : null;
      const outH = node.outHandle ? mapPoint(node.outHandle) : null;
      return {
        id: nextSvgId('node'),
        x: anchor.x,
        y: anchor.y,
        type: inferPointType(anchor, inH, outH),
        inHandle: inH,
        outHandle: outH,
      };
    });

    const contour: Contour = {
      id: nextSvgId('contour'),
      closed: raw.closed,
      nodes: mappedNodes,
    };

    if (raw.layerHint === 'nuqat' || (raw.layerHint === 'bare' && bareIsNuqta.get(i))) {
      nuqat.push(contour);
    } else {
      letterforms.push(contour);
    }
  }

  return {
    letterforms,
    nuqat,
    viewBox,
  };
}

export function normalizeSvgDataUri(svgText: string): string {
  const trimmed = svgText.trim();
  if (trimmed.startsWith('data:image/svg+xml')) {
    return trimmed;
  }
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(trimmed)}`;
}
