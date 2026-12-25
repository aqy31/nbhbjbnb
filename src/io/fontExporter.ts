import { Font, Glyph as OtGlyph, Path as OtPath } from 'opentype.js';
import { compress } from 'woff2-encoder';
import type { AqyProject, Contour, Glyph } from '../types/project';
import { buildTtfBuffer, normalizeContoursForFont, sanitizePostScriptName } from './ttfWriter';

function contoursToOpentypePath(contours: Contour[]): OtPath {
  const path = new OtPath();
  for (const contour of contours) {
    const { nodes } = contour;
    if (nodes.length < 2) continue;
    if (nodes.length === 2) {
      const hasCurves = nodes.some((n) => n.inHandle !== null || n.outHandle !== null);
      if (!contour.closed || !hasCurves) continue;
    }

    path.moveTo(Math.round(nodes[0].x), Math.round(nodes[0].y));
    for (let i = 0; i < nodes.length; i++) {
      const curr = nodes[i];
      const next = nodes[(i + 1) % nodes.length];
      const nx = Math.round(next.x);
      const ny = Math.round(next.y);

      if (!curr.outHandle && !next.inHandle) {
        path.lineTo(nx, ny);
      } else {
        const c1 = curr.outHandle ?? curr;
        const c2 = next.inHandle ?? next;
        path.bezierCurveTo(
          Math.round(c1.x),
          Math.round(c1.y),
          Math.round(c2.x),
          Math.round(c2.y),
          nx,
          ny,
        );
      }
    }
    path.closePath();
  }
  return path;
}

function buildNotdefOtGlyph(): OtGlyph {
  const outer: Contour = {
    id: 'notdef_outer',
    closed: true,
    nodes: [
      { id: 'o0', x: 50, y: 0, type: 'corner', inHandle: null, outHandle: null },
      { id: 'o1', x: 50, y: 700, type: 'corner', inHandle: null, outHandle: null },
      { id: 'o2', x: 450, y: 700, type: 'corner', inHandle: null, outHandle: null },
      { id: 'o3', x: 450, y: 0, type: 'corner', inHandle: null, outHandle: null },
    ],
  };
  const hole: Contour = {
    id: 'notdef_hole',
    closed: true,
    nodes: [
      { id: 'h0', x: 100, y: 50, type: 'corner', inHandle: null, outHandle: null },
      { id: 'h1', x: 400, y: 50, type: 'corner', inHandle: null, outHandle: null },
      { id: 'h2', x: 400, y: 650, type: 'corner', inHandle: null, outHandle: null },
      { id: 'h3', x: 100, y: 650, type: 'corner', inHandle: null, outHandle: null },
    ],
  };
  const normalized = normalizeContoursForFont([outer, hole], 'otf');
  return new OtGlyph({
    name: '.notdef',
    unicode: 0,
    advanceWidth: 500,
    path: contoursToOpentypePath(normalized),
  });
}

function glyphToOtGlyph(
  glyph: Glyph,
  usedNames: Set<string>,
  usedUnicodes: Set<number>,
): OtGlyph {
  const combined = [
    ...glyph.layers.letterforms.contours,
    ...glyph.layers.nuqat.contours,
  ];
  const normalized = normalizeContoursForFont(combined, 'otf');
  const path = contoursToOpentypePath(normalized);

  let baseName = sanitizePostScriptName(glyph.id, 'glyph');
  if (baseName === '.notdef') baseName = 'glyph_notdef';
  let name = baseName;
  let suffix = 2;
  while (usedNames.has(name)) {
    name = `${baseName}_${suffix++}`;
  }
  usedNames.add(name);

  let unicode: number | undefined;
  if (glyph.unicode !== null && glyph.unicode > 0 && !usedUnicodes.has(glyph.unicode)) {
    unicode = glyph.unicode;
    usedUnicodes.add(glyph.unicode);
  }

  return new OtGlyph({
    name,
    unicode,
    advanceWidth: Math.max(0, Math.round(glyph.advanceWidth)),
    path,
  });
}

export function exportProjectToTtf(project: AqyProject): Uint8Array {
  return buildTtfBuffer(project);
}

export function exportProjectToOtf(project: AqyProject): Uint8Array {
  const { metrics } = project;
  const asciiFamily = sanitizePostScriptName(metrics.familyName, 'MamlukThuluth');
  const asciiStyle = sanitizePostScriptName(metrics.styleName, 'Regular');
  const postScriptName = `${asciiFamily}-${asciiStyle}`;

  const usedNames = new Set<string>(['.notdef']);
  const usedUnicodes = new Set<number>();
  const otGlyphs: OtGlyph[] = [buildNotdefOtGlyph()];

  const seenIds = new Set<string>();
  const orderedIds = [...project.glyphOrder, ...Object.keys(project.glyphs)];

  for (const id of orderedIds) {
    if (seenIds.has(id)) continue;
    seenIds.add(id);
    const glyph = project.glyphs[id];
    if (!glyph) continue;
    otGlyphs.push(glyphToOtGlyph(glyph, usedNames, usedUnicodes));
  }

  const font = new Font({
    familyName: asciiFamily,
    styleName: asciiStyle,
    fullName: `${asciiFamily} ${asciiStyle}`,
    postScriptName,
    unitsPerEm: Math.max(16, Math.round(metrics.unitsPerEm)),
    ascender: Math.round(metrics.ascender),
    descender: Math.round(metrics.descender),
    glyphs: otGlyphs,
  });

  return new Uint8Array(font.toArrayBuffer());
}

export async function exportProjectToWoff2(project: AqyProject): Promise<Uint8Array> {
  const ttf = buildTtfBuffer(project);
  return compress(ttf);
}
