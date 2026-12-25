export type PointType = 'corner' | 'smooth' | 'symmetric';

export interface Vec2 {
  x: number;
  y: number;
}

export interface NodePoint {
  id: string;
  x: number;
  y: number;
  type: PointType;
  /** Absolute control point entering this anchor in Font Design Space (null = sharp/line incoming) */
  inHandle: Vec2 | null;
  /** Absolute control point leaving this anchor in Font Design Space (null = sharp/line outgoing) */
  outHandle: Vec2 | null;
}

export interface Contour {
  id: string;
  closed: boolean;
  nodes: NodePoint[];
}

export type GlyphLayerId = 'thuluth-letterforms' | 'nuqat-diamonds';

export interface Layer {
  id: GlyphLayerId;
  nameAr: string; // 'جسم الحرف' | 'النقاط المعينة'
  visible: boolean;
  locked: boolean;
  contours: Contour[];
}

export type ArabicPosition = 'isolated' | 'initial' | 'medial' | 'final' | 'ligature';

export interface Glyph {
  id: string;              // e.g., 'alef-ar', 'beh-ar.init', 'lam_alef-ar'
  nameAr: string;          // e.g., 'ألف (مفردة)'
  char: string;            // e.g., 'ا'
  unicode: number | null;  // e.g., 0x0627 (null for unencoded positional form or custom)
  position: ArabicPosition;
  advanceWidth: number;
  leftSideBearing: number;
  rightSideBearing: number;
  layers: {
    letterforms: Layer;    // id = 'thuluth-letterforms'
    nuqat: Layer;          // id = 'nuqat-diamonds'
  };
  guides: Guide[];         // glyph-local guides
  ghostLayers: GhostLayer[];
  updatedAt: string;
}

export interface FontMetrics {
  familyName: string;      // localized Arabic display name e.g. 'خط ثلث مملوكي'
  styleName: string;       // e.g. 'عادي'
  unitsPerEm: number;      // 1000
  ascender: number;        // 800
  capHeight: number;       // 720
  xHeight: number;         // 320
  baseline: number;        // 0
  descender: number;       // -200
  nuqtaSize: number;       // 42 (canvas units per Nuqta)
  qalamAngleDeg: number;   // 60 (default reed pen angle)
  qalamWidth: number;      // 42
}

export interface Guide {
  id: string;
  labelAr: string;
  orientation: 'horizontal' | 'vertical' | 'angled';
  position: number;        // Y for horizontal, X for vertical, intercept for angled
  angleDeg?: number;       // for angled guides (e.g. 60°)
  color?: string;
  locked?: boolean;
}

export type GhostSourceType = 'preset-svg' | 'preset-image' | 'uploaded-svg' | 'uploaded-image';

export interface GhostLayer {
  id: string;
  nameAr: string;
  sourceType: GhostSourceType;
  /** Must ALWAYS be a valid URL (/references/...) or data: URI, never raw <svg> markup */
  src: string;
  intrinsicWidth?: number;
  intrinsicHeight?: number;
  visible: boolean;
  locked: boolean;
  opacity: number;         // 0.05..1.0, default 0.32
  scale: number;           // default 1.0
  offsetX: number;         // font units
  offsetY: number;         // font units
  rotationDeg: number;     // degrees
}

export interface AqyProject {
  format: 'aqy';
  schemaVersion: 1;
  projectId: string;
  nameAr: string;
  createdAt: string;
  updatedAt: string;
  metrics: FontMetrics;
  globalGuides: Guide[];
  activeGlyphId: string;
  previewText: string;     // e.g. 'أبجد هوز حطي'
  glyphs: Record<string, Glyph>;
  glyphOrder: string[];
}

export type ToolId = 'select' | 'pen' | 'pencil' | 'qalam' | 'nuqta' | 'ruler' | 'pan';

export type ArabicJoiningClass = 'non' | 'right' | 'dual';

export type SnapTargetType = 'node' | 'extremum' | 'metric' | 'guide' | 'angle' | 'grid';

export interface SnapResult {
  x: number;
  y: number;
  snapped: boolean;
  targetType?: SnapTargetType;
  labelAr?: string;
  guideLine?: {
    x1: number;
    y1: number;
    x2: number;
    y2: number;
  };
}

export interface CanvasViewport {
  panX: number;
  panY: number;
  zoom: number;
}

export interface GlyphRunItem {
  index: number;
  char: string;
  resolvedPosition: ArabicPosition;
  glyph: Glyph | null;
  isPlaceholder: boolean;
  advanceWidth: number;
  /** Leftmost X of the glyph slot in RTL preview layout (starts from totalWidth and steps left) */
  cursorX: number;
}

export type ReferenceAssetCategory = 'letters' | 'sheet' | 'inscriptions';

export interface ReferenceAssetItem {
  id: string;
  nameAr: string;
  category: ReferenceAssetCategory;
  sourceType: Extract<GhostSourceType, 'preset-svg' | 'preset-image'>;
  src: string;
  width: number;
  height: number;
  charHint?: string;
  glyphIdHint?: string;
  descriptionAr: string;
}
