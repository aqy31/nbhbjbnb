import type { CanvasViewport, FontMetrics, GhostLayer } from '../types/project';

export interface GhostLayerViewProps {
  ghostLayers: GhostLayer[];
  metrics: FontMetrics;
  viewport: CanvasViewport;
}

/**
 * Renders ghost-tracing reference layers inside the VectorCanvas SVG.
 * Base alignment contract (at scale = 1, offsetX = 0, offsetY = 0, rotationDeg = 0):
 * - baseScale = metrics.unitsPerEm / vbH
 * - Left edge at fontX = 0
 * - Top edge at fontY = metrics.ascender (800)
 * - Bottom edge at fontY = metrics.descender (-200)
 */
export function GhostLayerView({ ghostLayers, metrics, viewport }: GhostLayerViewProps) {
  const { panX, panY, zoom } = viewport;

  return (
    <g className="ghost-layers-group" data-testid="ghost-layers-group" pointerEvents="none">
      {ghostLayers.map((layer) => {
        if (!layer.visible || !layer.src) return null;

        const vbW = layer.intrinsicWidth && layer.intrinsicWidth > 0 ? layer.intrinsicWidth : 1000;
        const vbH = layer.intrinsicHeight && layer.intrinsicHeight > 0 ? layer.intrinsicHeight : 1000;
        const baseScale = metrics.unitsPerEm / vbH;

        const baseFontWidth = vbW * baseScale;
        const baseFontHeight = vbH * baseScale; // == metrics.unitsPerEm

        const safeScale = Number.isFinite(layer.scale) && layer.scale > 0 ? layer.scale : 1;
        const scaledFontWidth = baseFontWidth * safeScale;
        const scaledFontHeight = baseFontHeight * safeScale;

        // Scale around the center of the base alignment box so scale=1, offset=0, rot=0
        // lands at left=0, top=ascender, bottom=descender identically.
        const baseCenterFontX = baseFontWidth * 0.5 + layer.offsetX;
        const baseCenterFontY = metrics.ascender - baseFontHeight * 0.5 + layer.offsetY;

        const screenW = scaledFontWidth * zoom;
        const screenH = scaledFontHeight * zoom;
        const screenCenterX = panX + baseCenterFontX * zoom;
        const screenCenterY = panY - baseCenterFontY * zoom;

        const screenX = screenCenterX - screenW * 0.5;
        const screenY = screenCenterY - screenH * 0.5;

        const rotation = Number.isFinite(layer.rotationDeg) ? -layer.rotationDeg : 0;
        const transform =
          rotation !== 0
            ? `rotate(${rotation} ${screenCenterX} ${screenCenterY})`
            : undefined;

        return (
          <image
            key={layer.id}
            data-testid={`ghost-layer-${layer.id}`}
            href={layer.src}
            x={screenX}
            y={screenY}
            width={Math.max(1, screenW)}
            height={Math.max(1, screenH)}
            opacity={Math.max(0.05, Math.min(1, layer.opacity))}
            preserveAspectRatio="none"
            transform={transform}
            pointerEvents="none"
          />
        );
      })}
    </g>
  );
}
