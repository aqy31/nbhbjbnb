import type { Contour, FontMetrics, Glyph, GlyphRunItem, Vec2 } from '../types/project';

function fmt(n: number): string {
  const rounded = Math.round(n * 100) / 100;
  return Object.is(rounded, -0) ? '0' : rounded.toFixed(2).replace(/\.00$/, '').replace(/(\.\d)0$/, '$1');
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function evalCubic(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const mt = 1 - t;
  return mt * mt * mt * p0 + 3 * mt * mt * t * p1 + 3 * mt * t * t * p2 + t * t * t * p3;
}

function cubicExtrema1D(p0: number, p1: number, p2: number, p3: number): number[] {
  const a = 3 * (-p0 + 3 * p1 - 3 * p2 + p3);
  const b = 6 * (p0 - 2 * p1 + p2);
  const c = 3 * (p1 - p0);
  const ts: number[] = [];

  if (Math.abs(a) < 1e-9) {
    if (Math.abs(b) > 1e-9) {
      const t = -c / b;
      if (t > 0 && t < 1) ts.push(t);
    }
    return ts;
  }

  const disc = b * b - 4 * a * c;
  if (disc < 0) return ts;
  const sqrtDisc = Math.sqrt(disc);
  const t1 = (-b + sqrtDisc) / (2 * a);
  const t2 = (-b - sqrtDisc) / (2 * a);
  if (t1 > 0 && t1 < 1) ts.push(t1);
  if (t2 > 0 && t2 < 1 && Math.abs(t2 - t1) > 1e-9) ts.push(t2);
  return ts;
}

function getContoursHorizontalBounds(contours: Contour[]): { minX: number; maxX: number } {
  let minX = Infinity;
  let maxX = -Infinity;

  const includeX = (x: number) => {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
  };

  for (const contour of contours) {
    const { nodes, closed } = contour;
    if (nodes.length === 0) continue;
    for (const n of nodes) {
      includeX(n.x);
    }
    const segCount = closed ? nodes.length : nodes.length - 1;
    for (let i = 0; i < segCount; i++) {
      const p0 = nodes[i];
      const p3 = nodes[(i + 1) % nodes.length];
      if (!p0.outHandle && !p3.inHandle) continue;
      const p1x = p0.outHandle?.x ?? p0.x;
      const p2x = p3.inHandle?.x ?? p3.x;
      for (const t of cubicExtrema1D(p0.x, p1x, p2x, p3.x)) {
        includeX(evalCubic(p0.x, p1x, p2x, p3.x, t));
      }
    }
  }

  return { minX, maxX };
}

function contourToSvgSubpath(
  contour: Contour,
  metrics: FontMetrics,
  offsetX = 0,
): string {
  const { nodes, closed } = contour;
  if (nodes.length < 2) return '';

  const toSvg = (pt: Vec2): Vec2 => ({
    x: pt.x + offsetX,
    y: metrics.ascender - pt.y,
  });

  const first = toSvg(nodes[0]);
  const parts: string[] = [`M ${fmt(first.x)} ${fmt(first.y)}`];

  const segCount = closed ? nodes.length : nodes.length - 1;
  for (let i = 0; i < segCount; i++) {
    const curr = nodes[i];
    const next = nodes[(i + 1) % nodes.length];
    const nextSvg = toSvg(next);

    if (!curr.outHandle && !next.inHandle) {
      parts.push(`L ${fmt(nextSvg.x)} ${fmt(nextSvg.y)}`);
    } else {
      const c1 = toSvg(curr.outHandle ?? curr);
      const c2 = toSvg(next.inHandle ?? next);
      parts.push(
        `C ${fmt(c1.x)} ${fmt(c1.y)} ${fmt(c2.x)} ${fmt(c2.y)} ${fmt(nextSvg.x)} ${fmt(nextSvg.y)}`,
      );
    }
  }

  if (closed) {
    parts.push('Z');
  }

  return parts.join(' ');
}

function contoursToCompoundPathData(
  contours: Contour[],
  metrics: FontMetrics,
  offsetX = 0,
): string {
  return contours
    .map((c) => contourToSvgSubpath(c, metrics, offsetX))
    .filter((d) => d.length > 0)
    .join(' ');
}

export function exportGlyphToSvg(glyph: Glyph, metrics: FontMetrics): string {
  const allContours = [
    ...glyph.layers.letterforms.contours,
    ...glyph.layers.nuqat.contours,
  ];
  const { minX, maxX } = getContoursHorizontalBounds(allContours);

  const bboxMinX = Number.isFinite(minX) ? Math.min(0, Math.floor(minX)) : 0;
  const exportMaxX = Number.isFinite(maxX)
    ? Math.max(glyph.advanceWidth, Math.ceil(maxX))
    : Math.max(1, glyph.advanceWidth);
  const exportWidth = Math.max(1, exportMaxX - bboxMinX);
  const exportHeight = Math.max(1, metrics.unitsPerEm);

  const letterPath = contoursToCompoundPathData(glyph.layers.letterforms.contours, metrics);
  const nuqatPaths = glyph.layers.nuqat.contours
    .map((c) => contourToSvgSubpath(c, metrics))
    .filter((d) => d.length > 0);

  const lines: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${fmt(bboxMinX)} 0 ${fmt(exportWidth)} ${fmt(exportHeight)}" width="${fmt(exportWidth)}" height="${fmt(exportHeight)}" role="img" aria-label="${escapeXml(glyph.nameAr)}">`,
    `  <title>${escapeXml(glyph.nameAr)}</title>`,
    '  <g id="thuluth-letterforms" fill="#1A1612" fill-rule="evenodd">',
  ];

  if (letterPath) {
    lines.push(`    <path d="${letterPath}"/>`);
  }
  lines.push('  </g>');
  lines.push('  <g id="nuqat-diamonds" fill="#1A1612">');
  for (const d of nuqatPaths) {
    lines.push(`    <path d="${d}"/>`);
  }
  lines.push('  </g>');
  lines.push('</svg>');

  return lines.join('\n');
}

export function exportPreviewRunsToSvg(runs: GlyphRunItem[], metrics: FontMetrics): string {
  let minX = 0;
  let maxX = 1;

  const letterSubpaths: string[] = [];
  const nuqatSubpaths: string[] = [];

  for (const run of runs) {
    const slotLeft = run.cursorX;
    const slotRight = run.cursorX + run.advanceWidth;
    if (slotLeft < minX) minX = Math.floor(slotLeft);
    if (slotRight > maxX) maxX = Math.ceil(slotRight);

    if (!run.glyph || run.isPlaceholder) continue;

    const bounds = getContoursHorizontalBounds([
      ...run.glyph.layers.letterforms.contours,
      ...run.glyph.layers.nuqat.contours,
    ]);
    if (Number.isFinite(bounds.minX)) {
      minX = Math.min(minX, Math.floor(bounds.minX + run.cursorX));
    }
    if (Number.isFinite(bounds.maxX)) {
      maxX = Math.max(maxX, Math.ceil(bounds.maxX + run.cursorX));
    }

    const lp = contoursToCompoundPathData(run.glyph.layers.letterforms.contours, metrics, run.cursorX);
    if (lp) letterSubpaths.push(lp);

    for (const nuqta of run.glyph.layers.nuqat.contours) {
      const np = contourToSvgSubpath(nuqta, metrics, run.cursorX);
      if (np) nuqatSubpaths.push(np);
    }
  }

  const exportWidth = Math.max(1, maxX - minX);
  const exportHeight = Math.max(1, metrics.unitsPerEm);

  const lines: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${fmt(minX)} 0 ${fmt(exportWidth)} ${fmt(exportHeight)}" width="${fmt(exportWidth)}" height="${fmt(exportHeight)}" role="img" aria-label="معاينة الخط العربي">`,
    '  <title>معاينة الخط العربي</title>',
    '  <g id="thuluth-letterforms" fill="#1A1612" fill-rule="evenodd">',
  ];

  if (letterSubpaths.length > 0) {
    lines.push(`    <path d="${letterSubpaths.join(' ')}"/>`);
  }
  lines.push('  </g>');
  lines.push('  <g id="nuqat-diamonds" fill="#1A1612">');
  for (const d of nuqatSubpaths) {
    lines.push(`    <path d="${d}"/>`);
  }
  lines.push('  </g>');
  lines.push('</svg>');

  return lines.join('\n');
}
