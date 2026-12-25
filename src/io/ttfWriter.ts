import type { AqyProject, Contour, Glyph, NodePoint, Vec2 } from '../types/project';

interface TtfPoint {
  x: number;
  y: number;
  onCurve: boolean;
}

interface CompiledGlyphData {
  name: string;
  unicode: number | null;
  advanceWidth: number;
  lsb: number;
  xMin: number;
  yMin: number;
  xMax: number;
  yMax: number;
  glyfBytes: Uint8Array;
  numPoints: number;
  numContours: number;
}

export function sanitizePostScriptName(raw: string, fallback = 'MamlukThuluth'): string {
  const ascii = raw
    .normalize('NFKD')
    .replace(/[^\x21-\x7E]/g, '')
    .replace(/[[\](){}<>/%]/g, '')
    .trim();
  return ascii.length > 0 ? ascii.slice(0, 63) : fallback;
}

function sampleContourPolygon(contour: Contour, stepsPerCurve = 12): Vec2[] {
  const { nodes } = contour;
  if (nodes.length === 0) return [];
  const poly: Vec2[] = [];
  const count = nodes.length;

  for (let i = 0; i < count; i++) {
    const p0 = nodes[i];
    const p3 = nodes[(i + 1) % count];
    if (!p0.outHandle && !p3.inHandle) {
      poly.push({ x: p0.x, y: p0.y });
      continue;
    }
    const p1 = p0.outHandle ?? { x: p0.x, y: p0.y };
    const p2 = p3.inHandle ?? { x: p3.x, y: p3.y };
    for (let s = 0; s < stepsPerCurve; s++) {
      const t = s / stepsPerCurve;
      const mt = 1 - t;
      poly.push({
        x: mt * mt * mt * p0.x + 3 * mt * mt * t * p1.x + 3 * mt * t * t * p2.x + t * t * t * p3.x,
        y: mt * mt * mt * p0.y + 3 * mt * mt * t * p1.y + 3 * mt * t * t * p2.y + t * t * t * p3.y,
      });
    }
  }

  return poly;
}

export function computePolygonSignedArea(poly: Vec2[]): number {
  if (poly.length < 3) return 0;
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

export function reverseContour(contour: Contour): Contour {
  const n = contour.nodes.length;
  if (n === 0) return { ...contour };
  const reversedNodes: NodePoint[] = [];
  for (let i = 0; i < n; i++) {
    const src = contour.nodes[i === 0 ? 0 : n - i];
    reversedNodes.push({
      ...src,
      inHandle: src.outHandle ? { ...src.outHandle } : null,
      outHandle: src.inHandle ? { ...src.inHandle } : null,
    });
  }
  return {
    ...contour,
    nodes: reversedNodes,
  };
}

function hasCurvedHandles(contour: Contour): boolean {
  return contour.nodes.some((n) => n.inHandle !== null || n.outHandle !== null);
}

/**
 * Normalizes contours for font compilation:
 * - Skips contours with < 3 nodes unless it is a closed 2-node cubic contour with non-zero area
 * - Implicitly closes open contours with >= 3 nodes
 * - Determines outer vs hole parity via ray-casting containment depth
 * - Enforces target Y-up winding:
 *   - 'ttf': outer CW (signedArea < 0), hole CCW (signedArea > 0)
 *   - 'otf': outer CCW (signedArea > 0), hole CW (signedArea < 0)
 */
export function normalizeContoursForFont(contours: Contour[], target: 'ttf' | 'otf'): Contour[] {
  const validContours = contours
    .filter((c) => {
      if (c.nodes.length >= 3) return true;
      if (c.closed && c.nodes.length === 2 && hasCurvedHandles(c)) {
        const area = computePolygonSignedArea(sampleContourPolygon(c, 12));
        return Math.abs(area) > 1e-3;
      }
      return false;
    })
    .map((c) => ({
      ...c,
      closed: true,
      nodes: c.nodes.map((n) => ({
        ...n,
        inHandle: n.inHandle ? { ...n.inHandle } : null,
        outHandle: n.outHandle ? { ...n.outHandle } : null,
      })),
    }));

  if (validContours.length === 0) return [];

  const polys = validContours.map((c) => sampleContourPolygon(c, 12));
  const areas = polys.map((p) => computePolygonSignedArea(p));
  const absAreas = areas.map((a) => Math.abs(a));

  return validContours.map((contour, idx) => {
    const poly = polys[idx];
    const area = areas[idx];
    if (Math.abs(area) < 1e-6 || poly.length < 3) {
      return contour;
    }

    const testPt = poly[Math.floor(poly.length / 2)] ?? poly[0];
    let depth = 0;
    for (let j = 0; j < validContours.length; j++) {
      if (j === idx) continue;
      if (absAreas[j] <= absAreas[idx]) continue;
      if (pointInPolygon(testPt, polys[j])) {
        depth += 1;
      }
    }

    const isHole = depth % 2 === 1;
    const wantPositive = target === 'otf' ? !isHole : isHole;
    const isPositive = area > 0;

    return isPositive === wantPositive ? contour : reverseContour(contour);
  });
}

function approximateCubicSegmentAsQuadratics(
  p0: Vec2,
  p1: Vec2,
  p2: Vec2,
  p3: Vec2,
  tolerance = 0.5,
  depth = 0,
): Array<{ ctrl: Vec2; end: Vec2 }> {
  const dx = p3.x - 3 * p2.x + 3 * p1.x - p0.x;
  const dy = p3.y - 3 * p2.y + 3 * p1.y - p0.y;
  const err = Math.hypot(dx, dy) / (12 * Math.SQRT2 * 1.22474487139); // ||D|| / (12 * sqrt(3))

  if (err <= tolerance || depth >= 5) {
    return [
      {
        ctrl: {
          x: (3 * (p1.x + p2.x) - (p0.x + p3.x)) / 4,
          y: (3 * (p1.y + p2.y) - (p0.y + p3.y)) / 4,
        },
        end: p3,
      },
    ];
  }

  // De Casteljau split at t = 0.5
  const m01 = { x: (p0.x + p1.x) / 2, y: (p0.y + p1.y) / 2 };
  const m12 = { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 };
  const m23 = { x: (p2.x + p3.x) / 2, y: (p2.y + p3.y) / 2 };
  const m012 = { x: (m01.x + m12.x) / 2, y: (m01.y + m12.y) / 2 };
  const m123 = { x: (m12.x + m23.x) / 2, y: (m12.y + m23.y) / 2 };
  const mid = { x: (m012.x + m123.x) / 2, y: (m012.y + m123.y) / 2 };

  return [
    ...approximateCubicSegmentAsQuadratics(p0, m01, m012, mid, tolerance, depth + 1),
    ...approximateCubicSegmentAsQuadratics(mid, m123, m23, p3, tolerance, depth + 1),
  ];
}

function contourToTtfPoints(contour: Contour): TtfPoint[] {
  const { nodes } = contour;
  if (nodes.length < 2) return [];

  const points: TtfPoint[] = [
    { x: Math.round(nodes[0].x), y: Math.round(nodes[0].y), onCurve: true },
  ];

  for (let i = 0; i < nodes.length; i++) {
    const curr = nodes[i];
    const next = nodes[(i + 1) % nodes.length];
    const isLast = i === nodes.length - 1;

    if (!curr.outHandle && !next.inHandle) {
      if (!isLast) {
        points.push({ x: Math.round(next.x), y: Math.round(next.y), onCurve: true });
      }
      continue;
    }

    const p0: Vec2 = { x: curr.x, y: curr.y };
    const p1: Vec2 = curr.outHandle ?? p0;
    const p3: Vec2 = { x: next.x, y: next.y };
    const p2: Vec2 = next.inHandle ?? p3;
    const quads = approximateCubicSegmentAsQuadratics(p0, p1, p2, p3, 0.5);

    for (let q = 0; q < quads.length; q++) {
      const piece = quads[q];
      points.push({
        x: Math.round(piece.ctrl.x),
        y: Math.round(piece.ctrl.y),
        onCurve: false,
      });
      if (!(isLast && q === quads.length - 1)) {
        points.push({
          x: Math.round(piece.end.x),
          y: Math.round(piece.end.y),
          onCurve: true,
        });
      }
    }
  }

  return points;
}

function encodeSimpleGlyf(contoursPoints: TtfPoint[][]): {
  bytes: Uint8Array;
  xMin: number;
  yMin: number;
  xMax: number;
  yMax: number;
  numPoints: number;
} {
  const nonEmpty = contoursPoints.filter((pts) => pts.length >= 3);
  if (nonEmpty.length === 0) {
    return {
      bytes: new Uint8Array(0),
      xMin: 0,
      yMin: 0,
      xMax: 0,
      yMax: 0,
      numPoints: 0,
    };
  }

  const allPoints: TtfPoint[] = [];
  const endPtsOfContours: number[] = [];
  let xMin = Infinity;
  let yMin = Infinity;
  let xMax = -Infinity;
  let yMax = -Infinity;

  for (const pts of nonEmpty) {
    for (const p of pts) {
      allPoints.push(p);
      if (p.x < xMin) xMin = p.x;
      if (p.y < yMin) yMin = p.y;
      if (p.x > xMax) xMax = p.x;
      if (p.y > yMax) yMax = p.y;
    }
    endPtsOfContours.push(allPoints.length - 1);
  }

  const numContours = nonEmpty.length;
  const numPoints = allPoints.length;
  // Header (10) + endPtsOfContours (2*numContours) + instructionLength (2) + flags (numPoints) + xCoords (2*numPoints) + yCoords (2*numPoints)
  const rawLength = 10 + 2 * numContours + 2 + numPoints + 4 * numPoints;
  const paddedLength = (rawLength + 3) & ~3;
  const buf = new Uint8Array(paddedLength);
  const view = new DataView(buf.buffer);

  let offset = 0;
  view.setInt16(offset, numContours, false); offset += 2;
  view.setInt16(offset, xMin, false); offset += 2;
  view.setInt16(offset, yMin, false); offset += 2;
  view.setInt16(offset, xMax, false); offset += 2;
  view.setInt16(offset, yMax, false); offset += 2;

  for (const endPt of endPtsOfContours) {
    view.setUint16(offset, endPt, false);
    offset += 2;
  }

  // instructionLength = 0
  view.setUint16(offset, 0, false);
  offset += 2;

  // flags: bit 0 = onCurve, bits 1/2/4/5 = 0 -> signed 16-bit delta coordinates
  for (const pt of allPoints) {
    buf[offset++] = pt.onCurve ? 0x01 : 0x00;
  }

  let prevX = 0;
  for (const pt of allPoints) {
    const dx = pt.x - prevX;
    view.setInt16(offset, dx, false);
    offset += 2;
    prevX = pt.x;
  }

  let prevY = 0;
  for (const pt of allPoints) {
    const dy = pt.y - prevY;
    view.setInt16(offset, dy, false);
    offset += 2;
    prevY = pt.y;
  }

  return {
    bytes: buf,
    xMin,
    yMin,
    xMax,
    yMax,
    numPoints,
  };
}

class BinaryWriter {
  private buf: number[] = [];

  writeUint8(v: number): void {
    this.buf.push(v & 0xff);
  }

  writeInt8(v: number): void {
    this.buf.push(v & 0xff);
  }

  writeUint16(v: number): void {
    this.buf.push((v >>> 8) & 0xff, v & 0xff);
  }

  writeInt16(v: number): void {
    this.writeUint16(v & 0xffff);
  }

  writeUint32(v: number): void {
    this.buf.push((v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff);
  }

  writeInt32(v: number): void {
    this.writeUint32(v | 0);
  }

  writeFixed(val: number): void {
    this.writeInt32(Math.round(val * 65536));
  }

  writeAscii(str: string): void {
    for (let i = 0; i < str.length; i++) {
      this.buf.push(str.charCodeAt(i) & 0x7f);
    }
  }

  writeBytes(bytes: Uint8Array): void {
    for (let i = 0; i < bytes.length; i++) {
      this.buf.push(bytes[i]);
    }
  }

  writeUtf16BE(str: string): void {
    for (let i = 0; i < str.length; i++) {
      this.writeUint16(str.charCodeAt(i));
    }
  }

  toUint8Array(): Uint8Array {
    return new Uint8Array(this.buf);
  }
}

function buildNotdefGlyph(): CompiledGlyphData {
  const notdefContour: Contour = {
    id: 'notdef',
    closed: true,
    nodes: [
      { id: 'nd0', x: 50, y: 0, type: 'corner', inHandle: null, outHandle: null },
      { id: 'nd1', x: 50, y: 700, type: 'corner', inHandle: null, outHandle: null },
      { id: 'nd2', x: 450, y: 700, type: 'corner', inHandle: null, outHandle: null },
      { id: 'nd3', x: 450, y: 0, type: 'corner', inHandle: null, outHandle: null },
    ],
  };
  const innerHole: Contour = {
    id: 'notdef_hole',
    closed: true,
    nodes: [
      { id: 'nh0', x: 100, y: 50, type: 'corner', inHandle: null, outHandle: null },
      { id: 'nh1', x: 400, y: 50, type: 'corner', inHandle: null, outHandle: null },
      { id: 'nh2', x: 400, y: 650, type: 'corner', inHandle: null, outHandle: null },
      { id: 'nh3', x: 100, y: 650, type: 'corner', inHandle: null, outHandle: null },
    ],
  };
  const normalized = normalizeContoursForFont([notdefContour, innerHole], 'ttf');
  const encoded = encodeSimpleGlyf(normalized.map(contourToTtfPoints));
  return {
    name: '.notdef',
    unicode: null,
    advanceWidth: 500,
    lsb: encoded.xMin,
    xMin: encoded.xMin,
    yMin: encoded.yMin,
    xMax: encoded.xMax,
    yMax: encoded.yMax,
    glyfBytes: encoded.bytes,
    numPoints: encoded.numPoints,
    numContours: normalized.length,
  };
}

function compileProjectGlyph(glyph: Glyph, usedNames: Set<string>): CompiledGlyphData {
  const combined = [
    ...glyph.layers.letterforms.contours,
    ...glyph.layers.nuqat.contours,
  ];
  const normalized = normalizeContoursForFont(combined, 'ttf');
  const contoursPts = normalized.map(contourToTtfPoints).filter((pts) => pts.length >= 3);
  const encoded = encodeSimpleGlyf(contoursPts);

  let baseName = sanitizePostScriptName(glyph.id, 'glyph');
  if (baseName === '.notdef') baseName = 'glyph_notdef';
  let name = baseName;
  let suffix = 2;
  while (usedNames.has(name)) {
    name = `${baseName}_${suffix++}`;
  }
  usedNames.add(name);

  const advanceWidth = Math.max(0, Math.round(glyph.advanceWidth));
  const lsb = contoursPts.length > 0 ? encoded.xMin : 0;

  return {
    name,
    unicode: glyph.unicode !== null && glyph.unicode > 0 ? glyph.unicode : null,
    advanceWidth,
    lsb,
    xMin: encoded.xMin,
    yMin: encoded.yMin,
    xMax: encoded.xMax,
    yMax: encoded.yMax,
    glyfBytes: encoded.bytes,
    numPoints: encoded.numPoints,
    numContours: contoursPts.length,
  };
}

function buildCmapTable(glyphs: CompiledGlyphData[]): {
  bytes: Uint8Array;
  firstChar: number;
  lastChar: number;
} {
  const bmpMap = new Map<number, number>();
  for (let gid = 1; gid < glyphs.length; gid++) {
    const u = glyphs[gid].unicode;
    if (u !== null && u >= 1 && u <= 0xffff && !bmpMap.has(u)) {
      bmpMap.set(u, gid);
    }
  }

  const entries = [...bmpMap.entries()].sort((a, b) => a[0] - b[0]);
  const firstChar = entries.length > 0 ? entries[0][0] : 0;
  const lastChar = entries.length > 0 ? entries[entries.length - 1][0] : 0;

  // Format 4 segments + 0xFFFF sentinel
  const startCodes: number[] = [];
  const endCodes: number[] = [];
  const idDeltas: number[] = [];
  const idRangeOffsets: number[] = [];

  for (const [code, gid] of entries) {
    const prevIdx = startCodes.length - 1;
    if (
      prevIdx >= 0 &&
      endCodes[prevIdx] + 1 === code &&
      ((code + idDeltas[prevIdx]) & 0xffff) === gid
    ) {
      endCodes[prevIdx] = code;
    } else {
      startCodes.push(code);
      endCodes.push(code);
      idDeltas.push((gid - code) & 0xffff);
      idRangeOffsets.push(0);
    }
  }

  startCodes.push(0xffff);
  endCodes.push(0xffff);
  idDeltas.push(1);
  idRangeOffsets.push(0);

  const segCount = startCodes.length;
  const segCountX2 = segCount * 2;
  const maxPow2 = 1 << Math.floor(Math.log2(segCount));
  const searchRange = maxPow2 * 2;
  const entrySelector = Math.floor(Math.log2(segCount));
  const rangeShift = segCountX2 - searchRange;

  const fmt4 = new BinaryWriter();
  const fmt4Length = 16 + 8 * segCount;
  fmt4.writeUint16(4); // format
  fmt4.writeUint16(fmt4Length);
  fmt4.writeUint16(0); // language
  fmt4.writeUint16(segCountX2);
  fmt4.writeUint16(searchRange);
  fmt4.writeUint16(entrySelector);
  fmt4.writeUint16(rangeShift);

  for (const v of endCodes) fmt4.writeUint16(v);
  fmt4.writeUint16(0); // reservedPad
  for (const v of startCodes) fmt4.writeUint16(v);
  for (const v of idDeltas) fmt4.writeUint16(v);
  for (const v of idRangeOffsets) fmt4.writeUint16(v);

  const fmt4Bytes = fmt4.toUint8Array();

  const w = new BinaryWriter();
  w.writeUint16(0); // version
  w.writeUint16(2); // numTables: (0, 3) and (3, 1) pointing to same subtable
  const subtableOffset = 4 + 2 * 8;
  // Platform 0 (Unicode), Encoding 3 (BMP)
  w.writeUint16(0);
  w.writeUint16(3);
  w.writeUint32(subtableOffset);
  // Platform 3 (Windows), Encoding 1 (Unicode BMP)
  w.writeUint16(3);
  w.writeUint16(1);
  w.writeUint32(subtableOffset);
  w.writeBytes(fmt4Bytes);

  return { bytes: w.toUint8Array(), firstChar, lastChar };
}

function buildNameTable(familyName: string, styleName: string, psName: string): Uint8Array {
  const asciiFamily = sanitizePostScriptName(familyName, 'MamlukThuluth');
  const asciiStyle = sanitizePostScriptName(styleName, 'Regular');
  const fullAscii = `${asciiFamily} ${asciiStyle}`;

  const records: Array<{
    platformID: number;
    encodingID: number;
    languageID: number;
    nameID: number;
    bytes: Uint8Array;
  }> = [];

  const encodeUtf16 = (s: string): Uint8Array => {
    const bw = new BinaryWriter();
    bw.writeUtf16BE(s);
    return bw.toUint8Array();
  };

  const encodeAscii = (s: string): Uint8Array => {
    const bw = new BinaryWriter();
    bw.writeAscii(s);
    return bw.toUint8Array();
  };

  const entries: Array<[number, string, string]> = [
    [1, asciiFamily, familyName || asciiFamily],
    [2, asciiStyle, styleName || asciiStyle],
    [3, `MamlukGlyphsStudio-${psName}`, `MamlukGlyphsStudio-${psName}`],
    [4, fullAscii, `${familyName || asciiFamily} ${styleName || asciiStyle}`],
    [5, 'Version 1.0', 'Version 1.0'],
    [6, psName, psName],
  ];

  // Platform 1 (MacRoman)
  for (const [nameID, macVal] of entries) {
    records.push({
      platformID: 1,
      encodingID: 0,
      languageID: 0,
      nameID,
      bytes: encodeAscii(macVal),
    });
  }
  // Platform 3 (Windows Unicode BMP)
  for (const [nameID, , winVal] of entries) {
    records.push({
      platformID: 3,
      encodingID: 1,
      languageID: 0x0409,
      nameID,
      bytes: encodeUtf16(winVal),
    });
  }

  records.sort(
    (a, b) =>
      a.platformID - b.platformID ||
      a.encodingID - b.encodingID ||
      a.languageID - b.languageID ||
      a.nameID - b.nameID,
  );

  const w = new BinaryWriter();
  const stringOffset = 6 + records.length * 12;
  w.writeUint16(0); // format
  w.writeUint16(records.length);
  w.writeUint16(stringOffset);

  let curOffset = 0;
  for (const rec of records) {
    w.writeUint16(rec.platformID);
    w.writeUint16(rec.encodingID);
    w.writeUint16(rec.languageID);
    w.writeUint16(rec.nameID);
    w.writeUint16(rec.bytes.length);
    w.writeUint16(curOffset);
    curOffset += rec.bytes.length;
  }

  for (const rec of records) {
    w.writeBytes(rec.bytes);
  }

  return w.toUint8Array();
}

function buildPostTable(glyphs: CompiledGlyphData[]): Uint8Array {
  const w = new BinaryWriter();
  w.writeUint32(0x00020000); // version 2.0
  w.writeFixed(0); // italicAngle
  w.writeInt16(-100); // underlinePosition
  w.writeInt16(50); // underlineThickness
  w.writeUint32(0); // isFixedPitch
  w.writeUint32(0);
  w.writeUint32(0);
  w.writeUint32(0);
  w.writeUint32(0);

  w.writeUint16(glyphs.length);
  const customNames: string[] = [];
  for (let gid = 0; gid < glyphs.length; gid++) {
    if (gid === 0 && glyphs[gid].name === '.notdef') {
      w.writeUint16(0);
    } else {
      w.writeUint16(258 + customNames.length);
      customNames.push(glyphs[gid].name);
    }
  }

  for (const name of customNames) {
    const clean = name.slice(0, 63);
    w.writeUint8(clean.length);
    w.writeAscii(clean);
  }

  return w.toUint8Array();
}

function padTable4(bytes: Uint8Array): Uint8Array {
  const paddedLen = (bytes.length + 3) & ~3;
  if (paddedLen === bytes.length) return bytes;
  const out = new Uint8Array(paddedLen);
  out.set(bytes);
  return out;
}

function calcTableChecksum(paddedBytes: Uint8Array): number {
  const view = new DataView(paddedBytes.buffer, paddedBytes.byteOffset, paddedBytes.byteLength);
  let sum = 0;
  for (let i = 0; i < paddedBytes.length; i += 4) {
    sum = (sum + view.getUint32(i, false)) >>> 0;
  }
  return sum >>> 0;
}

export function buildTtfBuffer(project: AqyProject): Uint8Array {
  const { metrics } = project;
  const unitsPerEm = Math.max(16, Math.round(metrics.unitsPerEm));
  const ascender = Math.round(metrics.ascender);
  const descender = Math.round(metrics.descender);

  const usedNames = new Set<string>(['.notdef']);
  const compiledGlyphs: CompiledGlyphData[] = [buildNotdefGlyph()];

  const seenIds = new Set<string>();
  const orderedIds = [
    ...project.glyphOrder,
    ...Object.keys(project.glyphs),
  ];

  for (const id of orderedIds) {
    if (seenIds.has(id)) continue;
    seenIds.add(id);
    const glyph = project.glyphs[id];
    if (!glyph) continue;
    compiledGlyphs.push(compileProjectGlyph(glyph, usedNames));
  }

  // Global font bounding box and metrics
  let globalXMin = Infinity;
  let globalYMin = Infinity;
  let globalXMax = -Infinity;
  let globalYMax = -Infinity;
  let advanceWidthMax = 0;
  let minLsb = Infinity;
  let minRsb = Infinity;
  let xMaxExtent = -Infinity;
  let maxPoints = 0;
  let maxContours = 0;

  for (const g of compiledGlyphs) {
    if (g.advanceWidth > advanceWidthMax) advanceWidthMax = g.advanceWidth;
    if (g.numPoints > maxPoints) maxPoints = g.numPoints;
    if (g.numContours > maxContours) maxContours = g.numContours;
    if (g.numContours > 0) {
      if (g.xMin < globalXMin) globalXMin = g.xMin;
      if (g.yMin < globalYMin) globalYMin = g.yMin;
      if (g.xMax > globalXMax) globalXMax = g.xMax;
      if (g.yMax > globalYMax) globalYMax = g.yMax;
      if (g.lsb < minLsb) minLsb = g.lsb;
      const rsb = g.advanceWidth - (g.lsb + (g.xMax - g.xMin));
      if (rsb < minRsb) minRsb = rsb;
      const extent = g.lsb + (g.xMax - g.xMin);
      if (extent > xMaxExtent) xMaxExtent = extent;
    }
  }

  if (!Number.isFinite(globalXMin)) {
    globalXMin = 0;
    globalYMin = 0;
    globalXMax = 500;
    globalYMax = 700;
  }
  if (!Number.isFinite(minLsb)) minLsb = 0;
  if (!Number.isFinite(minRsb)) minRsb = 0;
  if (!Number.isFinite(xMaxExtent)) xMaxExtent = 0;

  // Build glyf + loca
  const locaWriter = new BinaryWriter();
  const glyfChunks: Uint8Array[] = [];
  let glyfOffset = 0;
  for (const g of compiledGlyphs) {
    locaWriter.writeUint32(glyfOffset);
    glyfChunks.push(g.glyfBytes);
    glyfOffset += g.glyfBytes.length;
  }
  locaWriter.writeUint32(glyfOffset);

  const glyfBytes = new Uint8Array(glyfOffset);
  let pos = 0;
  for (const chunk of glyfChunks) {
    glyfBytes.set(chunk, pos);
    pos += chunk.length;
  }
  const locaBytes = locaWriter.toUint8Array();

  // Build cmap
  const cmap = buildCmapTable(compiledGlyphs);

  // Build head (checkSumAdjustment = 0 initially)
  const headWriter = new BinaryWriter();
  headWriter.writeUint16(1);
  headWriter.writeUint16(0);
  headWriter.writeFixed(1); // fontRevision
  headWriter.writeUint32(0); // checkSumAdjustment placeholder
  headWriter.writeUint32(0x5f0f3cf5); // magicNumber
  headWriter.writeUint16(0x000b); // flags
  headWriter.writeUint16(unitsPerEm);
  headWriter.writeUint32(0); headWriter.writeUint32(0); // created
  headWriter.writeUint32(0); headWriter.writeUint32(0); // modified
  headWriter.writeInt16(globalXMin);
  headWriter.writeInt16(globalYMin);
  headWriter.writeInt16(globalXMax);
  headWriter.writeInt16(globalYMax);
  headWriter.writeUint16(0); // macStyle
  headWriter.writeUint16(8); // lowestRecPPEM
  headWriter.writeInt16(2); // fontDirectionHint
  headWriter.writeInt16(1); // indexToLocFormat (long 32-bit offsets)
  headWriter.writeInt16(0); // glyphDataFormat
  const headBytes = headWriter.toUint8Array();

  // Build hhea
  const hheaWriter = new BinaryWriter();
  hheaWriter.writeUint16(1);
  hheaWriter.writeUint16(0);
  hheaWriter.writeInt16(ascender);
  hheaWriter.writeInt16(descender);
  hheaWriter.writeInt16(0); // lineGap
  hheaWriter.writeUint16(advanceWidthMax);
  hheaWriter.writeInt16(minLsb);
  hheaWriter.writeInt16(minRsb);
  hheaWriter.writeInt16(xMaxExtent);
  hheaWriter.writeInt16(1); // caretSlopeRise
  hheaWriter.writeInt16(0); // caretSlopeRun
  hheaWriter.writeInt16(0); // caretOffset
  hheaWriter.writeInt16(0);
  hheaWriter.writeInt16(0);
  hheaWriter.writeInt16(0);
  hheaWriter.writeInt16(0);
  hheaWriter.writeInt16(0); // metricDataFormat
  hheaWriter.writeUint16(compiledGlyphs.length);
  const hheaBytes = hheaWriter.toUint8Array();

  // Build hmtx
  const hmtxWriter = new BinaryWriter();
  for (const g of compiledGlyphs) {
    hmtxWriter.writeUint16(g.advanceWidth);
    hmtxWriter.writeInt16(g.lsb);
  }
  const hmtxBytes = hmtxWriter.toUint8Array();

  // Build maxp (v1.0 TrueType)
  const maxpWriter = new BinaryWriter();
  maxpWriter.writeUint32(0x00010000);
  maxpWriter.writeUint16(compiledGlyphs.length);
  maxpWriter.writeUint16(maxPoints);
  maxpWriter.writeUint16(maxContours);
  maxpWriter.writeUint16(0); // maxCompositePoints
  maxpWriter.writeUint16(0); // maxCompositeContours
  maxpWriter.writeUint16(2); // maxZones
  maxpWriter.writeUint16(0); // maxTwilightPoints
  maxpWriter.writeUint16(0); // maxStorage
  maxpWriter.writeUint16(0); // maxFunctionDefs
  maxpWriter.writeUint16(0); // maxInstructionDefs
  maxpWriter.writeUint16(0); // maxStackElements
  maxpWriter.writeUint16(0); // maxSizeOfInstructions
  maxpWriter.writeUint16(0); // maxComponentElements
  maxpWriter.writeUint16(0); // maxComponentDepth
  const maxpBytes = maxpWriter.toUint8Array();

  // Build OS/2 (version 4)
  const os2Writer = new BinaryWriter();
  os2Writer.writeUint16(4); // version
  os2Writer.writeInt16(Math.round(unitsPerEm * 0.5)); // xAvgCharWidth
  os2Writer.writeUint16(400); // usWeightClass
  os2Writer.writeUint16(5); // usWidthClass
  os2Writer.writeUint16(0); // fsType
  os2Writer.writeInt16(Math.round(unitsPerEm * 0.65)); // ySubscriptXSize
  os2Writer.writeInt16(Math.round(unitsPerEm * 0.7)); // ySubscriptYSize
  os2Writer.writeInt16(0); // ySubscriptXOffset
  os2Writer.writeInt16(Math.round(unitsPerEm * 0.14)); // ySubscriptYOffset
  os2Writer.writeInt16(Math.round(unitsPerEm * 0.65)); // ySuperscriptXSize
  os2Writer.writeInt16(Math.round(unitsPerEm * 0.7)); // ySuperscriptYSize
  os2Writer.writeInt16(0); // ySuperscriptXOffset
  os2Writer.writeInt16(Math.round(unitsPerEm * 0.48)); // ySuperscriptYOffset
  os2Writer.writeInt16(Math.round(unitsPerEm * 0.05)); // yStrikeoutSize
  os2Writer.writeInt16(Math.round(unitsPerEm * 0.25)); // yStrikeoutPosition
  os2Writer.writeInt16(0); // sFamilyClass
  os2Writer.writeBytes(new Uint8Array([2, 0, 0, 0, 0, 0, 0, 0, 0, 0])); // panose
  os2Writer.writeUint32((1 << 0) | (1 << 13)); // ulUnicodeRange1 (Basic Latin + Arabic)
  os2Writer.writeUint32(0);
  os2Writer.writeUint32(0);
  os2Writer.writeUint32(0);
  os2Writer.writeAscii('MMLK'); // achVendID
  os2Writer.writeUint16(0x0040); // fsSelection (REGULAR)
  os2Writer.writeUint16(cmap.firstChar);
  os2Writer.writeUint16(cmap.lastChar);
  os2Writer.writeInt16(ascender); // sTypoAscender
  os2Writer.writeInt16(descender); // sTypoDescender
  os2Writer.writeInt16(0); // sTypoLineGap
  os2Writer.writeUint16(Math.max(0, ascender)); // usWinAscent
  os2Writer.writeUint16(Math.max(0, Math.abs(descender))); // usWinDescent
  os2Writer.writeUint32(1 << 6); // ulCodePageRange1 (Arabic 1256)
  os2Writer.writeUint32(0);
  os2Writer.writeInt16(Math.round(metrics.xHeight)); // sxHeight
  os2Writer.writeInt16(Math.round(metrics.capHeight)); // sCapHeight
  os2Writer.writeUint16(0); // usDefaultChar
  os2Writer.writeUint16(32); // usBreakChar
  os2Writer.writeUint16(0); // usMaxContext
  const os2Bytes = os2Writer.toUint8Array();

  // Build name & post
  const psFamily = sanitizePostScriptName(metrics.familyName, 'MamlukThuluth');
  const psStyle = sanitizePostScriptName(metrics.styleName, 'Regular');
  const psName = `${psFamily}-${psStyle}`;
  const nameBytes = buildNameTable(metrics.familyName, metrics.styleName, psName);
  const postBytes = buildPostTable(compiledGlyphs);

  // Assemble SFNT tables sorted ascending by ASCII tag
  const rawTables: Array<{ tag: string; data: Uint8Array }> = [
    { tag: 'OS/2', data: os2Bytes },
    { tag: 'cmap', data: cmap.bytes },
    { tag: 'glyf', data: glyfBytes },
    { tag: 'head', data: headBytes },
    { tag: 'hhea', data: hheaBytes },
    { tag: 'hmtx', data: hmtxBytes },
    { tag: 'loca', data: locaBytes },
    { tag: 'maxp', data: maxpBytes },
    { tag: 'name', data: nameBytes },
    { tag: 'post', data: postBytes },
  ];

  rawTables.sort((a, b) => (a.tag < b.tag ? -1 : a.tag > b.tag ? 1 : 0));

  const numTables = rawTables.length;
  const maxPow2 = 1 << Math.floor(Math.log2(numTables));
  const searchRange = maxPow2 * 16;
  const entrySelector = Math.floor(Math.log2(numTables));
  const rangeShift = numTables * 16 - searchRange;

  const dirSize = 12 + numTables * 16;
  let totalSize = dirSize;
  const preparedTables = rawTables.map((t) => {
    const padded = padTable4(t.data);
    const offset = totalSize;
    totalSize += padded.length;
    return {
      tag: t.tag,
      rawLength: t.data.length,
      padded,
      offset,
      checksum: calcTableChecksum(padded),
    };
  });

  const out = new Uint8Array(totalSize);
  const view = new DataView(out.buffer);

  // SFNT header
  view.setUint32(0, 0x00010000, false);
  view.setUint16(4, numTables, false);
  view.setUint16(6, searchRange, false);
  view.setUint16(8, entrySelector, false);
  view.setUint16(10, rangeShift, false);

  let headOffsetInFile = 0;
  for (let i = 0; i < preparedTables.length; i++) {
    const t = preparedTables[i];
    const recOff = 12 + i * 16;
    for (let c = 0; c < 4; c++) {
      out[recOff + c] = t.tag.charCodeAt(c);
    }
    view.setUint32(recOff + 4, t.checksum, false);
    view.setUint32(recOff + 8, t.offset, false);
    view.setUint32(recOff + 12, t.rawLength, false);

    out.set(t.padded, t.offset);
    if (t.tag === 'head') {
      headOffsetInFile = t.offset;
    }
  }

  // Whole-font checksum and head.checkSumAdjustment
  const totalChecksum = calcTableChecksum(out);
  const checkSumAdjustment = (0xb1b0afba - totalChecksum) >>> 0;
  view.setUint32(headOffsetInFile + 8, checkSumAdjustment, false);

  return out;
}
