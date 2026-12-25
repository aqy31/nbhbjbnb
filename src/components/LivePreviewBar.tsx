import { useMemo, useState } from 'react';
import { resolveArabicTextToGlyphRuns } from '../data/arabicCatalog';
import { contourToSvgPathD } from '../geometry/bezier';
import type { FontMetrics, Glyph } from '../types/project';

export interface LivePreviewBarProps {
  previewText: string;
  onChangePreviewText: (text: string) => void;
  glyphs: Record<string, Glyph>;
  metrics: FontMetrics;
}

export function LivePreviewBar({
  previewText,
  onChangePreviewText,
  glyphs,
  metrics,
}: LivePreviewBarProps) {
  const [collapsed, setCollapsed] = useState(false);
  const [fontSizePx, setFontSizePx] = useState(64);
  const [paperBg, setPaperBg] = useState(true);

  const { runs, totalWidth } = useMemo(
    () => resolveArabicTextToGlyphRuns(previewText, glyphs),
    [previewText, glyphs],
  );

  const viewWidth = Math.max(420, totalWidth);
  const viewHeight = Math.max(200, metrics.unitsPerEm);
  const svgHeight = Math.max(36, Math.min(96, fontSizePx));
  const svgWidth = Math.max(160, (viewWidth / viewHeight) * svgHeight);
  const baselineY = metrics.ascender - metrics.baseline;

  return (
    <footer
      className={`preview-bar ${collapsed ? 'collapsed' : ''}`}
      aria-label="شريط المعاينة النصية المباشرة"
      data-testid="live-preview-bar"
    >
      <div className="preview-header">
        <div className="topbar-group">
          <button
            type="button"
            className="btn btn-sm btn-surface"
            aria-expanded={!collapsed}
            onClick={() => setCollapsed((prev) => !prev)}
            data-testid="preview-collapse-btn"
          >
            <span aria-hidden="true">{collapsed ? '▴' : '▾'}</span>
            <span>معاينة النص المباشر</span>
          </button>

          <label htmlFor="live-preview-text-input" className="sr-only">
            نص المعاينة العربية
          </label>
          <input
            id="live-preview-text-input"
            type="text"
            dir="rtl"
            className="studio-input preview-input"
            value={previewText}
            onChange={(e) => onChangePreviewText(e.target.value)}
            placeholder="اكتب نصاً عربياً للمعاينة (مثال: أبجد هوز حطي لا)..."
            data-testid="preview-text-input"
          />
        </div>

        <div className="topbar-group">
          <label htmlFor="preview-size-slider" className="field-label">
            الحجم ({fontSizePx} <span className="mono-ltr">px</span>)
          </label>
          <input
            id="preview-size-slider"
            type="range"
            min={36}
            max={96}
            step={2}
            value={fontSizePx}
            onChange={(e) => setFontSizePx(Number(e.target.value))}
            style={{ inlineSize: 96 }}
            data-testid="preview-size-slider"
          />

          <button
            type="button"
            className={`btn btn-sm ${paperBg ? 'active' : 'btn-surface'}`}
            aria-pressed={paperBg}
            onClick={() => setPaperBg(true)}
            data-testid="preview-bg-paper"
          >
            ورقي
          </button>
          <button
            type="button"
            className={`btn btn-sm ${!paperBg ? 'active' : 'btn-surface'}`}
            aria-pressed={!paperBg}
            onClick={() => setPaperBg(false)}
            data-testid="preview-bg-dark"
          >
            داكن
          </button>
        </div>
      </div>

      {!collapsed ? (
        <div
          className={`preview-canvas-wrap ${paperBg ? 'paper' : 'ink'}`}
          data-testid="preview-canvas-wrap"
        >
          <svg
            width={svgWidth}
            height={svgHeight}
            viewBox={`0 0 ${viewWidth} ${viewHeight}`}
            role="img"
            aria-label={`معاينة النص: ${previewText}`}
            data-testid="live-preview-svg"
            style={{ display: 'block', overflow: 'visible', flexShrink: 0 }}
          >
            <line
              x1={0}
              y1={baselineY}
              x2={viewWidth}
              y2={baselineY}
              stroke="currentColor"
              strokeOpacity={0.14}
              strokeDasharray="10 8"
              strokeWidth={3}
            />

            {runs.map((run) => {
              if (!run.glyph || run.isPlaceholder) {
                if (!run.char.trim()) return null;
                const pad = 28;
                const slotX = run.cursorX + pad;
                const slotW = Math.max(40, run.advanceWidth - pad * 2);
                const slotTop = metrics.ascender - metrics.capHeight;
                const slotH = metrics.capHeight - metrics.baseline + 60;
                return (
                  <g
                    key={`${run.index}-${run.char}`}
                    data-testid={`preview-placeholder-${run.index}`}
                  >
                    <rect
                      x={slotX}
                      y={slotTop}
                      width={slotW}
                      height={slotH}
                      rx={18}
                      fill="none"
                      stroke="currentColor"
                      strokeOpacity={0.22}
                      strokeDasharray="16 14"
                      strokeWidth={4}
                    />
                    <text
                      x={run.cursorX + run.advanceWidth * 0.5}
                      y={baselineY - 120}
                      textAnchor="middle"
                      fill="currentColor"
                      fillOpacity={0.34}
                      fontSize={280}
                    >
                      {run.char}
                    </text>
                  </g>
                );
              }

              const toSvg = (pt: { x: number; y: number }) => ({
                x: pt.x + run.cursorX,
                y: metrics.ascender - pt.y,
              });

              const letterD = run.glyph.layers.letterforms.contours
                .map((c) => contourToSvgPathD(c, toSvg))
                .filter(Boolean)
                .join(' ');

              const nuqatD = run.glyph.layers.nuqat.contours
                .map((c) => contourToSvgPathD(c, toSvg))
                .filter(Boolean)
                .join(' ');

              return (
                <g
                  key={`${run.index}-${run.glyph.id}`}
                  data-testid={`preview-run-${run.index}`}
                  data-position={run.resolvedPosition}
                >
                  {letterD ? (
                    <path d={letterD} fill="currentColor" fillRule="evenodd" />
                  ) : null}
                  {nuqatD ? <path d={nuqatD} fill="currentColor" /> : null}
                </g>
              );
            })}
          </svg>
        </div>
      ) : null}
    </footer>
  );
}
