import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const PROJECT_ROOT = resolve(__dirname, '../..');

const CHROME_PATH = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PREVIEW_PORT = 4173;
const BASE_URL = `http://127.0.0.1:${PREVIEW_PORT}`;
const SCREENSHOT_DIR =
  '/Users/abdulrhman/.gemini/antigravity/brain/eb9b68b2-3efa-49f2-8f44-611436dc7c0b/scratch/.agents/teamwork/test_writer_1/screenshots';

async function waitForServer(url, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const resp = await fetch(url);
      if (resp.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Preview server did not become ready at ${url} within ${timeoutMs}ms`);
}

async function captureDownloadBytes(page, triggerAction, targetDir, fallbackName) {
  const [download] = await Promise.all([page.waitForEvent('download'), triggerAction()]);
  const suggested = download.suggestedFilename() || fallbackName;
  const outPath = resolve(targetDir, suggested);
  await download.saveAs(outPath);
  const bytes = readFileSync(outPath);
  return { outPath, suggested, bytes };
}

async function run() {
  mkdirSync(SCREENSHOT_DIR, { recursive: true });
  const tempDownloadDir = mkdtempSync(resolve(tmpdir(), 'mamluk-e2e-'));

  const server = spawn(
    'npm',
    ['run', 'preview', '--', '--port', String(PREVIEW_PORT), '--strictPort', '--host', '127.0.0.1'],
    {
      cwd: PROJECT_ROOT,
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );

  let browser;
  try {
    await waitForServer(BASE_URL);

    browser = await chromium.launch({
      executablePath: CHROME_PATH,
      headless: true,
      args: ['--no-sandbox', '--disable-gpu'],
    });

    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      acceptDownloads: true,
    });
    const page = await context.newPage();

    const consoleErrors = [];
    const consoleWarnings = [];
    const pageErrors = [];
    const httpErrors = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        consoleErrors.push(msg.text());
      } else if (msg.type() === 'warning') {
        consoleWarnings.push(msg.text());
      }
    });
    page.on('pageerror', (err) => {
      pageErrors.push(err.message || String(err));
    });
    page.on('response', (res) => {
      if (res.status() >= 400) {
        httpErrors.push(`${res.status()} ${res.url()}`);
      }
    });

    // 1. Load & verify Arabic-RTL workspace
    await page.goto(BASE_URL, { waitUntil: 'networkidle' });
    const docMeta = await page.evaluate(() => ({
      dir: document.documentElement.dir,
      lang: document.documentElement.lang,
      title: document.title,
    }));
    assert.equal(docMeta.dir, 'rtl', 'Expected <html dir="rtl">');
    assert.equal(docMeta.lang, 'ar', 'Expected <html lang="ar">');
    assert.ok(docMeta.title.includes('مِحْبَرَة'), 'Expected Arabic studio title');

    await page.getByTestId('top-toolbar').waitFor({ state: 'visible' });
    await page.getByTestId('glyph-sidebar').waitFor({ state: 'visible' });
    await page.getByTestId('inspector-panel').waitFor({ state: 'visible' });
    await page.getByTestId('live-preview-bar').waitFor({ state: 'visible' });
    await page.getByTestId('vector-canvas-svg').waitFor({ state: 'visible' });

    // Switch to beh-ar (ب) so it also updates the live preview run for "أبجد هوز حطي"
    await page.getByTestId('glyph-card-beh-ar').click();
    const badgeText = await page.getByTestId('canvas-glyph-badge').textContent();
    assert.ok(badgeText && badgeText.includes('ب'), 'Expected active glyph badge to show ب');

    await page.getByTestId('zoom-fit-btn').click();
    const artboardBox = await page.getByTestId('canvas-artboard').boundingBox();
    assert.ok(artboardBox && artboardBox.width > 100 && artboardBox.height > 100, 'Artboard must be visible');

    const ax = (fracX) => artboardBox.x + artboardBox.width * fracX;
    const ay = (fracY) => artboardBox.y + artboardBox.height * fracY;

    // 2. Pen Tool (P): draw a closed 3-node shape with dragged curve handle
    await page.getByTestId('tool-pen').click();
    await page.mouse.click(ax(0.25), ay(0.55));
    await page.mouse.move(ax(0.5), ay(0.35));
    await page.mouse.down();
    await page.mouse.move(ax(0.62), ay(0.35), { steps: 5 });
    await page.mouse.up();
    await page.mouse.click(ax(0.75), ay(0.58));
    // Close contour by clicking the start anchor
    await page.mouse.click(ax(0.25), ay(0.55));

    const penPathCount = await page.locator('[data-testid="canvas-layer-thuluth-letterforms"] path').count();
    assert.ok(penPathCount >= 1, 'Pen tool should produce letterform path');

    // Live multi-letter preview bar must now render beh-ar (index 1 in "أبجد هوز حطي")
    const previewBehPaths = await page.locator('[data-testid="preview-run-1"] path').count();
    assert.ok(previewBehPaths >= 1, 'Live preview bar must render edited ب glyph');

    // 3. Node / Bézier Editor (V): select node, toggle smooth/corner, drag + Undo/Redo
    await page.getByTestId('tool-select').click();
    await page.getByTestId('inspector-tab-node').click();
    const firstAnchor = page.locator('[data-testid^="node-anchor-"]').first();
    const firstAnchorBox = await firstAnchor.boundingBox();
    assert.ok(firstAnchorBox, 'Expected anchor node control on canvas');

    await page.mouse.click(
      firstAnchorBox.x + firstAnchorBox.width / 2,
      firstAnchorBox.y + firstAnchorBox.height / 2,
    );
    await page.getByTestId('node-type-smooth').click();
    const isSmoothActive = await page.getByTestId('node-type-smooth').getAttribute('class');
    assert.ok(isSmoothActive?.includes('active'), 'Node type smooth toggle should become active');

    const beforeUndoX = await page.getByTestId('node-x-input').inputValue();
    // Drag anchor rightward
    await page.mouse.move(
      firstAnchorBox.x + firstAnchorBox.width / 2,
      firstAnchorBox.y + firstAnchorBox.height / 2,
    );
    await page.mouse.down();
    await page.mouse.move(
      firstAnchorBox.x + firstAnchorBox.width / 2 + 24,
      firstAnchorBox.y + firstAnchorBox.height / 2,
      { steps: 4 },
    );
    await page.mouse.up();

    const afterDragX = await page.getByTestId('node-x-input').inputValue();
    assert.notEqual(afterDragX, beforeUndoX, 'Dragging node must change X coordinate');

    // Undo and Redo
    await page.getByTestId('action-undo').click();
    const afterUndoX = await page.getByTestId('node-x-input').inputValue();
    assert.equal(afterUndoX, beforeUndoX, 'Undo must restore previous node X coordinate');

    await page.getByTestId('action-redo').click();
    const afterRedoX = await page.getByTestId('node-x-input').inputValue();
    assert.equal(afterRedoX, afterDragX, 'Redo must re-apply dragged node X coordinate');

    // 4. Freehand Pencil (B) with Auto-Smooth
    await page.getByTestId('inspector-tab-layers').click();
    const beforePencilText = await page.getByTestId('select-layer-thuluth-letterforms').textContent();
    await page.getByTestId('tool-pencil').click();
    await page.mouse.move(ax(0.2), ay(0.7));
    await page.mouse.down();
    await page.mouse.move(ax(0.45), ay(0.76), { steps: 6 });
    await page.mouse.move(ax(0.78), ay(0.68), { steps: 6 });
    await page.mouse.up();
    const afterPencilText = await page.getByTestId('select-layer-thuluth-letterforms').textContent();
    assert.ok(afterPencilText?.includes('(2)'), `Pencil should add contour, got ${afterPencilText} (was ${beforePencilText})`);

    // 5. Calligraphic Reed Pen / Qalam (Q)
    await page.getByTestId('tool-qalam').click();
    await page.mouse.move(ax(0.3), ay(0.45));
    await page.mouse.down();
    await page.mouse.move(ax(0.5), ay(0.52), { steps: 6 });
    await page.mouse.move(ax(0.7), ay(0.42), { steps: 6 });
    await page.mouse.up();
    const afterQalamText = await page.getByTestId('select-layer-thuluth-letterforms').textContent();
    assert.ok(afterQalamText?.includes('(3)'), `Qalam should add contour, got ${afterQalamText}`);

    // 6. Diamond Nuqta Stamper (D) -> stamps into #nuqat-diamonds
    await page.getByTestId('inspector-tab-metrics').click();
    await page.getByTestId('nuqta-count-2').click();
    await page.getByTestId('tool-nuqta').click();
    await page.mouse.click(ax(0.5), ay(0.84));
    await page.getByTestId('inspector-tab-layers').click();
    const nuqatText = await page.getByTestId('select-layer-nuqat-diamonds').textContent();
    assert.ok(nuqatText?.includes('(2)'), `Nuqta stamper (2 dots) should add 2 contours, got ${nuqatText}`);
    const canvasNuqatCount = await page.locator('[data-testid="canvas-layer-nuqat-diamonds"] path').count();
    assert.equal(canvasNuqatCount, 2, 'Expected 2 diamond paths in #nuqat-diamonds');

    // 7. Auto-Add Extremes & Auto-Simplify + Nuqta Ruler (M) + Guides
    await page.getByTestId('action-extremes').click();
    const extremesNotice = await page.getByTestId('studio-notice').textContent();
    assert.ok(extremesNotice?.includes('نقاط التطرف'), 'Auto-Add Extremes notice expected');

    await page.getByTestId('action-simplify').click();
    const simplifyNotice = await page.getByTestId('studio-notice').textContent();
    assert.ok(simplifyNotice?.includes('تبسيط'), 'Auto-Simplify notice expected');

    await page.getByTestId('canvas-guides').waitFor({ state: 'visible' });
    await page.getByTestId('tool-ruler').click();
    await page.mouse.move(ax(0.5), ay(0.25));
    await page.mouse.down();
    await page.mouse.move(ax(0.5), ay(0.75), { steps: 6 });
    await page.mouse.up();
    const rulerText = await page.getByTestId('nuqta-ruler-overlay').textContent();
    assert.ok(rulerText && rulerText.includes('نقطة'), 'Nuqta ruler overlay must display measurement in نقطة');

    // 8. Zoom & Pan Controls (including wheel zoom to verify zero passive listener warnings)
    const zoomBefore = await page.getByTestId('zoom-100-btn').textContent();
    await page.getByTestId('zoom-in-btn').click();
    const zoomAfterIn = await page.getByTestId('zoom-100-btn').textContent();
    assert.notEqual(zoomAfterIn, zoomBefore, 'Zoom in must change zoom percentage');
    await page.mouse.move(ax(0.5), ay(0.5));
    await page.mouse.wheel(0, -120);
    await page.getByTestId('zoom-out-btn').click();
    await page.getByTestId('zoom-fit-btn').click();

    await page.getByTestId('tool-pan').click();
    const boxBeforePan = await page.getByTestId('canvas-artboard').boundingBox();
    await page.mouse.move(ax(0.5), ay(0.5));
    await page.mouse.down();
    await page.mouse.move(ax(0.5) + 40, ay(0.5) + 25, { steps: 4 });
    await page.mouse.up();
    const boxAfterPan = await page.getByTestId('canvas-artboard').boundingBox();
    assert.ok(Math.abs(boxAfterPan.x - boxBeforePan.x) > 15, 'Pan tool must move artboard');
    await page.getByTestId('zoom-fit-btn').click();

    await page.screenshot({ path: resolve(SCREENSHOT_DIR, '01_studio_drawing_and_preview.png') });

    // 9. localStorage Autosave Persistence Across Reload
    await page.waitForTimeout(500);
    const autosaveText = await page.getByTestId('autosave-badge').textContent();
    assert.ok(autosaveText?.includes('تم الحفظ تلقائياً'), `Unexpected autosave status: ${autosaveText}`);

    await page.reload({ waitUntil: 'networkidle' });
    const reloadedBadge = await page.getByTestId('canvas-glyph-badge').textContent();
    assert.ok(reloadedBadge?.includes('ب'), 'Active glyph ب must persist across reload');
    const reloadedLetterPaths = await page.locator('[data-testid="canvas-layer-thuluth-letterforms"] path').count();
    const reloadedNuqatPaths = await page.locator('[data-testid="canvas-layer-nuqat-diamonds"] path').count();
    assert.ok(reloadedLetterPaths >= 1 && reloadedNuqatPaths === 2, 'Drawn contours must persist across reload');

    // 10. Ghost-Tracing Reference Assets (preloaded + custom upload) & Atabeg 11-Letter Import
    await page.getByTestId('glyph-card-alef-ar').click();
    await page.getByTestId('inspector-tab-layers').click();
    await page.getByTestId('ghost-preset-ref-01-alif').click();
    const alifGhostImg = page.locator('[data-testid="ghost-layers-group"] image').first();
    await alifGhostImg.waitFor({ state: 'attached' });
    const ghostHref = await alifGhostImg.getAttribute('href');
    assert.equal(ghostHref, '/references/letters/01_alif.svg', 'Preloaded ghost layer src must point to /references/letters/01_alif.svg');

    // Adjust opacity & scale
    const opacitySlider = page.locator('[data-testid^="ghost-opacity-"]').first();
    await opacitySlider.fill('0.6');
    await page.waitForFunction(() => {
      const img = document.querySelector('[data-testid="ghost-layers-group"] image');
      return img && Math.abs(Number(img.getAttribute('opacity')) - 0.6) < 0.01;
    });
    const scaleInput = page.locator('[data-testid^="ghost-scale-"]').first();
    await scaleInput.fill('1.15');

    // Also test sheet & inscription tabs and custom SVG upload
    await page.getByTestId('gallery-group-sheet').click();
    await page.getByTestId('ghost-preset-ref-atabeg-sheet').waitFor({ state: 'visible' });
    await page.getByTestId('gallery-group-inscriptions').click();
    await page.getByTestId('ghost-preset-ref-insc-combined-lahu-tijara').waitFor({ state: 'visible' });
    await page.getByTestId('gallery-group-letters').click();

    const customGhostSvgPath = resolve(tempDownloadDir, 'custom-ghost.svg');
    writeFileSync(
      customGhostSvgPath,
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200"><circle cx="100" cy="100" r="60" fill="#c8a252"/></svg>',
      'utf8',
    );
    await page.getByTestId('upload-ghost-input').setInputFiles(customGhostSvgPath);
    await page.waitForFunction(() => {
      return document.querySelectorAll('[data-testid="ghost-layers-group"] image').length === 2;
    });
    const ghostCount = await page.locator('[data-testid="ghost-layers-group"] image').count();
    assert.equal(ghostCount, 2, 'Custom SVG upload must add a second ghost layer');

    // Import all 11 Atabeg letters
    await page.getByTestId('import-atabeg-11-btn').click();
    await page.waitForFunction(() => {
      const el = document.querySelector('[data-testid="studio-notice"]');
      return el && el.textContent && el.textContent.includes('تم استيراد 11 حرفاً');
    });

    // Reset scale back to 1.0 on first ghost so 1:1 alignment screenshot is exact
    await scaleInput.fill('1');
    await scaleInput.dispatchEvent('change');
    await page.getByTestId('zoom-fit-btn').click();

    await page.screenshot({ path: resolve(SCREENSHOT_DIR, '02_ghost_tracing_atabeg_alif.png') });

    // Switch to jeem-ar to showcase Atabeg Jeem + Nuqta + Live Preview Bar
    await page.getByTestId('glyph-card-jeem-ar').click();
    await page.getByTestId('preview-text-input').fill('أبجد حطي');
    await page.getByTestId('zoom-fit-btn').click();
    await page.screenshot({ path: resolve(SCREENSHOT_DIR, '03_atabeg_jeem_and_live_preview.png') });

    // 11. .aqy Save -> New Project Reset -> .aqy Load Restore
    await page.getByTestId('file-export-menu-btn').click();
    const aqyDownload = await captureDownloadBytes(
      page,
      () => page.getByTestId('menu-save-aqy').click(),
      tempDownloadDir,
      'mamluk-thuluth.aqy',
    );
    assert.ok(aqyDownload.suggested.endsWith('.aqy'), 'Downloaded project must have .aqy extension');
    const aqyJson = JSON.parse(aqyDownload.bytes.toString('utf8'));
    assert.equal(aqyJson.format, 'aqy');
    assert.equal(aqyJson.schemaVersion, 1);
    assert.ok(aqyJson.glyphs['jeem-ar'].layers.letterforms.contours.length > 0);
    assert.ok(aqyJson.glyphs['jeem-ar'].layers.nuqat.contours.length === 1);

    // Reset project
    await page.getByTestId('file-export-menu-btn').click();
    await page.getByTestId('menu-new-project').click();
    await page.getByTestId('confirm-new-project-btn').click();
    const resetContours = await page.locator('[data-testid="canvas-layer-thuluth-letterforms"] path').count();
    assert.equal(resetContours, 0, 'New project reset must clear glyph contours');

    // Load saved .aqy back
    await page.getByTestId('file-input-aqy').setInputFiles(aqyDownload.outPath);
    await page.waitForFunction(() => {
      const el = document.querySelector('[data-testid="canvas-layer-thuluth-letterforms"] path');
      return el !== null;
    });
    const restoredNuqat = await page.locator('[data-testid="canvas-layer-nuqat-diamonds"] path').count();
    assert.equal(restoredNuqat, 1, 'Restored .aqy must restore jeem-ar nuqta layer');

    // 12. Flattened 1x SVG Export & SVG Import
    await page.getByTestId('file-export-menu-btn').click();
    const svgDownload = await captureDownloadBytes(
      page,
      () => page.getByTestId('menu-export-svg').click(),
      tempDownloadDir,
      'jeem-ar.svg',
    );
    const svgText = svgDownload.bytes.toString('utf8');
    assert.ok(svgText.includes('<g id="thuluth-letterforms"'), 'Exported SVG must contain #thuluth-letterforms');
    assert.ok(svgText.includes('<g id="nuqat-diamonds"'), 'Exported SVG must contain #nuqat-diamonds');
    assert.ok(!/transform\s*=/i.test(svgText), 'Exported SVG must have zero transform attributes');
    assert.ok(!/<(text|tspan|font|image|script)\b/i.test(svgText), 'Exported SVG must have zero forbidden tags');

    // Import 04_thaa.svg into theh-ar
    await page.getByTestId('glyph-card-theh-ar').click();
    await page.getByTestId('file-input-svg').setInputFiles(
      resolve(PROJECT_ROOT, 'public/references/letters/04_thaa.svg'),
    );
    await page.waitForFunction(() => {
      return document.querySelectorAll('[data-testid="canvas-layer-nuqat-diamonds"] path').length === 3;
    });

    // 13. Compiled TTF, OTF, WOFF2 & PNG Exports + Font Re-Import
    await page.getByTestId('file-export-menu-btn').click();
    const ttfDownload = await captureDownloadBytes(
      page,
      () => page.getByTestId('menu-export-ttf').click(),
      tempDownloadDir,
      'mamluk-thuluth.ttf',
    );
    assert.equal(ttfDownload.bytes.readUInt32BE(0), 0x00010000, 'TTF magic header must be 0x00010000');

    await page.getByTestId('file-export-menu-btn').click();
    const otfDownload = await captureDownloadBytes(
      page,
      () => page.getByTestId('menu-export-otf').click(),
      tempDownloadDir,
      'mamluk-thuluth.otf',
    );
    assert.equal(otfDownload.bytes.subarray(0, 4).toString('ascii'), 'OTTO', 'OTF magic header must be OTTO');

    await page.getByTestId('file-export-menu-btn').click();
    const woff2Download = await captureDownloadBytes(
      page,
      () => page.getByTestId('menu-export-woff2').click(),
      tempDownloadDir,
      'mamluk-thuluth.woff2',
    );
    assert.equal(woff2Download.bytes.subarray(0, 4).toString('ascii'), 'wOF2', 'WOFF2 magic header must be wOF2');

    await page.getByTestId('file-export-menu-btn').click();
    const pngDownload = await captureDownloadBytes(
      page,
      () => page.getByTestId('menu-export-png').click(),
      tempDownloadDir,
      'theh-ar.png',
    );
    assert.equal(
      pngDownload.bytes.subarray(0, 8).toString('hex'),
      '89504e470d0a1a0a',
      'PNG signature must be valid',
    );

    // Reset and re-import compiled TTF to verify font import populates editable glyph paths
    await page.getByTestId('file-export-menu-btn').click();
    await page.getByTestId('menu-new-project').click();
    await page.getByTestId('confirm-new-project-btn').click();
    await page.getByTestId('file-input-font').setInputFiles(ttfDownload.outPath);
    await page.waitForFunction(() => {
      const el = document.querySelector('[data-testid="studio-notice"]');
      return el && el.textContent && el.textContent.includes('تم استيراد');
    });
    await page.getByTestId('glyph-card-alef-ar').click();
    const importedFontAlifPaths = await page.locator('[data-testid="canvas-layer-thuluth-letterforms"] path').count();
    assert.ok(importedFontAlifPaths >= 1, 'Imported TTF must populate editable glyph paths on alef-ar');

    const passiveWarnings = consoleWarnings.filter((w) => /passive|preventDefault/i.test(w));
    assert.deepEqual(
      passiveWarnings,
      [],
      `Expected 0 passive wheel listener warnings, got: ${JSON.stringify(passiveWarnings)}`,
    );
    assert.deepEqual(
      consoleErrors,
      [],
      `Expected 0 console.error messages, got: ${JSON.stringify(consoleErrors)} | HTTP errors: ${JSON.stringify(httpErrors)}`,
    );
    assert.deepEqual(pageErrors, [], `Expected 0 pageerror messages, got: ${JSON.stringify(pageErrors)}`);

    console.log('E2E_SUCCESS: All acceptance criteria verified with 0 console/page errors and 0 passive listener warnings.');
  } finally {
    if (browser) {
      await browser.close();
    }
    server.kill('SIGTERM');
    rmSync(tempDownloadDir, { recursive: true, force: true });
  }
}

run().catch((err) => {
  console.error('E2E_FAILURE:', err);
  process.exit(1);
});
