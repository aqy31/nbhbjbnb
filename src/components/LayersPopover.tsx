import { useEffect, useRef } from 'react';
import type { GhostLayer, Glyph, GlyphLayerId } from '../types/project';
import { IconEye, IconEyeOff, IconImage, IconLayers, IconCheck } from './Icons';

export interface LayersPopoverProps {
  open: boolean;
  onClose: () => void;
  glyph: Glyph;
  activeLayerId: GlyphLayerId;
  onSelectActiveLayer: (layerId: GlyphLayerId) => void;
  onToggleLayerVisible: (layerId: GlyphLayerId) => void;
  onToggleLayerLock: (layerId: GlyphLayerId) => void;
  onUpdateGhostLayer: (ghostId: string, patch: Partial<GhostLayer>) => void;
  onRemoveGhostLayer: (ghostId: string) => void;
  onImportTraceImage: () => void;
  onOpenFullInspector: () => void;
}

export function LayersPopover({
  open,
  onClose,
  glyph,
  activeLayerId,
  onSelectActiveLayer,
  onToggleLayerVisible,
  onToggleLayerLock,
  onUpdateGhostLayer,
  onRemoveGhostLayer,
  onImportTraceImage,
  onOpenFullInspector,
}: LayersPopoverProps) {
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        // Ignore clicks on the toolbar button that toggles us
        if ((e.target as Element)?.closest?.('[data-testid="toggle-inspector-panel"]')) return;
        onClose();
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, onClose]);

  if (!open) return null;

  const layersList: {
    id: GlyphLayerId;
    name: string;
    subtitle: string;
    count: number;
    visible: boolean;
    locked: boolean;
  }[] = [
    {
      id: 'nuqat-diamonds',
      name: 'النقاط المعيّنة',
      subtitle: 'طبقة النقاط والتشكيل',
      count: glyph.layers.nuqat.contours.length,
      visible: glyph.layers.nuqat.visible,
      locked: glyph.layers.nuqat.locked,
    },
    {
      id: 'thuluth-letterforms',
      name: 'جسم الحرف',
      subtitle: 'الخطوط والمنحنيات الأساسية',
      count: glyph.layers.letterforms.contours.length,
      visible: glyph.layers.letterforms.visible,
      locked: glyph.layers.letterforms.locked,
    },
  ];

  return (
    <div
      ref={ref}
      className="procreate-layers-popover"
      role="dialog"
      aria-label="الطبقات"
      data-testid="procreate-layers-popover"
    >
      <div className="plp-header">
        <div className="plp-title">
          <IconLayers size={16} />
          <span>الطبقات</span>
        </div>
        <button
          type="button"
          className="plp-add-btn"
          onClick={() => {
            onClose();
            onImportTraceImage();
          }}
          title="إضافة صورة للرسم فوقها"
        >
          <IconImage size={14} />
          <span>+ صورة للشفّ</span>
        </button>
      </div>

      <div className="plp-list">
        {layersList.map((layer) => {
          const isActive = activeLayerId === layer.id;
          return (
            <div
              key={layer.id}
              className={`plp-card ${isActive ? 'active' : ''}`}
              onClick={() => onSelectActiveLayer(layer.id)}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onSelectActiveLayer(layer.id);
                }
              }}
              data-testid={`plp-layer-${layer.id}`}
            >
              <div className="plp-card-main">
                <div className="plp-thumb">{layer.id === 'nuqat-diamonds' ? '◆' : glyph.char}</div>
                <div className="plp-meta">
                  <div className="plp-name">
                    <span>{layer.name}</span>
                    {isActive ? <IconCheck size={14} className="plp-active-check" /> : null}
                  </div>
                  <span className="plp-sub">
                    {layer.subtitle} · {layer.count} عنصر
                  </span>
                </div>
              </div>

              <div className="plp-actions" onClick={(e) => e.stopPropagation()}>
                <button
                  type="button"
                  className={`plp-icon-btn ${layer.visible ? 'on' : ''}`}
                  onClick={() => onToggleLayerVisible(layer.id)}
                  title={layer.visible ? 'إخفاء الطبقة' : 'إظهار الطبقة'}
                >
                  {layer.visible ? <IconEye size={15} /> : <IconEyeOff size={15} />}
                </button>
                <button
                  type="button"
                  className={`plp-icon-btn ${layer.locked ? 'warn' : ''}`}
                  onClick={() => onToggleLayerLock(layer.id)}
                  title={layer.locked ? 'فتح قفل الطبقة' : 'قفل الطبقة'}
                  style={{ fontSize: 11, fontWeight: 600 }}
                >
                  {layer.locked ? 'مقفل' : 'قفل'}
                </button>
              </div>
            </div>
          );
        })}

        {glyph.ghostLayers.length > 0 ? (
          <div className="plp-section-label">صور التتبع الشفاف (الشفّ)</div>
        ) : null}

        {glyph.ghostLayers.map((ghost) => (
          <div key={ghost.id} className="plp-card ghost">
            <div className="plp-card-main">
              <div className="plp-thumb img-thumb">
                <img src={ghost.src} alt="" />
              </div>
              <div className="plp-meta">
                <div className="plp-name">{ghost.nameAr}</div>
                <input
                  type="range"
                  min={0.05}
                  max={1}
                  step={0.05}
                  value={ghost.opacity}
                  onChange={(e) =>
                    onUpdateGhostLayer(ghost.id, { opacity: Number(e.target.value) })
                  }
                  className="plp-slider"
                  title={`الشفافية ${Math.round(ghost.opacity * 100)}%`}
                />
              </div>
            </div>

            <div className="plp-actions">
              <button
                type="button"
                className={`plp-icon-btn ${ghost.visible ? 'on' : ''}`}
                onClick={() => onUpdateGhostLayer(ghost.id, { visible: !ghost.visible })}
                title={ghost.visible ? 'إخفاء' : 'إظهار'}
              >
                {ghost.visible ? <IconEye size={15} /> : <IconEyeOff size={15} />}
              </button>
              <button
                type="button"
                className="plp-icon-btn danger"
                onClick={() => onRemoveGhostLayer(ghost.id)}
                title="حذف الصورة"
              >
                ✕
              </button>
            </div>
          </div>
        ))}
      </div>

      <button
        type="button"
        className="plp-footer-btn"
        onClick={() => {
          onClose();
          onOpenFullInspector();
        }}
      >
        المراجع المملوكية والقياسات المتقدمة…
      </button>
    </div>
  );
}
