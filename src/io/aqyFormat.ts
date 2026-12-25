import type { AqyProject, Contour, FontMetrics, Glyph, Layer, NodePoint } from '../types/project';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function validateNodePoint(node: unknown, glyphId: string): asserts node is NodePoint {
  if (!isRecord(node)) {
    throw new Error(`بيانات عقدة غير صالحة في المحرف «${glyphId}».`);
  }
  if (typeof node.id !== 'string' || !isFiniteNumber(node.x) || !isFiniteNumber(node.y)) {
    throw new Error(`إحداثيات العقدة غير صالحة في المحرف «${glyphId}».`);
  }
  if (node.type !== 'corner' && node.type !== 'smooth' && node.type !== 'symmetric') {
    throw new Error(`نوع العقدة غير صالح في المحرف «${glyphId}».`);
  }
  if (node.inHandle !== null) {
    if (!isRecord(node.inHandle) || !isFiniteNumber(node.inHandle.x) || !isFiniteNumber(node.inHandle.y)) {
      throw new Error(`مقبض الدخول غير صالح في المحرف «${glyphId}».`);
    }
  }
  if (node.outHandle !== null) {
    if (!isRecord(node.outHandle) || !isFiniteNumber(node.outHandle.x) || !isFiniteNumber(node.outHandle.y)) {
      throw new Error(`مقبض الخروج غير صالح في المحرف «${glyphId}».`);
    }
  }
}

function validateContour(contour: unknown, glyphId: string): asserts contour is Contour {
  if (!isRecord(contour)) {
    throw new Error(`مسار غير صالح في المحرف «${glyphId}».`);
  }
  if (typeof contour.id !== 'string' || typeof contour.closed !== 'boolean' || !Array.isArray(contour.nodes)) {
    throw new Error(`بنية المسار غير مكتملة في المحرف «${glyphId}».`);
  }
  for (const node of contour.nodes) {
    validateNodePoint(node, glyphId);
  }
}

function validateLayer(layer: unknown, glyphId: string, expectedId: Layer['id']): asserts layer is Layer {
  if (!isRecord(layer)) {
    throw new Error(`طبقة «${expectedId}» مفقودة في المحرف «${glyphId}».`);
  }
  if (layer.id !== expectedId || !Array.isArray(layer.contours)) {
    throw new Error(`بنية الطبقة «${expectedId}» غير صالحة في المحرف «${glyphId}».`);
  }
  for (const contour of layer.contours) {
    validateContour(contour, glyphId);
  }
}

function validateMetrics(metrics: unknown): asserts metrics is FontMetrics {
  if (!isRecord(metrics)) {
    throw new Error('ملف المشروع يفتقر إلى قياسات الخط (metrics).');
  }
  if (typeof metrics.familyName !== 'string' || typeof metrics.styleName !== 'string') {
    throw new Error('اسم عائلة الخط أو النمط غير صالح في قياسات المشروع.');
  }
  const numericFields: (keyof FontMetrics)[] = [
    'unitsPerEm',
    'ascender',
    'capHeight',
    'xHeight',
    'baseline',
    'descender',
    'nuqtaSize',
    'qalamAngleDeg',
    'qalamWidth',
  ];
  for (const field of numericFields) {
    if (!isFiniteNumber(metrics[field])) {
      throw new Error(`قيمة القياس «${field}» غير صالحة في ملف المشروع.`);
    }
  }
  if ((metrics.unitsPerEm as number) <= 0) {
    throw new Error('يجب أن تكون قيمة وحدات الخط (unitsPerEm) أكبر من الصفر.');
  }
  if ((metrics.nuqtaSize as number) <= 0) {
    throw new Error('يجب أن يكون حجم النقطة أكبر من الصفر.');
  }
}

function validateGlyph(glyph: unknown, key: string): asserts glyph is Glyph {
  if (!isRecord(glyph)) {
    throw new Error(`بيانات المحرف «${key}» غير صالحة.`);
  }
  if (typeof glyph.id !== 'string' || typeof glyph.nameAr !== 'string' || typeof glyph.char !== 'string') {
    throw new Error(`الحقول الأساسية للمحرف «${key}» غير مكتملة.`);
  }
  if (glyph.unicode !== null && !isFiniteNumber(glyph.unicode)) {
    throw new Error(`الترميز الموحد للمحرف «${key}» غير صالح.`);
  }
  if (!isFiniteNumber(glyph.advanceWidth)) {
    throw new Error(`عرض التقدم للمحرف «${key}» غير صالح.`);
  }
  if (!isRecord(glyph.layers)) {
    throw new Error(`طبقات المحرف «${key}» غير موجودة.`);
  }
  validateLayer(glyph.layers.letterforms, key, 'thuluth-letterforms');
  validateLayer(glyph.layers.nuqat, key, 'nuqat-diamonds');
  if (!Array.isArray(glyph.guides) || !Array.isArray(glyph.ghostLayers)) {
    throw new Error(`الأدلة أو طبقات الشفاف غير صالحة في المحرف «${key}».`);
  }
}

export function serializeAqyProject(project: AqyProject): string {
  const normalized: AqyProject = {
    ...project,
    format: 'aqy',
    schemaVersion: 1,
  };
  return JSON.stringify(normalized, null, 2);
}

export function parseAqyJson(raw: string): AqyProject {
  if (typeof raw !== 'string' || raw.trim().length === 0) {
    throw new Error('ملف المشروع فارغ ولا يمكن قراءته.');
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error('تعذر تحليل ملف المشروع: تنسيق JSON غير صالح.');
  }

  if (!isRecord(parsed)) {
    throw new Error('بنية ملف المشروع (.aqy) غير صالحة.');
  }
  if (parsed.format !== 'aqy') {
    throw new Error('صيغة الملف غير مدعومة: يجب أن يكون الحقل format مساوياً لـ "aqy".');
  }
  if (parsed.schemaVersion !== 1) {
    throw new Error(`إصدار مخطط المشروع (${String(parsed.schemaVersion)}) غير مدعوم في هذه النسخة.`);
  }

  validateMetrics(parsed.metrics);

  if (!isRecord(parsed.glyphs)) {
    throw new Error('قاموس المحارف (glyphs) مفقود أو غير صالح في ملف المشروع.');
  }

  const glyphKeys = Object.keys(parsed.glyphs);
  if (glyphKeys.length === 0) {
    throw new Error('ملف المشروع لا يحتوي على أي محارف.');
  }

  for (const key of glyphKeys) {
    validateGlyph(parsed.glyphs[key], key);
  }

  if (!Array.isArray(parsed.glyphOrder) || parsed.glyphOrder.length === 0) {
    throw new Error('قائمة ترتيب المحارف (glyphOrder) مفقودة أو فارغة.');
  }

  for (const id of parsed.glyphOrder) {
    if (typeof id !== 'string' || !(id in parsed.glyphs)) {
      throw new Error(`ترتيب المحارف يشير إلى محرف غير موجود: «${String(id)}».`);
    }
  }

  if (!Array.isArray(parsed.globalGuides)) {
    throw new Error('قائمة الأدلة العامة (globalGuides) غير صالحة.');
  }

  const activeGlyphId =
    typeof parsed.activeGlyphId === 'string' && parsed.activeGlyphId in parsed.glyphs
      ? parsed.activeGlyphId
      : parsed.glyphOrder[0];

  const now = new Date().toISOString();
  return {
    format: 'aqy',
    schemaVersion: 1,
    projectId: typeof parsed.projectId === 'string' && parsed.projectId ? parsed.projectId : `aqy_${Date.now()}`,
    nameAr: typeof parsed.nameAr === 'string' && parsed.nameAr ? parsed.nameAr : 'مشروع مستورد',
    createdAt: typeof parsed.createdAt === 'string' ? parsed.createdAt : now,
    updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : now,
    metrics: parsed.metrics,
    globalGuides: parsed.globalGuides as AqyProject['globalGuides'],
    activeGlyphId,
    previewText: typeof parsed.previewText === 'string' ? parsed.previewText : 'أبجد هوز حطي',
    glyphs: parsed.glyphs as Record<string, Glyph>,
    glyphOrder: [...parsed.glyphOrder],
  };
}

export function downloadBlob(blob: Blob, filename: string): void {
  if (typeof document === 'undefined' || typeof URL === 'undefined') {
    throw new Error('تنزيل الملفات متاح داخل بيئة المتصفح فقط.');
  }
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  setTimeout(() => {
    anchor.remove();
    URL.revokeObjectURL(url);
  }, 1000);
}
