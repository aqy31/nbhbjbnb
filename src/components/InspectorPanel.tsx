import { useId, useRef, useState } from 'react';
import {
  ARCHIVAL_SHEET_ASSETS,
  ATABEG_LETTER_ASSETS,
  INSCRIPTION_ASSETS,
} from '../data/referenceCatalog';
import { normalizeSvgDataUri, parseSvgToContours } from '../io/svgParser';
import type { UpdateActionOptions } from '../state/projectStore';
import type {
  FontMetrics,
  GhostLayer,
  Glyph,
  GlyphLayerId,
  Guide,
  NodePoint,
  PointType,
  ReferenceAssetItem,
} from '../types/project';

export type InspectorTabId = 'layers' | 'metrics' | 'node';

export interface SelectedNodeRef {
  contourId: string;
  nodeId: string;
}

export interface InspectorPanelProps {
  activeTab: InspectorTabId;
  onChangeTab: (tab: InspectorTabId) => void;
  activeGlyph: Glyph;
  metrics: FontMetrics;
  globalGuides: Guide[];
  activeLayerId: GlyphLayerId;
  onChangeActiveLayer: (layerId: GlyphLayerId) => void;
  nuqtaCount: 1 | 2 | 3;
  onChangeNuqtaCount: (count: 1 | 2 | 3) => void;
  selectedNodes: SelectedNodeRef[];
  onUpdateGlyph: (
    glyphId: string,
    updater: Partial<Glyph> | ((glyph: Glyph) => Glyph),
    options?: UpdateActionOptions,
  ) => void;
  onUpdateMetrics: (patch: Partial<FontMetrics>, options?: UpdateActionOptions) => void;
  onAddGuide: (guide: Omit<Guide, 'id'> & { id?: string }, scope?: 'global' | 'glyph') => Guide;
  onRemoveGuide: (guideId: string, scope?: 'global' | 'glyph') => void;
  onAddGhostLayer: (glyphId: string, layer: Omit<GhostLayer, 'id'> & { id?: string }) => GhostLayer;
  onUpdateGhostLayer: (
    glyphId: string,
    ghostId: string,
    patch: Partial<GhostLayer>,
    options?: UpdateActionOptions,
  ) => void;
  onRemoveGhostLayer: (glyphId: string, ghostId: string) => void;
  onUpdateSelectedNodeCoords: (x: number, y: number) => void;
  onChangeSelectedNodeType: (type: PointType) => void;
  onDeleteSelectedNodes: () => void;
  onReverseSelectedContour: () => void;
  onToggleCloseSelectedContour: () => void;
  onSplitSelectedSegment: () => void;
  onJoinOpenEndpoints: () => void;
  onAutoSimplify: () => void;
  onAutoExtremes: () => void;
  onNotice: (messageAr: string) => void;
}

export function InspectorPanel({
  activeTab,
  onChangeTab,
  activeGlyph,
  metrics,
  globalGuides,
  activeLayerId,
  onChangeActiveLayer,
  nuqtaCount,
  onChangeNuqtaCount,
  selectedNodes,
  onUpdateGlyph,
  onUpdateMetrics,
  onAddGuide,
  onRemoveGuide,
  onAddGhostLayer,
  onUpdateGhostLayer,
  onRemoveGhostLayer,
  onUpdateSelectedNodeCoords,
  onChangeSelectedNodeType,
  onDeleteSelectedNodes,
  onReverseSelectedContour,
  onToggleCloseSelectedContour,
  onSplitSelectedSegment,
  onJoinOpenEndpoints,
  onAutoSimplify,
  onAutoExtremes,
  onNotice,
}: InspectorPanelProps) {
  const ghostUploadRef = useRef<HTMLInputElement | null>(null);
  const [galleryGroup, setGalleryGroup] = useState<'letters' | 'sheet' | 'inscriptions'>('letters');

  const [newGuideLabel, setNewGuideLabel] = useState('دليل مخصص');
  const [newGuideOrient, setNewGuideOrient] = useState<Guide['orientation']>('horizontal');
  const [newGuidePos, setNewGuidePos] = useState('400');
  const [newGuideAngle, setNewGuideAngle] = useState(String(metrics.qalamAngleDeg));
  const [newGuideScope, setNewGuideScope] = useState<'glyph' | 'global'>('glyph');

  const advId = useId();
  const lsbId = useId();
  const rsbId = useId();
  const nuqtaSizeId = useId();
  const qalamAngleId = useId();
  const qalamWidthId = useId();
  const guideLabelId = useId();
  const guideOrientId = useId();
  const guidePosId = useId();
  const guideAngleId = useId();
  const nodeXId = useId();
  const nodeYId = useId();

  const activeLayerObj =
    activeLayerId === 'thuluth-letterforms' ? activeGlyph.layers.letterforms : activeGlyph.layers.nuqat;

  const primarySelectedRef = selectedNodes[0] ?? null;
  const primaryContour = primarySelectedRef
    ? activeLayerObj.contours.find((c) => c.id === primarySelectedRef.contourId) ?? null
    : null;
  const primaryNode: NodePoint | null =
    primaryContour && primarySelectedRef
      ? primaryContour.nodes.find((n) => n.id === primarySelectedRef.nodeId) ?? null
      : null;

  const handleAddPresetGhost = (asset: ReferenceAssetItem) => {
    onAddGhostLayer(activeGlyph.id, {
      nameAr: asset.nameAr,
      sourceType: asset.sourceType,
      src: asset.src,
      intrinsicWidth: asset.width,
      intrinsicHeight: asset.height,
      visible: true,
      locked: false,
      opacity: 0.32,
      scale: 1,
      offsetX: 0,
      offsetY: 0,
      rotationDeg: 0,
    });
    onNotice(`تمت إضافة طبقة التتبع: ${asset.nameAr}`);
  };

  const handleUploadGhostFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const lower = file.name.toLowerCase();
    const isSvg = lower.endsWith('.svg') || file.type === 'image/svg+xml';

    try {
      if (isSvg) {
        const text = await file.text();
        let vbW = 1000;
        let vbH = 1000;
        try {
          const parsed = parseSvgToContours(text, metrics);
          if (parsed.viewBox.width > 0 && parsed.viewBox.height > 0) {
            vbW = parsed.viewBox.width;
            vbH = parsed.viewBox.height;
          }
        } catch {
          // Use fallback 1000x1000 if SVG has non-path content
        }
        const dataUri = normalizeSvgDataUri(text);
        onAddGhostLayer(activeGlyph.id, {
          nameAr: file.name,
          sourceType: 'uploaded-svg',
          src: dataUri,
          intrinsicWidth: vbW,
          intrinsicHeight: vbH,
          visible: true,
          locked: false,
          opacity: 0.35,
          scale: 1,
          offsetX: 0,
          offsetY: 0,
          rotationDeg: 0,
        });
        onNotice(`تمت إضافة مرجع SVG الشفاف: ${file.name}`);
      } else {
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result ?? ''));
          reader.onerror = () => reject(new Error('تعذر قراءة ملف الصورة.'));
          reader.readAsDataURL(file);
        });

        const dims = await new Promise<{ width: number; height: number }>((resolve) => {
          const img = new Image();
          img.onload = () =>
            resolve({
              width: img.naturalWidth > 0 ? img.naturalWidth : 1000,
              height: img.naturalHeight > 0 ? img.naturalHeight : 1000,
            });
          img.onerror = () => resolve({ width: 1000, height: 1000 });
          img.src = dataUrl;
        });

        onAddGhostLayer(activeGlyph.id, {
          nameAr: file.name,
          sourceType: 'uploaded-image',
          src: dataUrl,
          intrinsicWidth: dims.width,
          intrinsicHeight: dims.height,
          visible: true,
          locked: false,
          opacity: 0.35,
          scale: 1,
          offsetX: 0,
          offsetY: 0,
          rotationDeg: 0,
        });
        onNotice(`تمت إضافة صورة التتبع الشفاف: ${file.name}`);
      }
    } catch (err) {
      onNotice(err instanceof Error ? err.message : 'تعذر تحميل ملف التتبع الشفاف.');
    }
  };

  const handleFitGhostLayer = (ghost: GhostLayer) => {
    const vbW = ghost.intrinsicWidth && ghost.intrinsicWidth > 0 ? ghost.intrinsicWidth : 1000;
    const vbH = ghost.intrinsicHeight && ghost.intrinsicHeight > 0 ? ghost.intrinsicHeight : 1000;
    const baseScale = metrics.unitsPerEm / vbH;
    const baseFontWidth = vbW * baseScale;
    const fitScale = Math.min(1, Math.max(0.15, activeGlyph.advanceWidth / Math.max(1, baseFontWidth)));
    const centerOffsetX = activeGlyph.advanceWidth * 0.5 - baseFontWidth * 0.5;

    onUpdateGhostLayer(
      activeGlyph.id,
      ghost.id,
      {
        scale: Number(fitScale.toFixed(3)),
        offsetX: Math.round(centerOffsetX),
        offsetY: 0,
        rotationDeg: 0,
      },
      { recordHistory: true, labelAr: `توسيط وملاءمة: ${ghost.nameAr}` },
    );
  };

  const handleAddCustomGuide = (e: React.FormEvent) => {
    e.preventDefault();
    const pos = Number.parseFloat(newGuidePos);
    if (!Number.isFinite(pos)) return;
    const angle = Number.parseFloat(newGuideAngle);

    onAddGuide(
      {
        labelAr: newGuideLabel.trim() || 'دليل مخصص',
        orientation: newGuideOrient,
        position: pos,
        angleDeg: newGuideOrient === 'angled' && Number.isFinite(angle) ? angle : undefined,
      },
      newGuideScope,
    );
  };

  const galleryItems =
    galleryGroup === 'letters'
      ? ATABEG_LETTER_ASSETS
      : galleryGroup === 'sheet'
        ? ARCHIVAL_SHEET_ASSETS
        : INSCRIPTION_ASSETS;

  const canJoinEndpoints = (() => {
    if (selectedNodes.length !== 2) return false;
    const [r1, r2] = selectedNodes;
    const c1 = activeLayerObj.contours.find((c) => c.id === r1.contourId);
    const c2 = activeLayerObj.contours.find((c) => c.id === r2.contourId);
    if (!c1 || !c2 || c1.closed || c2.closed) return false;
    const isEnd1 =
      c1.nodes.length > 0 && (c1.nodes[0].id === r1.nodeId || c1.nodes[c1.nodes.length - 1].id === r1.nodeId);
    const isEnd2 =
      c2.nodes.length > 0 && (c2.nodes[0].id === r2.nodeId || c2.nodes[c2.nodes.length - 1].id === r2.nodeId);
    return isEnd1 && isEnd2;
  })();

  return (
    <aside className="inspector-panel" aria-label="لوحة الخصائص والفاحص" data-testid="inspector-panel">
      <div className="inspector-tabs" role="tablist" aria-label="أقسام الفاحص">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'layers'}
          className={`inspector-tab ${activeTab === 'layers' ? 'active' : ''}`}
          onClick={() => onChangeTab('layers')}
          data-testid="inspector-tab-layers"
        >
          الطبقات والشفاف
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'metrics'}
          className={`inspector-tab ${activeTab === 'metrics' ? 'active' : ''}`}
          onClick={() => onChangeTab('metrics')}
          data-testid="inspector-tab-metrics"
        >
          القياسات والريشة
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'node'}
          className={`inspector-tab ${activeTab === 'node' ? 'active' : ''}`}
          onClick={() => onChangeTab('node')}
          data-testid="inspector-tab-node"
        >
          خصائص العقدة
        </button>
      </div>

      <div className="inspector-body">
        {activeTab === 'layers' ? (
          <>
            <section className="panel-section" aria-label="طبقات المتجهات">
              <h3 className="section-title">
                <span>طبقات المحرف</span>
                <span className="mono-ltr" style={{ fontSize: 10, color: 'var(--ink-muted)' }}>
                  {activeGlyph.char}
                </span>
              </h3>

              {(
                [
                  {
                    key: 'letterforms' as const,
                    layer: activeGlyph.layers.letterforms,
                    tag: '#thuluth-letterforms',
                  },
                  {
                    key: 'nuqat' as const,
                    layer: activeGlyph.layers.nuqat,
                    tag: '#nuqat-diamonds',
                  },
                ] as const
              ).map(({ key, layer, tag }) => {
                const isActive = activeLayerId === layer.id;
                return (
                  <div
                    key={layer.id}
                    className={`layer-row ${isActive ? 'active' : ''}`}
                    data-testid={`layer-row-${layer.id}`}
                  >
                    <button
                      type="button"
                      className="btn btn-sm"
                      style={{ flex: 1, justifyContent: 'flex-start', paddingInline: 4 }}
                      onClick={() => onChangeActiveLayer(layer.id)}
                      data-testid={`select-layer-${layer.id}`}
                    >
                      <span>{layer.nameAr}</span>
                      <span
                        className="mono-ltr"
                        style={{ fontSize: 10, color: 'var(--ink-dim)' }}
                      >
                        ({layer.contours.length})
                      </span>
                    </button>

                    <button
                      type="button"
                      className="btn btn-sm btn-surface"
                      aria-pressed={layer.visible}
                      onClick={() =>
                        onUpdateGlyph(
                          activeGlyph.id,
                          (g) => ({
                            ...g,
                            layers: {
                              ...g.layers,
                              [key]: { ...g.layers[key], visible: !g.layers[key].visible },
                            },
                          }),
                          { recordHistory: false },
                        )
                      }
                      title={`${layer.visible ? 'إخفاء' : 'إظهار'} ${tag}`}
                      data-testid={`toggle-visible-${layer.id}`}
                    >
                      {layer.visible ? 'مرئي' : 'مخفي'}
                    </button>

                    <button
                      type="button"
                      className={`btn btn-sm ${layer.locked ? 'btn-danger' : 'btn-surface'}`}
                      aria-pressed={layer.locked}
                      onClick={() =>
                        onUpdateGlyph(
                          activeGlyph.id,
                          (g) => ({
                            ...g,
                            layers: {
                              ...g.layers,
                              [key]: { ...g.layers[key], locked: !g.layers[key].locked },
                            },
                          }),
                          { recordHistory: false },
                        )
                      }
                      title={layer.locked ? 'فتح قفل الطبقة' : 'قفل الطبقة'}
                      data-testid={`toggle-lock-${layer.id}`}
                    >
                      {layer.locked ? 'مقفل' : 'مفتوح'}
                    </button>
                  </div>
                );
              })}
            </section>

            <section className="panel-section" aria-label="التتبع الشفاف والمراجع">
              <div className="section-title">
                <span>التتبع الشفاف (الشفّ)</span>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => ghostUploadRef.current?.click()}
                  data-testid="upload-ghost-btn"
                >
                  + رفع صورة / SVG
                </button>
              </div>

              <input
                ref={ghostUploadRef}
                type="file"
                accept=".png,.jpg,.jpeg,.webp,.svg,image/png,image/jpeg,image/webp,image/svg+xml"
                style={{ display: 'none' }}
                onChange={handleUploadGhostFile}
                data-testid="upload-ghost-input"
              />

              <div className="filter-tabs" style={{ gridTemplateColumns: 'repeat(3, minmax(0, 1fr))' }}>
                <button
                  type="button"
                  className={`filter-tab ${galleryGroup === 'letters' ? 'active' : ''}`}
                  onClick={() => setGalleryGroup('letters')}
                  data-testid="gallery-group-letters"
                >
                  حروف الأتابكي (١١)
                </button>
                <button
                  type="button"
                  className={`filter-tab ${galleryGroup === 'sheet' ? 'active' : ''}`}
                  onClick={() => setGalleryGroup('sheet')}
                  data-testid="gallery-group-sheet"
                >
                  لوحة الحروف
                </button>
                <button
                  type="button"
                  className={`filter-tab ${galleryGroup === 'inscriptions' ? 'active' : ''}`}
                  onClick={() => setGalleryGroup('inscriptions')}
                  data-testid="gallery-group-inscriptions"
                >
                  ألواح النقوش
                </button>
              </div>

              <div className="ghost-gallery" data-testid="ghost-gallery">
                {galleryItems.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className="ghost-preset-btn"
                    onClick={() => handleAddPresetGhost(item)}
                    title={item.descriptionAr}
                    data-testid={`ghost-preset-${item.id}`}
                  >
                    <strong style={{ color: 'var(--gold-bright)', fontWeight: 600 }}>
                      {item.nameAr}
                    </strong>
                    <span className="mono-ltr" style={{ fontSize: 10, color: 'var(--ink-dim)' }}>
                      {Math.round(item.width)}×{Math.round(item.height)}
                    </span>
                  </button>
                ))}
              </div>

              {activeGlyph.ghostLayers.length === 0 ? (
                <p style={{ margin: 0, fontSize: 11, color: 'var(--ink-muted)' }}>
                  اختر مرجعاً من المعرض أعلاه أو ارفع صورة للبدء بالتتبع الشفاف.
                </p>
              ) : (
                activeGlyph.ghostLayers.map((ghost) => (
                  <div
                    key={ghost.id}
                    className="ghost-layer-card"
                    data-testid={`ghost-card-${ghost.id}`}
                  >
                    <div className="field-row">
                      <strong style={{ fontSize: 11, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {ghost.nameAr}
                      </strong>
                      <div style={{ display: 'flex', gap: 4 }}>
                        <button
                          type="button"
                          className="btn btn-sm btn-surface"
                          onClick={() =>
                            onUpdateGhostLayer(activeGlyph.id, ghost.id, { visible: !ghost.visible })
                          }
                          data-testid={`ghost-visible-${ghost.id}`}
                        >
                          {ghost.visible ? 'مرئي' : 'مخفي'}
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm btn-surface"
                          onClick={() =>
                            onUpdateGhostLayer(activeGlyph.id, ghost.id, { locked: !ghost.locked })
                          }
                          data-testid={`ghost-lock-${ghost.id}`}
                        >
                          {ghost.locked ? 'مقفل' : 'قفل'}
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm btn-danger"
                          onClick={() => onRemoveGhostLayer(activeGlyph.id, ghost.id)}
                          aria-label={`حذف طبقة التتبع ${ghost.nameAr}`}
                          data-testid={`ghost-delete-${ghost.id}`}
                        >
                          ✕
                        </button>
                      </div>
                    </div>

                    <div className="field-stack">
                      <label htmlFor={`${ghost.id}-opacity`} className="field-label">
                        الشفافية ({Math.round(ghost.opacity * 100)}%)
                      </label>
                      <input
                        id={`${ghost.id}-opacity`}
                        type="range"
                        min={0.05}
                        max={1}
                        step={0.05}
                        disabled={ghost.locked}
                        value={ghost.opacity}
                        onChange={(e) =>
                          onUpdateGhostLayer(activeGlyph.id, ghost.id, {
                            opacity: Number(e.target.value),
                          })
                        }
                        className="range-control"
                        data-testid={`ghost-opacity-${ghost.id}`}
                      />
                    </div>

                    <div className="field-grid">
                      <div className="field-stack">
                        <label htmlFor={`${ghost.id}-scale`} className="field-label">
                          المقياس
                        </label>
                        <input
                          id={`${ghost.id}-scale`}
                          type="number"
                          min={0.1}
                          max={5}
                          step={0.05}
                          disabled={ghost.locked}
                          value={ghost.scale}
                          onChange={(e) =>
                            onUpdateGhostLayer(activeGlyph.id, ghost.id, {
                              scale: Math.max(0.05, Number(e.target.value) || 1),
                            })
                          }
                          className="studio-input mono-ltr"
                          data-testid={`ghost-scale-${ghost.id}`}
                        />
                      </div>
                      <div className="field-stack">
                        <label htmlFor={`${ghost.id}-rotation`} className="field-label">
                          الدوران (°)
                        </label>
                        <input
                          id={`${ghost.id}-rotation`}
                          type="number"
                          min={-180}
                          max={180}
                          step={1}
                          disabled={ghost.locked}
                          value={ghost.rotationDeg}
                          onChange={(e) =>
                            onUpdateGhostLayer(activeGlyph.id, ghost.id, {
                              rotationDeg: Number(e.target.value) || 0,
                            })
                          }
                          className="studio-input mono-ltr"
                          data-testid={`ghost-rotation-${ghost.id}`}
                        />
                      </div>
                      <div className="field-stack">
                        <label htmlFor={`${ghost.id}-offsetx`} className="field-label">
                          إزاحة X
                        </label>
                        <input
                          id={`${ghost.id}-offsetx`}
                          type="number"
                          step={10}
                          disabled={ghost.locked}
                          value={ghost.offsetX}
                          onChange={(e) =>
                            onUpdateGhostLayer(activeGlyph.id, ghost.id, {
                              offsetX: Number(e.target.value) || 0,
                            })
                          }
                          className="studio-input mono-ltr"
                          data-testid={`ghost-offsetx-${ghost.id}`}
                        />
                      </div>
                      <div className="field-stack">
                        <label htmlFor={`${ghost.id}-offsety`} className="field-label">
                          إزاحة Y
                        </label>
                        <input
                          id={`${ghost.id}-offsety`}
                          type="number"
                          step={10}
                          disabled={ghost.locked}
                          value={ghost.offsetY}
                          onChange={(e) =>
                            onUpdateGhostLayer(activeGlyph.id, ghost.id, {
                              offsetY: Number(e.target.value) || 0,
                            })
                          }
                          className="studio-input mono-ltr"
                          data-testid={`ghost-offsety-${ghost.id}`}
                        />
                      </div>
                    </div>

                    <div style={{ display: 'flex', gap: 6 }}>
                      <button
                        type="button"
                        className="btn btn-sm btn-surface"
                        style={{ flex: 1 }}
                        disabled={ghost.locked}
                        onClick={() => handleFitGhostLayer(ghost)}
                        data-testid={`ghost-fit-${ghost.id}`}
                      >
                        توسيط وملاءمة
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-surface"
                        disabled={ghost.locked}
                        onClick={() =>
                          onUpdateGhostLayer(
                            activeGlyph.id,
                            ghost.id,
                            { scale: 1, offsetX: 0, offsetY: 0, rotationDeg: 0 },
                            { recordHistory: true, labelAr: 'إعادة محاذاة ١:١' },
                          )
                        }
                        title="مطابقة ١:١ مع حقل تصميم الخط"
                      >
                        ١:١
                      </button>
                    </div>
                  </div>
                ))
              )}
            </section>
          </>
        ) : null}

        {activeTab === 'metrics' ? (
          <>
            <section className="panel-section" aria-label="قياسات المحرف">
              <h3 className="section-title">قياسات المحرف ({activeGlyph.char})</h3>
              <div className="field-stack">
                <label htmlFor={advId} className="field-label">
                  عرض المحرف (UPM)
                </label>
                <input
                  id={advId}
                  type="number"
                  min={100}
                  max={4000}
                  step={10}
                  value={activeGlyph.advanceWidth}
                  onChange={(e) =>
                    onUpdateGlyph(
                      activeGlyph.id,
                      { advanceWidth: Math.max(100, Number(e.target.value) || 100) },
                      { recordHistory: true, labelAr: 'تعديل عرض المحرف' },
                    )
                  }
                  className="studio-input mono-ltr"
                  data-testid="metric-advance-width"
                />
              </div>

              <div className="field-grid">
                <div className="field-stack">
                  <label htmlFor={lsbId} className="field-label">
                    الهامش الأيسر (LSB)
                  </label>
                  <input
                    id={lsbId}
                    type="number"
                    step={5}
                    value={activeGlyph.leftSideBearing}
                    onChange={(e) =>
                      onUpdateGlyph(
                        activeGlyph.id,
                        { leftSideBearing: Number(e.target.value) || 0 },
                        { recordHistory: true, labelAr: 'تعديل الهامش الأيسر' },
                      )
                    }
                    className="studio-input mono-ltr"
                    data-testid="metric-lsb"
                  />
                </div>
                <div className="field-stack">
                  <label htmlFor={rsbId} className="field-label">
                    الهامش الأيمن (RSB)
                  </label>
                  <input
                    id={rsbId}
                    type="number"
                    step={5}
                    value={activeGlyph.rightSideBearing}
                    onChange={(e) =>
                      onUpdateGlyph(
                        activeGlyph.id,
                        { rightSideBearing: Number(e.target.value) || 0 },
                        { recordHistory: true, labelAr: 'تعديل الهامش الأيمن' },
                      )
                    }
                    className="studio-input mono-ltr"
                    data-testid="metric-rsb"
                  />
                </div>
              </div>
            </section>

            <section className="panel-section" aria-label="الريشة والنقطة">
              <h3 className="section-title">قلم القصب وختم النقطة</h3>

              <div className="field-stack">
                <label htmlFor={nuqtaSizeId} className="field-label">
                  مقياس النقطة (وحدة / نقطة): {metrics.nuqtaSize}
                </label>
                <input
                  id={nuqtaSizeId}
                  type="range"
                  min={18}
                  max={90}
                  step={1}
                  value={metrics.nuqtaSize}
                  onChange={(e) =>
                    onUpdateMetrics(
                      { nuqtaSize: Number(e.target.value) },
                      { recordHistory: false },
                    )
                  }
                  className="range-control"
                  data-testid="metric-nuqta-size"
                />
              </div>

              <div className="field-stack">
                <span className="field-label">عدد النقاط عند الختم</span>
                <div className="position-buttons" style={{ gridTemplateColumns: 'repeat(3, minmax(0, 1fr))' }}>
                  {([1, 2, 3] as const).map((cnt) => (
                    <button
                      key={cnt}
                      type="button"
                      className={`position-btn ${nuqtaCount === cnt ? 'active' : ''}`}
                      onClick={() => onChangeNuqtaCount(cnt)}
                      data-testid={`nuqta-count-${cnt}`}
                    >
                      {cnt === 1 ? '١ نقطة' : cnt === 2 ? '٢ نقطتان' : '٣ نقاط'}
                    </button>
                  ))}
                </div>
              </div>

              <div className="field-stack">
                <label htmlFor={qalamAngleId} className="field-label">
                  زاوية قلم القصب ({metrics.qalamAngleDeg}°)
                </label>
                <input
                  id={qalamAngleId}
                  type="range"
                  min={30}
                  max={75}
                  step={1}
                  value={metrics.qalamAngleDeg}
                  onChange={(e) =>
                    onUpdateMetrics(
                      { qalamAngleDeg: Number(e.target.value) },
                      { recordHistory: false },
                    )
                  }
                  className="range-control"
                  data-testid="metric-qalam-angle"
                />
              </div>

              <div className="field-stack">
                <label htmlFor={qalamWidthId} className="field-label">
                  عرض سنّ القلم ({metrics.qalamWidth})
                </label>
                <input
                  id={qalamWidthId}
                  type="range"
                  min={10}
                  max={120}
                  step={1}
                  value={metrics.qalamWidth}
                  onChange={(e) =>
                    onUpdateMetrics(
                      { qalamWidth: Number(e.target.value) },
                      { recordHistory: false },
                    )
                  }
                  className="range-control"
                  data-testid="metric-qalam-width"
                />
              </div>
            </section>

            <section className="panel-section" aria-label="الأدلة المخصصة">
              <h3 className="section-title">الأدلة المخصصة</h3>
              <form onSubmit={handleAddCustomGuide} className="field-stack">
                <div className="field-grid">
                  <div className="field-stack">
                    <label htmlFor={guideLabelId} className="field-label">
                      تسمية الدليل
                    </label>
                    <input
                      id={guideLabelId}
                      type="text"
                      className="studio-input"
                      value={newGuideLabel}
                      onChange={(e) => setNewGuideLabel(e.target.value)}
                    />
                  </div>
                  <div className="field-stack">
                    <label htmlFor={guideOrientId} className="field-label">
                      الاتجاه
                    </label>
                    <select
                      id={guideOrientId}
                      className="studio-select"
                      value={newGuideOrient}
                      onChange={(e) => setNewGuideOrient(e.target.value as Guide['orientation'])}
                    >
                      <option value="horizontal">أفقي</option>
                      <option value="vertical">عمودي</option>
                      <option value="angled">مائل</option>
                    </select>
                  </div>
                </div>

                <div className="field-grid">
                  <div className="field-stack">
                    <label htmlFor={guidePosId} className="field-label">
                      الموضع
                    </label>
                    <input
                      id={guidePosId}
                      type="number"
                      className="studio-input mono-ltr"
                      value={newGuidePos}
                      onChange={(e) => setNewGuidePos(e.target.value)}
                    />
                  </div>
                  {newGuideOrient === 'angled' ? (
                    <div className="field-stack">
                      <label htmlFor={guideAngleId} className="field-label">
                        الزاوية (°)
                      </label>
                      <input
                        id={guideAngleId}
                        type="number"
                        className="studio-input mono-ltr"
                        value={newGuideAngle}
                        onChange={(e) => setNewGuideAngle(e.target.value)}
                      />
                    </div>
                  ) : (
                    <div className="field-stack">
                      <span className="field-label">النطاق</span>
                      <select
                        aria-label="نطاق الدليل"
                        className="studio-select"
                        value={newGuideScope}
                        onChange={(e) => setNewGuideScope(e.target.value as 'glyph' | 'global')}
                      >
                        <option value="glyph">هذا المحرف</option>
                        <option value="global">كل المشروع</option>
                      </select>
                    </div>
                  )}
                </div>

                <button type="submit" className="btn btn-sm btn-surface" data-testid="add-guide-btn">
                  + إضافة دليل
                </button>
              </form>

              {activeGlyph.guides.map((g) => (
                <div key={g.id} className="layer-row">
                  <span style={{ fontSize: 11 }}>
                    {g.labelAr} ({Math.round(g.position)})
                  </span>
                  <button
                    type="button"
                    className="btn btn-sm btn-danger"
                    onClick={() => onRemoveGuide(g.id, 'glyph')}
                    aria-label={`حذف الدليل ${g.labelAr}`}
                  >
                    ✕
                  </button>
                </div>
              ))}
              {globalGuides.map((g) => (
                <div key={g.id} className="layer-row">
                  <span style={{ fontSize: 11 }}>
                    [عام] {g.labelAr} ({Math.round(g.position)})
                  </span>
                  <button
                    type="button"
                    className="btn btn-sm btn-danger"
                    onClick={() => onRemoveGuide(g.id, 'global')}
                    aria-label={`حذف الدليل العام ${g.labelAr}`}
                  >
                    ✕
                  </button>
                </div>
              ))}
            </section>
          </>
        ) : null}

        {activeTab === 'node' ? (
          <>
            <section className="panel-section" aria-label="بيانات العقدة المحددة">
              <h3 className="section-title">
                <span>العقدة المحددة</span>
                <span style={{ fontSize: 11, color: 'var(--ink-muted)' }}>
                  ({selectedNodes.length} محددة)
                </span>
              </h3>

              {primaryNode ? (
                <>
                  <div className="field-grid">
                    <div className="field-stack">
                      <label htmlFor={nodeXId} className="field-label">
                        إحداثي X
                      </label>
                      <input
                        id={nodeXId}
                        type="number"
                        step={1}
                        value={Math.round(primaryNode.x)}
                        onChange={(e) =>
                          onUpdateSelectedNodeCoords(
                            Number(e.target.value) || 0,
                            primaryNode.y,
                          )
                        }
                        className="studio-input mono-ltr"
                        data-testid="node-x-input"
                      />
                    </div>
                    <div className="field-stack">
                      <label htmlFor={nodeYId} className="field-label">
                        إحداثي Y
                      </label>
                      <input
                        id={nodeYId}
                        type="number"
                        step={1}
                        value={Math.round(primaryNode.y)}
                        onChange={(e) =>
                          onUpdateSelectedNodeCoords(
                            primaryNode.x,
                            Number(e.target.value) || 0,
                          )
                        }
                        className="studio-input mono-ltr"
                        data-testid="node-y-input"
                      />
                    </div>
                  </div>

                  <div className="field-stack">
                    <span className="field-label">نوع العقدة</span>
                    <div
                      className="position-buttons"
                      style={{ gridTemplateColumns: 'repeat(3, minmax(0, 1fr))' }}
                    >
                      {(
                        [
                          { id: 'corner', label: 'زاوية' },
                          { id: 'smooth', label: 'سلس' },
                          { id: 'symmetric', label: 'متناظر' },
                        ] as const
                      ).map((t) => (
                        <button
                          key={t.id}
                          type="button"
                          className={`position-btn ${primaryNode.type === t.id ? 'active' : ''}`}
                          onClick={() => onChangeSelectedNodeType(t.id)}
                          data-testid={`node-type-${t.id}`}
                        >
                          {t.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="field-grid">
                    <button
                      type="button"
                      className="btn btn-sm btn-surface"
                      onClick={onReverseSelectedContour}
                      data-testid="contour-reverse-btn"
                    >
                      عكس الاتجاه
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm btn-surface"
                      onClick={onToggleCloseSelectedContour}
                      data-testid="contour-toggle-close-btn"
                    >
                      {primaryContour?.closed ? 'فتح المسار' : 'إغلاق المسار'}
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm btn-surface"
                      onClick={onSplitSelectedSegment}
                      data-testid="contour-split-btn"
                    >
                      تقسيم الضلع
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm btn-surface"
                      disabled={!canJoinEndpoints}
                      onClick={onJoinOpenEndpoints}
                      data-testid="contour-join-btn"
                    >
                      وصل الطرفين
                    </button>
                  </div>

                  <button
                    type="button"
                    className="btn btn-sm btn-danger"
                    onClick={onDeleteSelectedNodes}
                    data-testid="delete-nodes-btn"
                  >
                    حذف العقدة المحددة (Delete)
                  </button>
                </>
              ) : (
                <p style={{ margin: 0, fontSize: 12, color: 'var(--ink-muted)' }}>
                  حدد عقدة على اللوحة باستخدام أداة «تحديد العقد» لتعديل إحداثياتها ونوعها.
                </p>
              )}
            </section>

            <section className="panel-section" aria-label="تحسين المسارات">
              <h3 className="section-title">معالجة المسارات السريعة</h3>
              <button
                type="button"
                className="btn btn-sm btn-surface"
                onClick={onAutoSimplify}
              >
                تبسيط وتنظيف المسارات
              </button>
              <button
                type="button"
                className="btn btn-sm btn-surface"
                onClick={onAutoExtremes}
              >
                إضافة نقاط التطرف
              </button>
            </section>
          </>
        ) : null}
      </div>
    </aside>
  );
}
