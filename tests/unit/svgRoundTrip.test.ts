import { describe, expect, it } from 'vitest';
import { createEmptyGlyph } from '../../src/data/arabicCatalog';
import { contourBounds } from '../../src/geometry';
import { exportGlyphToSvg, parseSvgToContours } from '../../src/io';
import type { FontMetrics } from '../../src/types/project';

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

function readPublicAsset(relativePath: string): string {
  const proc = (
    globalThis as unknown as {
      process?: {
        getBuiltinModule?: (id: string) => {
          readFileSync: (path: URL, encoding: 'utf8') => string;
        };
      };
    }
  ).process;
  const fsMod = proc?.getBuiltinModule?.('node:fs');
  if (!fsMod) {
    throw new Error('Node fs builtin module unavailable in test environment');
  }
  return fsMod.readFileSync(new URL(`../../public/${relativePath}`, import.meta.url), 'utf8');
}

describe('Pure-TS SVG Importer (Node, zero DOMParser)', () => {
  const letterCases: Array<{ file: string; expectNuqat: number }> = [
    { file: 'references/letters/01_alif.svg', expectNuqat: 0 },
    { file: 'references/letters/02_baa.svg', expectNuqat: 1 },
    { file: 'references/letters/03_taa.svg', expectNuqat: 2 },
    { file: 'references/letters/04_thaa.svg', expectNuqat: 3 },
    { file: 'references/letters/05_jeem.svg', expectNuqat: 1 },
    { file: 'references/letters/06_haa.svg', expectNuqat: 0 },
    { file: 'references/letters/07_khaa.svg', expectNuqat: 1 },
    { file: 'references/letters/08_dal.svg', expectNuqat: 0 },
    { file: 'references/letters/09_thal.svg', expectNuqat: 1 },
    { file: 'references/letters/10_raa.svg', expectNuqat: 0 },
    { file: 'references/letters/11_zay.svg', expectNuqat: 1 },
  ];

  it.each(letterCases)(
    'parses standalone Atabeg SVG $file cleanly without DOMParser',
    ({ file, expectNuqat }) => {
      expect(typeof (globalThis as { DOMParser?: unknown }).DOMParser).toBe('undefined');

      const svgText = readPublicAsset(file);
      const parsed = parseSvgToContours(svgText, TEST_METRICS);

      expect(parsed.viewBox).toEqual({ x: 0, y: 0, width: 320, height: 320 });
      expect(parsed.letterforms.length).toBeGreaterThanOrEqual(1);
      expect(parsed.nuqat.length).toBe(expectNuqat);

      for (const contour of [...parsed.letterforms, ...parsed.nuqat]) {
        expect(contour.nodes.length).toBeGreaterThanOrEqual(3);
        const bounds = contourBounds(contour)!;
        expect(bounds.minX).toBeGreaterThanOrEqual(-50);
        expect(bounds.maxX).toBeLessThanOrEqual(1050);
        expect(bounds.minY).toBeGreaterThanOrEqual(-250);
        expect(bounds.maxY).toBeLessThanOrEqual(850);
      }
    },
  );

  it('parses multi-subpath refined inscription SVG and nested-transform potrace inscription SVG', () => {
    const refinedSvg = readPublicAsset(
      'references/inscriptions/red_combined_lahu_to_tijara_refined.svg',
    );
    const refined = parseSvgToContours(refinedSvg, TEST_METRICS);
    expect(refined.letterforms.length).toBeGreaterThan(10);
    expect(refined.nuqat.length).toBeGreaterThan(5);

    const potraceSvg = readPublicAsset(
      'references/inscriptions/verse_fi_buyut_to_yusabbih.svg',
    );
    const potrace = parseSvgToContours(potraceSvg, TEST_METRICS);
    expect(potrace.letterforms.length).toBeGreaterThan(10);
    // Verify transform="translate(...) scale(0.1,-0.1)" + relative lowercase coordinates flattened into finite font coords
    for (const c of potrace.letterforms) {
      for (const n of c.nodes) {
        expect(Number.isFinite(n.x)).toBe(true);
        expect(Number.isFinite(n.y)).toBe(true);
      }
    }
  });

  it('handles missing viewBox fallbacks and basic SVG shapes (rect, circle, polygon)', () => {
    // 1. Missing viewBox with width/height px attributes
    const noViewBoxWithDims = `
      <svg xmlns="http://www.w3.org/2000/svg" width="200px" height="200px">
        <g id="thuluth-letterforms">
          <rect x="20" y="20" width="160" height="160"/>
          <circle cx="100" cy="100" r="30"/>
        </g>
        <g id="nuqat-diamonds">
          <polygon points="100,10 115,25 100,40 85,25"/>
        </g>
      </svg>
    `;
    const parsedDims = parseSvgToContours(noViewBoxWithDims, TEST_METRICS);
    expect(parsedDims.viewBox).toEqual({ x: 0, y: 0, width: 200, height: 200 });
    expect(parsedDims.letterforms).toHaveLength(2);
    expect(parsedDims.nuqat).toHaveLength(1);

    // 2. Missing both viewBox and width/height -> falls back to path bbox
    const noViewBoxNoDims = `
      <svg xmlns="http://www.w3.org/2000/svg">
        <path d="M 50 50 L 250 50 L 250 250 L 50 250 Z"/>
      </svg>
    `;
    const parsedBBox = parseSvgToContours(noViewBoxNoDims, TEST_METRICS);
    expect(parsedBBox.viewBox).toEqual({ x: 50, y: 50, width: 200, height: 200 });
    expect(parsedBBox.letterforms).toHaveLength(1);
    const bounds = contourBounds(parsedBBox.letterforms[0])!;
    expect(bounds.minX).toBeCloseTo(0, 3);
    expect(bounds.maxX).toBeCloseTo(1000, 3);
    expect(bounds.minY).toBeCloseTo(-200, 3);
    expect(bounds.maxY).toBeCloseTo(800, 3);
  });
});

describe('Flattened 1x SVG Exporter & 1:1 Round-Trip', () => {
  it('emits valid flattened 1x SVG without transforms or forbidden tags and preserves negative-X swashes on re-import', () => {
    const glyph = createEmptyGlyph({
      id: 'teh-swash',
      nameAr: 'تاء ممدودة',
      char: 'ت',
      unicode: 0x062a,
      advanceWidth: 680,
    });

    // Swash extending into negative X (fontX = -120)
    glyph.layers.letterforms.contours = [
      {
        id: 'body',
        closed: true,
        nodes: [
          { id: 'n0', x: -120, y: 120, type: 'corner', inHandle: null, outHandle: { x: -80, y: 40 } },
          { id: 'n1', x: 180, y: 0, type: 'smooth', inHandle: { x: 40, y: 0 }, outHandle: { x: 340, y: 0 } },
          { id: 'n2', x: 540, y: 220, type: 'corner', inHandle: { x: 520, y: 80 }, outHandle: null },
          { id: 'n3', x: 460, y: 250, type: 'corner', inHandle: null, outHandle: { x: 300, y: 100 } },
        ],
      },
    ];
    glyph.layers.nuqat.contours = [
      {
        id: 'dot1',
        closed: true,
        nodes: [
          { id: 'd0', x: 200, y: 360, type: 'corner', inHandle: null, outHandle: null },
          { id: 'd1', x: 222, y: 338, type: 'corner', inHandle: null, outHandle: null },
          { id: 'd2', x: 200, y: 316, type: 'corner', inHandle: null, outHandle: null },
          { id: 'd3', x: 178, y: 338, type: 'corner', inHandle: null, outHandle: null },
        ],
      },
    ];

    const svg = exportGlyphToSvg(glyph, TEST_METRICS);

    // Epigraphy & flattening rules
    expect(svg).toContain('<?xml version="1.0" encoding="UTF-8"?>');
    expect(svg).toContain('<g id="thuluth-letterforms"');
    expect(svg).toContain('<g id="nuqat-diamonds"');
    expect(svg).not.toMatch(/transform\s*=/i);
    expect(svg).not.toMatch(/<(text|tspan|font|image|script)\b/i);

    // Extract all path d strings and verify only M, L, C, Z commands appear
    const dMatches = [...svg.matchAll(/\bd="([^"]+)"/g)].map((m) => m[1]);
    expect(dMatches.length).toBeGreaterThanOrEqual(2);
    for (const d of dMatches) {
      const cmds = d.match(/[a-zA-Z]/g) ?? [];
      expect(cmds.length).toBeGreaterThan(0);
      for (const cmd of cmds) {
        expect(['M', 'L', 'C', 'Z']).toContain(cmd);
      }
    }

    // Re-import must preserve negative-X coordinate exact 1:1
    const reimported = parseSvgToContours(svg, TEST_METRICS);
    expect(reimported.viewBox.x).toBeLessThanOrEqual(-120);
    expect(reimported.viewBox.height).toBe(TEST_METRICS.unitsPerEm);
    expect(reimported.letterforms).toHaveLength(1);
    expect(reimported.nuqat).toHaveLength(1);

    const bounds = contourBounds(reimported.letterforms[0])!;
    expect(bounds.minX).toBeCloseTo(-120, 1);
    expect(bounds.maxX).toBeCloseTo(540, 1);
    expect(bounds.minY).toBeCloseTo(0, 1);
    expect(bounds.maxY).toBeCloseTo(250, 1);
  });
});
