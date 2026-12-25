import { parse } from 'opentype.js';
import type { Glyph as OtGlyph, PathCommand } from 'opentype.js';
import { decompress } from 'woff2-encoder';
import { createEmptyGlyph } from '../data/arabicCatalog';
import type { AqyProject, Contour, Glyph, NodePoint, PointType, Vec2 } from '../types/project';

export interface FontImportResult {
  importedCount: number;
  glyphs: Record<string, Glyph>;
  glyphOrder: string[];
  warnings: string[];
}

export interface FontImportOptions {
  maxExtraGlyphs?: number;
}

const DEFAULT_MAX_EXTRA_GLYPHS = 256;

let fontImportIdCounter = 1;
function nextImportId(prefix: string): string {
  fontImportIdCounter += 1;
  return `${prefix}_${fontImportIdCounter.toString(36)}`;
}

function isArabicCodepoint(cp: number): boolean {
  return (
    (cp >= 0x0600 && cp <= 0x06ff) ||
    (cp >= 0x0750 && cp <= 0x077f) ||
    (cp >= 0x08a0 && cp <= 0x08ff) ||
    (cp >= 0xfb50 && cp <= 0xfdff) ||
    (cp >= 0xfe70 && cp <= 0xfeff)
  );
}

function isBasicPunctuationOrAscii(cp: number): boolean {
  return (
    (cp >= 0x0020 && cp <= 0x007e) ||
    cp === 0x060c ||
    cp === 0x061b ||
    cp === 0x061f ||
    cp === 0x0640
  );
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

function finalizeContour(nodes: NodePoint[], closed: boolean): Contour | null {
  if (nodes.length < 2) return null;
  const cleaned = [...nodes];
  if (closed && cleaned.length > 1) {
    const first = cleaned[0];
    const last = cleaned[cleaned.length - 1];
    if (Math.hypot(first.x - last.x, first.y - last.y) <= 0.5) {
      if (last.inHandle && !first.inHandle) {
        first.inHandle = last.inHandle;
      }
      cleaned.pop();
    }
  }
  if (cleaned.length < 2) return null;
  for (const node of cleaned) {
    node.type = inferPointType(node, node.inHandle, node.outHandle);
  }
  return {
    id: nextImportId('imp_c'),
    closed,
    nodes: cleaned,
  };
}

function pathCommandsToContours(commands: PathCommand[], scale: number): Contour[] {
  const contours: Contour[] = [];
  let nodes: NodePoint[] = [];
  let curX = 0;
  let curY = 0;

  const flush = (closed: boolean) => {
    const contour = finalizeContour(nodes, closed);
    if (contour) contours.push(contour);
    nodes = [];
  };

  for (const cmd of commands) {
    if (cmd.type === 'M') {
      if (nodes.length > 0) {
        flush(false);
      }
      curX = cmd.x * scale;
      curY = cmd.y * scale;
      nodes.push({
        id: nextImportId('imp_n'),
        x: curX,
        y: curY,
        type: 'corner',
        inHandle: null,
        outHandle: null,
      });
    } else if (cmd.type === 'L') {
      if (nodes.length === 0) continue;
      curX = cmd.x * scale;
      curY = cmd.y * scale;
      nodes.push({
        id: nextImportId('imp_n'),
        x: curX,
        y: curY,
        type: 'corner',
        inHandle: null,
        outHandle: null,
      });
    } else if (cmd.type === 'C') {
      if (nodes.length === 0) continue;
      const prev = nodes[nodes.length - 1];
      prev.outHandle = { x: cmd.x1 * scale, y: cmd.y1 * scale };
      curX = cmd.x * scale;
      curY = cmd.y * scale;
      nodes.push({
        id: nextImportId('imp_n'),
        x: curX,
        y: curY,
        type: 'corner',
        inHandle: { x: cmd.x2 * scale, y: cmd.y2 * scale },
        outHandle: null,
      });
    } else if (cmd.type === 'Q') {
      if (nodes.length === 0) continue;
      const prev = nodes[nodes.length - 1];
      const qx = cmd.x1 * scale;
      const qy = cmd.y1 * scale;
      const ex = cmd.x * scale;
      const ey = cmd.y * scale;

      const c1: Vec2 = {
        x: curX + (2 / 3) * (qx - curX),
        y: curY + (2 / 3) * (qy - curY),
      };
      const c2: Vec2 = {
        x: ex + (2 / 3) * (qx - ex),
        y: ey + (2 / 3) * (qy - ey),
      };

      prev.outHandle = c1;
      curX = ex;
      curY = ey;
      nodes.push({
        id: nextImportId('imp_n'),
        x: curX,
        y: curY,
        type: 'corner',
        inHandle: c2,
        outHandle: null,
      });
    } else if (cmd.type === 'Z') {
      if (nodes.length > 0) {
        flush(true);
      }
    }
  }

  if (nodes.length > 0) {
    flush(false);
  }

  return contours;
}

function isWoff2Buffer(bytes: Uint8Array, filename: string): boolean {
  if (filename.toLowerCase().endsWith('.woff2')) return true;
  return (
    bytes.length >= 4 &&
    bytes[0] === 0x77 &&
    bytes[1] === 0x4f &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x32
  );
}

function toExactArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

export async function importFontBuffer(
  buffer: ArrayBuffer,
  filename: string,
  targetProject: AqyProject,
  options?: FontImportOptions,
): Promise<FontImportResult> {
  const maxExtraGlyphs = options?.maxExtraGlyphs ?? DEFAULT_MAX_EXTRA_GLYPHS;
  const warnings: string[] = [];

  const rawBytes = new Uint8Array(buffer);
  let sfntBuffer: ArrayBuffer;

  if (isWoff2Buffer(rawBytes, filename)) {
    try {
      const decompressed = await decompress(rawBytes);
      sfntBuffer = toExactArrayBuffer(decompressed);
    } catch (err) {
      throw new Error(
        `تعذر فك ضغط ملف WOFF2 «${filename}»: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  } else {
    sfntBuffer = buffer;
  }

  let font;
  try {
    font = parse(sfntBuffer);
  } catch (err) {
    throw new Error(
      `تعذر قراءة ملف الخط «${filename}»: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  const sourceUpM = font.unitsPerEm && font.unitsPerEm > 0 ? font.unitsPerEm : 1000;
  const scale = targetProject.metrics.unitsPerEm / sourceUpM;

  // Clone target glyphs & glyphOrder without mutating input
  const nextGlyphs: Record<string, Glyph> = {};
  for (const id of Object.keys(targetProject.glyphs)) {
    const g = targetProject.glyphs[id];
    nextGlyphs[id] = {
      ...g,
      layers: {
        letterforms: { ...g.layers.letterforms, contours: [...g.layers.letterforms.contours] },
        nuqat: { ...g.layers.nuqat, contours: [...g.layers.nuqat.contours] },
      },
      guides: [...g.guides],
      ghostLayers: [...g.ghostLayers],
    };
  }
  const nextOrder = [...targetProject.glyphOrder];

  const unicodeToStarterId = new Map<number, string>();
  for (const id of nextOrder) {
    const g = nextGlyphs[id];
    if (g && g.unicode !== null && g.unicode > 0 && !unicodeToStarterId.has(g.unicode)) {
      unicodeToStarterId.set(g.unicode, id);
    }
  }

  interface CandidateGlyph {
    otGlyph: OtGlyph;
    unicode: number | null;
    contours: Contour[];
    advanceWidth: number;
    lsb: number;
    priority: number;
  }

  const starterMatchedIds = new Set<string>();
  const extraCandidates: CandidateGlyph[] = [];
  let importedCount = 0;

  const numGlyphs = font.glyphs.length;
  for (let i = 0; i < numGlyphs; i++) {
    const otGlyph = font.glyphs.get(i);
    if (!otGlyph) continue;

    const unicodes: number[] = [];
    if (typeof otGlyph.unicode === 'number' && otGlyph.unicode > 0) {
      unicodes.push(otGlyph.unicode);
    }
    if (Array.isArray(otGlyph.unicodes)) {
      for (const u of otGlyph.unicodes) {
        if (typeof u === 'number' && u > 0 && !unicodes.includes(u)) {
          unicodes.push(u);
        }
      }
    }

    const primaryUnicode = unicodes.length > 0 ? unicodes[0] : null;
    const contours = pathCommandsToContours(otGlyph.path?.commands ?? [], scale);
    const advanceWidth = Math.round((otGlyph.advanceWidth ?? 700) * scale);
    const lsb = Math.round((otGlyph.leftSideBearing ?? 40) * scale);

    // Match against existing project glyphs by unicode or exact glyph id
    let matchedId: string | undefined;
    for (const u of unicodes) {
      const candidateId = unicodeToStarterId.get(u);
      if (candidateId) {
        matchedId = candidateId;
        break;
      }
    }
    if (!matchedId && otGlyph.name && otGlyph.name !== '.notdef' && nextGlyphs[otGlyph.name]) {
      matchedId = otGlyph.name;
    }

    if (matchedId && !starterMatchedIds.has(matchedId)) {
      starterMatchedIds.add(matchedId);
      const existing = nextGlyphs[matchedId];
      if (contours.length > 0) {
        nextGlyphs[matchedId] = {
          ...existing,
          advanceWidth: advanceWidth > 0 ? advanceWidth : existing.advanceWidth,
          leftSideBearing: lsb,
          layers: {
            ...existing.layers,
            letterforms: {
              ...existing.layers.letterforms,
              contours,
            },
            nuqat: {
              ...existing.layers.nuqat,
              contours: [],
            },
          },
          updatedAt: new Date().toISOString(),
        };
        importedCount += 1;
      }
      continue;
    }

    if (contours.length === 0 && primaryUnicode !== 0x0020) {
      continue;
    }

    const isNotdef = otGlyph.name === '.notdef' || i === 0;
    let priority = 3; // unmapped / other scripts
    if (primaryUnicode !== null && isArabicCodepoint(primaryUnicode)) {
      priority = 0;
    } else if (isNotdef || (primaryUnicode !== null && isBasicPunctuationOrAscii(primaryUnicode))) {
      priority = 1;
    }

    extraCandidates.push({
      otGlyph,
      unicode: primaryUnicode,
      contours,
      advanceWidth,
      lsb,
      priority,
    });
  }

  // Sort extra glyphs by priority (Arabic first, then .notdef & punctuation, then others)
  extraCandidates.sort((a, b) => a.priority - b.priority);

  const acceptedExtras = extraCandidates.slice(0, maxExtraGlyphs);
  const skippedExtras = extraCandidates.length - acceptedExtras.length;
  if (skippedExtras > 0) {
    warnings.push(
      `تم استيراد أول ${maxExtraGlyphs} محرفاً إضافياً فقط (مع أولوية المحارف العربية) حفاظاً على الأداء ومساحة التخزين — تم تخطي ${skippedExtras} محرفاً.`,
    );
  }

  for (const cand of acceptedExtras) {
    const rawName = cand.otGlyph.name || (cand.unicode ? `uni${cand.unicode.toString(16).toUpperCase()}` : 'glyph');
    let id = rawName === '.notdef' ? 'font-notdef' : rawName.replace(/[^\w.-]/g, '_');
    if (!id) id = nextImportId('imp_g');
    let uniqueId = id;
    let suffix = 2;
    while (nextGlyphs[uniqueId]) {
      uniqueId = `${id}_${suffix++}`;
    }

    const charStr = cand.unicode && cand.unicode > 0 ? String.fromCodePoint(cand.unicode) : '';
    const displayName =
      rawName === '.notdef'
        ? '.notdef (محرف بديل)'
        : charStr
          ? `${charStr} (${rawName})`
          : rawName;

    const newGlyph = createEmptyGlyph({
      id: uniqueId,
      nameAr: displayName,
      char: charStr || '□',
      unicode: cand.unicode,
      position: 'isolated',
      advanceWidth: cand.advanceWidth > 0 ? cand.advanceWidth : 700,
    });
    newGlyph.leftSideBearing = cand.lsb;
    newGlyph.layers.letterforms.contours = cand.contours;

    nextGlyphs[uniqueId] = newGlyph;
    nextOrder.push(uniqueId);
    if (cand.contours.length > 0) {
      importedCount += 1;
    }
  }

  return {
    importedCount,
    glyphs: nextGlyphs,
    glyphOrder: nextOrder,
    warnings,
  };
}
