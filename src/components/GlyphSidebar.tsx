import { useMemo, useState } from 'react';
import {
  getBaseGlyphId,
  getCatalogEntryForGlyphId,
  getJoiningClass,
  glyphHasContours,
  STARTER_ARABIC_CATALOG,
} from '../data/arabicCatalog';
import { ATABEG_LETTER_ASSETS } from '../data/referenceCatalog';
import { contourToSvgPathD, contoursBounds } from '../geometry/bezier';
import { parseSvgToContours } from '../io/svgParser';
import type { UpdateActionOptions } from '../state/projectStore';
import type { ArabicPosition, FontMetrics, Glyph } from '../types/project';

type CategoryFilter = 'all' | 'alphabet' | 'positional' | 'custom';

export interface GlyphSidebarProps {
  glyphs: Record<string, Glyph>;
  glyphOrder: string[];
  activeGlyph: Glyph;
  metrics: FontMetrics;
  onSelectGlyph: (glyphId: string) => void;
  onSelectOrCreatePosition: (baseGlyphId: string, position: ArabicPosition) => void;
  onOpenAddGlyph: () => void;
  onPushHistory: (labelAr?: string) => void;
  onUpdateGlyph: (
    glyphId: string,
    updater: Partial<Glyph> | ((glyph: Glyph) => Glyph),
    options?: UpdateActionOptions,
  ) => void;
  onNotice: (messageAr: string) => void;
}

const STARTER_IDS = new Set(STARTER_ARABIC_CATALOG.map((item) => item.id));

const POSITIONS: ReadonlyArray<{ id: 'isolated' | 'initial' | 'medial' | 'final'; labelAr: string }> = [
  { id: 'isolated', labelAr: 'منفرد' },
  { id: 'initial', labelAr: 'بداية' },
  { id: 'medial', labelAr: 'وسط' },
  { id: 'final', labelAr: 'نهاية' },
];

function GlyphMiniaturePreview({ glyph, metrics }: { glyph: Glyph; metrics: FontMetrics }) {
  const hasVectors = glyphHasContours(glyph);
  if (!hasVectors) {
    return (
      <span className="glyph-char-preview" aria-hidden="true">
        {glyph.char}
      </span>
    );
  }

  const allContours = [
    ...glyph.layers.letterforms.contours,
    ...glyph.layers.nuqat.contours,
  ];
  const bounds = contoursBounds(allContours);
  const minX = bounds ? Math.min(0, Math.floor(bounds.minX)) : 0;
  const maxX = bounds ? Math.max(glyph.advanceWidth, Math.ceil(bounds.maxX)) : glyph.advanceWidth;
  const spanX = Math.max(120, maxX - minX);
  const padX = Math.round(spanX * 0.08);
  const vbX = minX - padX;
  const vbW = spanX + padX * 2;
  const vbH = metrics.unitsPerEm;

  const toSvg = (pt: { x: number; y: number }) => ({
    x: pt.x,
    y: metrics.ascender - pt.y,
  });

  const letterPath = glyph.layers.letterforms.contours
    .map((c) => contourToSvgPathD(c, toSvg))
    .filter(Boolean)
    .join(' ');

  const nuqatPath = glyph.layers.nuqat.contours
    .map((c) => contourToSvgPathD(c, toSvg))
    .filter(Boolean)
    .join(' ');

  return (
    <svg
      width="42"
      height="42"
      viewBox={`${vbX} 0 ${vbW} ${vbH}`}
      aria-hidden="true"
      style={{ display: 'block', overflow: 'visible' }}
    >
      {letterPath ? (
        <path d={letterPath} fill="currentColor" fillRule="evenodd" />
      ) : null}
      {nuqatPath ? <path d={nuqatPath} fill="var(--gold-bright)" /> : null}
    </svg>
  );
}

export function GlyphSidebar({
  glyphs,
  glyphOrder,
  activeGlyph,
  metrics,
  onSelectGlyph,
  onSelectOrCreatePosition,
  onOpenAddGlyph,
  onPushHistory,
  onUpdateGlyph,
  onNotice,
}: GlyphSidebarProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [category, setCategory] = useState<CategoryFilter>('all');
  const [manualOverride, setManualOverride] = useState(false);
  const [importingAtabeg, setImportingAtabeg] = useState(false);

  const joiningClass = getJoiningClass(activeGlyph.char);
  const isRightJoining = joiningClass === 'right';
  const activeBaseId = getBaseGlyphId(activeGlyph.id);

  const filteredGlyphs = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    const list: Glyph[] = [];

    for (const id of glyphOrder) {
      const glyph = glyphs[id];
      if (!glyph) continue;

      const isPositional =
        glyph.position === 'initial' || glyph.position === 'medial' || glyph.position === 'final';
      const isStarter = STARTER_IDS.has(glyph.id);

      if (category === 'alphabet' && !isStarter) continue;
      if (category === 'positional' && !isPositional) continue;
      if (category === 'custom' && (isStarter || isPositional)) continue;

      if (query) {
        const unicodeStr = glyph.unicode !== null ? glyph.unicode.toString(16).toLowerCase() : '';
        const haystack = `${glyph.nameAr} ${glyph.char} ${glyph.id} ${unicodeStr}`.toLowerCase();
        if (!haystack.includes(query)) continue;
      }

      list.push(glyph);
    }
    return list;
  }, [glyphs, glyphOrder, category, searchQuery]);

  const handleImportAtabeg = async () => {
    if (importingAtabeg) return;
    setImportingAtabeg(true);
    try {
      const results = await Promise.all(
        ATABEG_LETTER_ASSETS.map(async (asset) => {
          const resp = await fetch(asset.src);
          if (!resp.ok) {
            throw new Error(`تعذر تحميل ${asset.nameAr}`);
          }
          const svgText = await resp.text();
          return { asset, svgText };
        }),
      );

      onPushHistory('استيراد حروف الأتابكي (١١ حرفاً)');
      let importedCount = 0;

      for (const { asset, svgText } of results) {
        const targetId = asset.glyphIdHint;
        if (!targetId || !glyphs[targetId]) continue;
        const parsed = parseSvgToContours(svgText, metrics);
        onUpdateGlyph(
          targetId,
          (g) => ({
            ...g,
            layers: {
              letterforms: {
                ...g.layers.letterforms,
                contours: parsed.letterforms,
              },
              nuqat: {
                ...g.layers.nuqat,
                contours: parsed.nuqat,
              },
            },
          }),
          { recordHistory: false },
        );
        importedCount += 1;
      }

      onNotice(`تم استيراد ${importedCount} حرفاً من مجموعة الثلث الأتابكي بنجاح.`);
    } catch (err) {
      onNotice(
        err instanceof Error ? err.message : 'تعذر استيراد حروف الأتابكي المرجعية.',
      );
    } finally {
      setImportingAtabeg(false);
    }
  };

  return (
    <aside className="glyph-sidebar" aria-label="قائمة المحارف العربية" data-testid="glyph-sidebar">
      <div className="sidebar-header">
        <div className="sidebar-title-row">
          <h2 className="sidebar-title">المحارف العربية</h2>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={onOpenAddGlyph}
            data-testid="add-custom-glyph-btn"
          >
            + إضافة حرف / تركيب
          </button>
        </div>

        <label htmlFor="glyph-search-input" className="sr-only">
          ابحث عن حرف أو تركيب
        </label>
        <input
          id="glyph-search-input"
          type="search"
          className="studio-input"
          placeholder="ابحث بالاسم أو الحرف أو الترميز..."
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          data-testid="glyph-search-input"
        />

        <div className="filter-tabs" role="tablist" aria-label="تصفية فئة المحارف">
          {(
            [
              { id: 'all', label: 'كل الحروف' },
              { id: 'alphabet', label: 'الأبجدية' },
              { id: 'positional', label: 'موضعية' },
              { id: 'custom', label: 'مخصص' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={category === tab.id}
              className={`filter-tab ${category === tab.id ? 'active' : ''}`}
              onClick={() => setCategory(tab.id)}
              data-testid={`filter-tab-${tab.id}`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <button
          type="button"
          className="btn btn-surface btn-sm"
          disabled={importingAtabeg}
          onClick={handleImportAtabeg}
          data-testid="import-atabeg-11-btn"
          title="استيراد ملفات الحروف الأتابكية الإحدى عشرة من المراجع الجاهزة"
        >
          {importingAtabeg ? 'جارٍ الاستيراد...' : 'استيراد حروف الأتابكي (١١ حرفاً)'}
        </button>
      </div>

      <div className="position-strip" data-testid="positional-selector">
        <div className="position-hint">
          <span>الشكل الموضعي ({activeGlyph.char}):</span>
          {isRightJoining ? (
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={manualOverride}
                onChange={(e) => setManualOverride(e.target.checked)}
                data-testid="positional-override-toggle"
              />
              <span>تجاوز يدوي</span>
            </label>
          ) : null}
        </div>

        <div className="position-buttons">
          {POSITIONS.map((pos) => {
            const isActivePos =
              activeGlyph.position === pos.id ||
              (pos.id === 'isolated' && activeGlyph.position === 'ligature');
            const restricted = isRightJoining && (pos.id === 'initial' || pos.id === 'medial');
            const isDisabled = restricted && !manualOverride;

            return (
              <button
                key={pos.id}
                type="button"
                className={`position-btn ${isActivePos ? 'active' : ''}`}
                disabled={isDisabled}
                title={
                  restricted
                    ? 'حرف يميني الاتصال لا يتصل بما بعده في الوضع القياسي'
                    : `التحرير في موضع: ${pos.labelAr}`
                }
                data-testid={`pos-btn-${pos.id}`}
                onClick={() => onSelectOrCreatePosition(activeBaseId, pos.id)}
              >
                {pos.labelAr}
              </button>
            );
          })}
        </div>

        {isRightJoining ? (
          <div className="position-hint" data-testid="right-joining-hint">
            <span>حرف «{activeGlyph.char}» يتصل بما قبله فقط (لا يوجد بداية/وسط قياسياً)</span>
          </div>
        ) : null}
      </div>

      <div className="glyph-grid" role="listbox" aria-label="شبكة المحارف" data-testid="glyph-grid">
        {filteredGlyphs.length === 0 ? (
          <div
            style={{
              gridColumn: '1 / -1',
              textAlign: 'center',
              padding: '24px 8px',
              color: 'var(--ink-muted)',
              fontSize: 12,
            }}
          >
            لا توجد محارف مطابقة للبحث الحالي.
          </div>
        ) : (
          filteredGlyphs.map((glyph) => {
            const isActive = glyph.id === activeGlyph.id;
            const hasContours = glyphHasContours(glyph);
            const catalogEntry = getCatalogEntryForGlyphId(glyph.id);
            const unicodeBadge =
              glyph.unicode !== null
                ? `U+${glyph.unicode.toString(16).toUpperCase().padStart(4, '0')}`
                : 'موضعي';
            const shortName = catalogEntry && glyph.position === 'isolated'
              ? catalogEntry.nameAr
              : glyph.nameAr;

            return (
              <button
                key={glyph.id}
                type="button"
                role="option"
                aria-selected={isActive}
                className={`glyph-card ${isActive ? 'active' : ''} ${hasContours ? 'has-contours' : ''}`}
                onClick={() => onSelectGlyph(glyph.id)}
                data-testid={`glyph-card-${glyph.id}`}
                title={`${glyph.nameAr} (${unicodeBadge})`}
              >
                <GlyphMiniaturePreview glyph={glyph} metrics={metrics} />
                <span className="glyph-card-name">{shortName}</span>
                <span
                  className="mono-ltr"
                  style={{ fontSize: 9, color: 'var(--ink-dim)' }}
                >
                  {unicodeBadge}
                </span>
              </button>
            );
          })
        )}
      </div>
    </aside>
  );
}
