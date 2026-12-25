import type { Contour, FontMetrics, Glyph, GlyphRunItem } from '../types/project';

export interface PngExportOptions {
  transparent?: boolean;
  inkColor?: string;
  backgroundColor?: string;
}

function getContoursXBounds(contours: Contour[]): { minX: number; maxX: number } {
  let minX = Infinity;
  let maxX = -Infinity;
  for (const contour of contours) {
    for (const node of contour.nodes) {
      if (node.x < minX) minX = node.x;
      if (node.x > maxX) maxX = node.x;
      if (node.inHandle) {
        if (node.inHandle.x < minX) minX = node.inHandle.x;
        if (node.inHandle.x > maxX) maxX = node.inHandle.x;
      }
      if (node.outHandle) {
        if (node.outHandle.x < minX) minX = node.outHandle.x;
        if (node.outHandle.x > maxX) maxX = node.outHandle.x;
      }
    }
  }
  return { minX, maxX };
}

function traceContoursToContext(
  ctx: CanvasRenderingContext2D,
  contours: Contour[],
  metrics: FontMetrics,
  offsetX: number,
  scale: number,
  originX: number,
  originY: number,
): void {
  const toCanvasX = (fx: number) => originX + (fx + offsetX) * scale;
  const toCanvasY = (fy: number) => originY + (metrics.ascender - fy) * scale;

  for (const contour of contours) {
    const { nodes, closed } = contour;
    if (nodes.length < 2) continue;

    ctx.moveTo(toCanvasX(nodes[0].x), toCanvasY(nodes[0].y));
    const segCount = closed ? nodes.length : nodes.length - 1;
    for (let i = 0; i < segCount; i++) {
      const curr = nodes[i];
      const next = nodes[(i + 1) % nodes.length];
      if (!curr.outHandle && !next.inHandle) {
        ctx.lineTo(toCanvasX(next.x), toCanvasY(next.y));
      } else {
        const c1 = curr.outHandle ?? curr;
        const c2 = next.inHandle ?? next;
        ctx.bezierCurveTo(
          toCanvasX(c1.x),
          toCanvasY(c1.y),
          toCanvasX(c2.x),
          toCanvasY(c2.y),
          toCanvasX(next.x),
          toCanvasY(next.y),
        );
      }
    }
    if (closed) {
      ctx.closePath();
    }
  }
}

function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) {
        resolve(blob);
      } else {
        reject(new Error('تعذر توليد صورة PNG من لوحة الرسم.'));
      }
    }, 'image/png');
  });
}

function createOffscreenCanvas(width: number, height: number): {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
} {
  if (typeof document === 'undefined') {
    throw new Error('تصدير PNG متاح داخل بيئة المتصفح فقط.');
  }
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('تعذر تهيئة سياق الرسم الثنائي الأبعاد لتصدير PNG.');
  }
  return { canvas, ctx };
}

export async function exportGlyphToPngBlob(
  glyph: Glyph,
  metrics: FontMetrics,
  size = 1024,
  options?: PngExportOptions,
): Promise<Blob> {
  const { canvas, ctx } = createOffscreenCanvas(size, size);
  const bg = options?.backgroundColor ?? '#F6F1E5';
  const ink = options?.inkColor ?? '#1A1612';

  if (!options?.transparent) {
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }

  const allContours = [
    ...glyph.layers.letterforms.contours,
    ...glyph.layers.nuqat.contours,
  ];
  const bounds = getContoursXBounds(allContours);
  const minX = Number.isFinite(bounds.minX) ? Math.min(0, Math.floor(bounds.minX)) : 0;
  const maxX = Number.isFinite(bounds.maxX)
    ? Math.max(glyph.advanceWidth, Math.ceil(bounds.maxX))
    : Math.max(1, glyph.advanceWidth);

  const spanX = Math.max(1, maxX - minX);
  const spanY = Math.max(1, metrics.unitsPerEm);
  const padding = size * 0.06;
  const availW = size - padding * 2;
  const availH = size - padding * 2;
  const scale = Math.min(availW / spanX, availH / spanY);

  const drawnW = spanX * scale;
  const drawnH = spanY * scale;
  const originX = (size - drawnW) / 2 - minX * scale;
  const originY = (size - drawnH) / 2;

  ctx.fillStyle = ink;
  if (glyph.layers.letterforms.contours.length > 0) {
    ctx.beginPath();
    traceContoursToContext(
      ctx,
      glyph.layers.letterforms.contours,
      metrics,
      0,
      scale,
      originX,
      originY,
    );
    ctx.fill('evenodd');
  }

  if (glyph.layers.nuqat.contours.length > 0) {
    ctx.beginPath();
    traceContoursToContext(
      ctx,
      glyph.layers.nuqat.contours,
      metrics,
      0,
      scale,
      originX,
      originY,
    );
    ctx.fill('nonzero');
  }

  return canvasToPngBlob(canvas);
}

export async function exportPreviewToPngBlob(
  runs: GlyphRunItem[],
  metrics: FontMetrics,
  height = 512,
  options?: PngExportOptions,
): Promise<Blob> {
  let minX = 0;
  let maxX = 1;

  for (const run of runs) {
    if (run.cursorX < minX) minX = Math.floor(run.cursorX);
    if (run.cursorX + run.advanceWidth > maxX) maxX = Math.ceil(run.cursorX + run.advanceWidth);
    if (run.glyph && !run.isPlaceholder) {
      const b = getContoursXBounds([
        ...run.glyph.layers.letterforms.contours,
        ...run.glyph.layers.nuqat.contours,
      ]);
      if (Number.isFinite(b.minX)) minX = Math.min(minX, Math.floor(b.minX + run.cursorX));
      if (Number.isFinite(b.maxX)) maxX = Math.max(maxX, Math.ceil(b.maxX + run.cursorX));
    }
  }

  const spanX = Math.max(1, maxX - minX);
  const spanY = Math.max(1, metrics.unitsPerEm);
  const paddingY = height * 0.08;
  const scale = (height - paddingY * 2) / spanY;
  const rawWidth = Math.ceil(spanX * scale + paddingY * 2);
  const canvasWidth = Math.max(256, Math.min(4096, rawWidth));
  const fitScale = rawWidth > 4096 ? ((4096 - paddingY * 2) / spanX) : scale;

  const { canvas, ctx } = createOffscreenCanvas(canvasWidth, height);
  const bg = options?.backgroundColor ?? '#F6F1E5';
  const ink = options?.inkColor ?? '#1A1612';

  if (!options?.transparent) {
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }

  const drawnW = spanX * fitScale;
  const drawnH = spanY * fitScale;
  const originX = (canvasWidth - drawnW) / 2 - minX * fitScale;
  const originY = (height - drawnH) / 2;

  ctx.fillStyle = ink;
  ctx.beginPath();
  for (const run of runs) {
    if (!run.glyph || run.isPlaceholder) continue;
    traceContoursToContext(
      ctx,
      run.glyph.layers.letterforms.contours,
      metrics,
      run.cursorX,
      fitScale,
      originX,
      originY,
    );
  }
  ctx.fill('evenodd');

  ctx.beginPath();
  for (const run of runs) {
    if (!run.glyph || run.isPlaceholder) continue;
    traceContoursToContext(
      ctx,
      run.glyph.layers.nuqat.contours,
      metrics,
      run.cursorX,
      fitScale,
      originX,
      originY,
    );
  }
  ctx.fill('nonzero');

  return canvasToPngBlob(canvas);
}
