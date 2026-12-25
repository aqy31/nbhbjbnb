import { parse } from 'opentype.js';
import { describe, expect, it } from 'vitest';
import { decompress } from 'woff2-encoder';
import { resolveArabicTextToGlyphRuns } from '../../src/data/arabicCatalog';
import {
  buildTtfBuffer,
  computePolygonSignedArea,
  exportGlyphToSvg,
  exportProjectToOtf,
  exportProjectToTtf,
  exportProjectToWoff2,
  importFontBuffer,
  normalizeContoursForFont,
  parseAqyJson,
  parseSvgToContours,
  serializeAqyProject,
} from '../../src/io';
import {
  createDefaultProject,
  ProjectStore,
  saveProjectToStorage,
} from '../../src/state/projectStore';
import type { Contour, Vec2 } from '../../src/types/project';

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

function contourToPoly(contour: Contour): Vec2[] {
  return contour.nodes.map((n) => ({ x: n.x, y: n.y }));
}

function makeRectContour(id: string, x0: number, y0: number, x1: number, y1: number, ccw = true): Contour {
  const pts: Vec2[] = ccw
    ? [
        { x: x0, y: y0 },
        { x: x1, y: y0 },
        { x: x1, y: y1 },
        { x: x0, y: y1 },
      ]
    : [
        { x: x0, y: y0 },
        { x: x0, y: y1 },
        { x: x1, y: y1 },
        { x: x1, y: y0 },
      ];
  return {
    id,
    closed: true,
    nodes: pts.map((p, idx) => ({
      id: `${id}_${idx}`,
      x: p.x,
      y: p.y,
      type: 'corner',
      inHandle: null,
      outHandle: null,
    })),
  };
}

describe('.aqy Project Format & localStorage Quota Guard', () => {
  it('round-trips full .aqy project identically (glyphs, layers, metrics, guides, ghostLayers)', () => {
    const project = createDefaultProject();
    project.nameAr = 'اختبار مشروع مملوكي';
    project.globalGuides.push({
      id: 'g_custom',
      labelAr: 'دليل ٦٠°',
      orientation: 'angled',
      position: 0,
      angleDeg: 60,
    });

    const alifSvg = readPublicAsset('references/letters/01_alif.svg');
    const parsedAlif = parseSvgToContours(alifSvg, project.metrics);
    project.glyphs['alef-ar'].layers.letterforms.contours = parsedAlif.letterforms;
    project.glyphs['alef-ar'].ghostLayers.push({
      id: 'ghost_alif',
      nameAr: 'مرجع الألف',
      sourceType: 'preset-svg',
      src: '/references/letters/01_alif.svg',
      intrinsicWidth: 320,
      intrinsicHeight: 320,
      visible: true,
      locked: false,
      opacity: 0.35,
      scale: 1,
      offsetX: 0,
      offsetY: 0,
      rotationDeg: 0,
    });

    const raw = serializeAqyProject(project);
    const restored = parseAqyJson(raw);

    expect(restored.format).toBe('aqy');
    expect(restored.schemaVersion).toBe(1);
    expect(restored.nameAr).toBe('اختبار مشروع مملوكي');
    expect(restored.metrics).toEqual(project.metrics);
    expect(restored.globalGuides).toEqual(project.globalGuides);
    expect(restored.glyphOrder).toEqual(project.glyphOrder);
    expect(restored.glyphs['alef-ar'].layers.letterforms.contours).toEqual(
      project.glyphs['alef-ar'].layers.letterforms.contours,
    );
    expect(restored.glyphs['alef-ar'].ghostLayers).toEqual(
      project.glyphs['alef-ar'].ghostLayers,
    );
  });

  it('throws localized Arabic error on malformed .aqy inputs', () => {
    expect(() => parseAqyJson('')).toThrow(/[\u0600-\u06FF]/);
    expect(() => parseAqyJson('{not valid json')).toThrow(/[\u0600-\u06FF]/);
    expect(() =>
      parseAqyJson(JSON.stringify({ format: 'wrong', schemaVersion: 1 })),
    ).toThrow(/[\u0600-\u06FF]/);
    expect(() =>
      parseAqyJson(JSON.stringify({ format: 'aqy', schemaVersion: 99 })),
    ).toThrow(/[\u0600-\u06FF]/);
  });

  it('handles localStorage QuotaExceededError gracefully with a non-fatal Arabic warning', () => {
    const project = createDefaultProject();
    const throwingStorage: Pick<Storage, 'getItem' | 'setItem'> = {
      getItem: () => null,
      setItem: () => {
        throw new DOMException('Quota exceeded', 'QuotaExceededError');
      },
    };

    const res = saveProjectToStorage(project, throwingStorage);
    expect(res.ok).toBe(false);
    expect(res.quotaExceeded).toBe(true);
    expect(res.warningAr).toBeTruthy();
    expect(res.warningAr).toMatch(/[\u0600-\u06FF]/);

    const store = new ProjectStore(project, throwingStorage);
    const flushRes = store.flushAutosave();
    expect(flushRes.quotaExceeded).toBe(true);
    expect(store.getState().autosaveStatus).toBe('warning');
    expect(store.getState().autosaveMessageAr).toMatch(/مساحة التخزين ممتلئة/);
    store.dispose();
  });
});

describe('Arabic Joining, Ligature Pre-pass & RTL Cursor Progression', () => {
  it('resolves non/right/dual joining, لا ligature pre-pass, positional fallback, and RTL cursorX', () => {
    const project = createDefaultProject();
    // Populate sample contours on isolated base glyphs + one positional variant
    const sampleRect = makeRectContour('r', 50, 0, 450, 600);
    project.glyphs['beh-ar'].layers.letterforms.contours = [sampleRect];
    project.glyphs['alef-ar'].layers.letterforms.contours = [sampleRect];
    project.glyphs['lam_alef-ar'].layers.letterforms.contours = [sampleRect];
    project.glyphs['meem-ar'].layers.letterforms.contours = [sampleRect];

    // Create explicit medial beh variant with contours
    const store = new ProjectStore(project);
    const behMedi = store.selectOrCreatePositionalGlyph('beh-ar', 'medial');
    store.updateGlyphContours(behMedi.id, 'thuluth-letterforms', [sampleRect]);

    const glyphs = store.getState().project.glyphs;

    // 1. Test joining & fallback in "بمبلا"
    // Index 0: ب (dual, no prev, next م dual -> initial -> fallback to isolated beh-ar)
    // Index 1: م (dual, prev ب dual, next ب dual -> medial -> fallback to isolated meem-ar)
    // Index 2: ب (dual, prev م dual, next لا right -> medial -> matches beh-ar.medi!)
    // Index 3: لا (ligature pre-pass from ل+ا, prev ب dual -> final, fallback to lam_alef-ar)
    const res = resolveArabicTextToGlyphRuns('بمبلا', glyphs);
    expect(res.runs).toHaveLength(4);
    expect(res.runs[0].resolvedPosition).toBe('initial');
    expect(res.runs[0].glyph?.id).toBe('beh-ar');
    expect(res.runs[1].resolvedPosition).toBe('medial');
    expect(res.runs[1].glyph?.id).toBe('meem-ar');
    expect(res.runs[2].resolvedPosition).toBe('medial');
    expect(res.runs[2].glyph?.id).toBe('beh-ar.medi');
    expect(res.runs[3].char).toBe('لا');
    expect(res.runs[3].glyph?.id).toBe('lam_alef-ar');

    // RTL cursorX strictly decreases from right (totalWidth) toward 0
    expect(res.totalWidth).toBeGreaterThan(0);
    expect(res.runs[0].cursorX + res.runs[0].advanceWidth).toBe(res.totalWidth);
    for (let i = 1; i < res.runs.length; i++) {
      expect(res.runs[i].cursorX).toBeLessThan(res.runs[i - 1].cursorX);
    }
    expect(res.runs[res.runs.length - 1].cursorX).toBe(0);

    // 2. Test Unicode presentation form U+FEFB and non-joining ء
    const res2 = resolveArabicTextToGlyphRuns('ء\uFEFB', glyphs);
    expect(res2.runs).toHaveLength(2);
    expect(res2.runs[0].resolvedPosition).toBe('isolated');
    expect(res2.runs[0].isPlaceholder).toBe(true);
    expect(res2.runs[1].char).toBe('لا');
    expect(res2.runs[1].glyph?.id).toBe('lam_alef-ar');

    // 3. Test ل + ا with diacritics (لَا) when lam_alef-ar is populated vs empty
    const glyphsPopulatedLamAlef = { ...glyphs };
    glyphsPopulatedLamAlef['lam-ar'] = {
      ...glyphsPopulatedLamAlef['lam-ar'],
      layers: {
        ...glyphsPopulatedLamAlef['lam-ar'].layers,
        letterforms: { ...glyphsPopulatedLamAlef['lam-ar'].layers.letterforms, contours: [sampleRect] },
      },
    };
    const resDiacriticPop = resolveArabicTextToGlyphRuns('لَا', glyphsPopulatedLamAlef);
    expect(resDiacriticPop.runs).toHaveLength(1);
    expect(resDiacriticPop.runs[0].char).toBe('لا');
    expect(resDiacriticPop.runs[0].glyph?.id).toBe('lam_alef-ar');

    const glyphsEmptyLamAlef = {
      ...glyphsPopulatedLamAlef,
      'lam_alef-ar': {
        ...glyphsPopulatedLamAlef['lam_alef-ar'],
        layers: {
          ...glyphsPopulatedLamAlef['lam_alef-ar'].layers,
          letterforms: { ...glyphsPopulatedLamAlef['lam_alef-ar'].layers.letterforms, contours: [] },
          nuqat: { ...glyphsPopulatedLamAlef['lam_alef-ar'].layers.nuqat, contours: [] },
        },
      },
    };
    const resDiacriticEmpty = resolveArabicTextToGlyphRuns('لَا', glyphsEmptyLamAlef);
    expect(resDiacriticEmpty.runs).toHaveLength(2);
    expect(resDiacriticEmpty.runs[0].char).toBe('ل');
    expect(resDiacriticEmpty.runs[0].glyph?.id).toBe('lam-ar');
    expect(resDiacriticEmpty.runs[0].isPlaceholder).toBe(false);
    expect(resDiacriticEmpty.runs[1].char).toBe('ا');
    expect(resDiacriticEmpty.runs[1].glyph?.id).toBe('alef-ar');
    expect(resDiacriticEmpty.runs[1].isPlaceholder).toBe(false);

    store.dispose();
  });
});

describe('Winding Parity & Empty/Populated Font Compilation + Re-import', () => {
  it('enforces opposite Y-up winding rules for TTF vs OTF on outer body and inner counter-hole', () => {
    // Both initially CCW (positive signed area)
    const outer = makeRectContour('outer', 0, 0, 500, 500, true);
    const hole = makeRectContour('hole', 150, 150, 350, 350, true);

    const ttfNorm = normalizeContoursForFont([outer, hole], 'ttf');
    expect(ttfNorm).toHaveLength(2);
    expect(computePolygonSignedArea(contourToPoly(ttfNorm[0]))).toBeLessThan(0); // outer CW
    expect(computePolygonSignedArea(contourToPoly(ttfNorm[1]))).toBeGreaterThan(0); // hole CCW

    const otfNorm = normalizeContoursForFont([outer, hole], 'otf');
    expect(otfNorm).toHaveLength(2);
    expect(computePolygonSignedArea(contourToPoly(otfNorm[0]))).toBeGreaterThan(0); // outer CCW
    expect(computePolygonSignedArea(contourToPoly(otfNorm[1]))).toBeLessThan(0); // hole CW
  });

  it('compiles valid non-empty .ttf, .otf, and .woff2 binaries with .notdef on an empty project', async () => {
    const emptyProject = createDefaultProject();

    // 1. TTF
    const ttf = exportProjectToTtf(emptyProject);
    expect(ttf.byteLength).toBeGreaterThan(100);
    const ttfView = new DataView(ttf.buffer, ttf.byteOffset, ttf.byteLength);
    expect(ttfView.getUint32(0, false)).toBe(0x00010000);
    const parsedTtf = parse(ttf.buffer.slice(ttf.byteOffset, ttf.byteOffset + ttf.byteLength));
    expect(parsedTtf.glyphs.length).toBeGreaterThanOrEqual(1);
    expect(parsedTtf.glyphs.get(0).path.commands.length).toBeGreaterThan(0);

    // 2. OTF
    const otf = exportProjectToOtf(emptyProject);
    expect(otf.byteLength).toBeGreaterThan(100);
    expect(String.fromCharCode(otf[0], otf[1], otf[2], otf[3])).toBe('OTTO');
    const parsedOtf = parse(otf.buffer.slice(otf.byteOffset, otf.byteOffset + otf.byteLength));
    expect(parsedOtf.glyphs.length).toBeGreaterThanOrEqual(1);
    expect(parsedOtf.glyphs.get(0).path.commands.length).toBeGreaterThan(0);

    // 3. WOFF2
    const woff2 = await exportProjectToWoff2(emptyProject);
    expect(woff2.byteLength).toBeGreaterThan(50);
    expect(String.fromCharCode(woff2[0], woff2[1], woff2[2], woff2[3])).toBe('wOF2');
    const decompressed = await decompress(woff2);
    const parsedWoff2 = parse(
      decompressed.buffer.slice(decompressed.byteOffset, decompressed.byteOffset + decompressed.byteLength),
    );
    expect(parsedWoff2.glyphs.get(0).path.commands.length).toBeGreaterThan(0);
  });

  it('compiles populated glyphs (01_alif, 02_baa, 05_jeem + counter-hole) into TTF/OTF/WOFF2 and re-imports editable paths', async () => {
    const project = createDefaultProject();

    const alifParsed = parseSvgToContours(
      readPublicAsset('references/letters/01_alif.svg'),
      project.metrics,
    );
    const baaParsed = parseSvgToContours(
      readPublicAsset('references/letters/02_baa.svg'),
      project.metrics,
    );
    const jeemParsed = parseSvgToContours(
      readPublicAsset('references/letters/05_jeem.svg'),
      project.metrics,
    );

    project.glyphs['alef-ar'].layers.letterforms.contours = alifParsed.letterforms;
    project.glyphs['beh-ar'].layers.letterforms.contours = baaParsed.letterforms;
    project.glyphs['beh-ar'].layers.nuqat.contours = baaParsed.nuqat;
    project.glyphs['jeem-ar'].layers.letterforms.contours = [
      ...jeemParsed.letterforms,
      // Add an explicit counter-hole contour to exercise hole winding in compiled fonts
      makeRectContour('jeem_hole', 220, 260, 300, 340, true),
    ];
    project.glyphs['jeem-ar'].layers.nuqat.contours = jeemParsed.nuqat;

    const ttf = buildTtfBuffer(project);
    const otf = exportProjectToOtf(project);
    const woff2 = await exportProjectToWoff2(project);

    expect(new DataView(ttf.buffer, ttf.byteOffset, ttf.byteLength).getUint32(0, false)).toBe(0x00010000);
    expect(String.fromCharCode(otf[0], otf[1], otf[2], otf[3])).toBe('OTTO');
    expect(String.fromCharCode(woff2[0], woff2[1], woff2[2], woff2[3])).toBe('wOF2');

    // Re-import each compiled binary into a clean project and assert editable contours exist
    for (const { bytes, filename } of [
      { bytes: ttf, filename: 'mamluk.ttf' },
      { bytes: otf, filename: 'mamluk.otf' },
      { bytes: woff2, filename: 'mamluk.woff2' },
    ]) {
      const target = createDefaultProject();
      const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
      const imported = await importFontBuffer(ab, filename, target);

      expect(imported.importedCount).toBeGreaterThanOrEqual(3);
      expect(imported.glyphs['alef-ar'].layers.letterforms.contours.length).toBeGreaterThan(0);
      expect(imported.glyphs['beh-ar'].layers.letterforms.contours.length).toBeGreaterThan(0);
      expect(imported.glyphs['jeem-ar'].layers.letterforms.contours.length).toBeGreaterThanOrEqual(2);
    }
  });

  it('compiles a 2-node closed cubic oval into valid TTF, OTF, and WOFF2 matching SVG export', async () => {
    const project = createDefaultProject();
    const twoNodeOval: Contour = {
      id: 'two_node_oval',
      closed: true,
      nodes: [
        {
          id: 't0',
          x: 240,
          y: 500,
          type: 'symmetric',
          inHandle: { x: 80, y: 500 },
          outHandle: { x: 400, y: 500 },
        },
        {
          id: 't1',
          x: 240,
          y: 100,
          type: 'symmetric',
          inHandle: { x: 400, y: 100 },
          outHandle: { x: 80, y: 100 },
        },
      ],
    };

    project.glyphs['alef-ar'].layers.letterforms.contours = [twoNodeOval];
    const svg = exportGlyphToSvg(project.glyphs['alef-ar'], project.metrics);
    expect(svg).toContain('C ');

    const ttf = exportProjectToTtf(project);
    const otf = exportProjectToOtf(project);
    const woff2 = await exportProjectToWoff2(project);

    for (const { bytes, filename } of [
      { bytes: ttf, filename: 'oval.ttf' },
      { bytes: otf, filename: 'oval.otf' },
      { bytes: woff2, filename: 'oval.woff2' },
    ]) {
      const target = createDefaultProject();
      const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
      const imported = await importFontBuffer(ab, filename, target);
      const alefContours = imported.glyphs['alef-ar'].layers.letterforms.contours;
      expect(alefContours.length).toBe(1);
      expect(alefContours[0].nodes.length).toBeGreaterThanOrEqual(2);
    }

    const parsedTtf = parse(ttf.buffer.slice(ttf.byteOffset, ttf.byteOffset + ttf.byteLength));
    const ttfAlef = parsedTtf.charToGlyph('ا');
    expect(ttfAlef.path.commands.length).toBeGreaterThan(2);

    const decompressedWoff2 = await decompress(woff2);
    const parsedWoff2 = parse(
      decompressedWoff2.buffer.slice(
        decompressedWoff2.byteOffset,
        decompressedWoff2.byteOffset + decompressedWoff2.byteLength,
      ),
    );
    expect(parsedWoff2.charToGlyph('ا').path.commands.length).toBeGreaterThan(2);
  });
});
