import { useEffect, useRef, useState } from 'react';
import type { AutosaveStatus } from '../state/projectStore';
import type { ToolId } from '../types/project';
import {
  IconAlign,
  IconCheck,
  IconChevronDown,
  IconDownload,
  IconGrid,
  IconHand,
  IconImage,
  IconLayers,
  IconMore,
  IconNodes,
  IconNuqta,
  IconPen,
  IconPencil,
  IconQalam,
  IconRedo,
  IconRuler,
  IconSelect,
  IconSparkles,
  IconUndo,
} from './Icons';

export interface TopToolbarProps {
  activeTool: ToolId;
  onSelectTool: (tool: ToolId) => void;
  snapEnabled: boolean;
  onToggleSnap: () => void;
  showGuides: boolean;
  onToggleGuides: () => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onAutoSimplify: () => void;
  onUltraSmooth: () => void;
  onAutoArrange: () => void;
  onAutoExtremes: () => void;
  onImportTraceImage: () => void;
  showGlyphSidebar: boolean;
  onToggleGlyphSidebar: () => void;
  showInspectorPanel: boolean;
  onToggleInspectorPanel: () => void;
  onOpenLayersPanel: () => void;
  autosaveStatus: AutosaveStatus;
  autosaveMessageAr: string;
  onSaveAqy: () => void;
  onOpenAqy: () => void;
  onNewProject: () => void;
  onImportSvg: () => void;
  onImportFont: () => void;
  onExportSvg: () => void;
  onExportTtf: () => void;
  onExportOtf: () => void;
  onExportWoff2: () => void;
  onExportPng: () => void;
}

interface ToolDef {
  id: ToolId;
  labelAr: string;
  shortcut: string;
  Icon: typeof IconSelect;
}

const TOOLS: readonly ToolDef[] = [
  { id: 'select', labelAr: 'تحديد', shortcut: 'V', Icon: IconSelect },
  { id: 'pen', labelAr: 'قلم', shortcut: 'P', Icon: IconPen },
  { id: 'pencil', labelAr: 'حر', shortcut: 'B', Icon: IconPencil },
  { id: 'qalam', labelAr: 'قصب', shortcut: 'Q', Icon: IconQalam },
  { id: 'nuqta', labelAr: 'نقطة', shortcut: 'D', Icon: IconNuqta },
  { id: 'pan', labelAr: 'يد', shortcut: 'H', Icon: IconHand },
];

export function TopToolbar({
  activeTool,
  onSelectTool,
  snapEnabled,
  onToggleSnap,
  showGuides,
  onToggleGuides,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  onAutoSimplify,
  onUltraSmooth,
  onAutoArrange,
  onAutoExtremes,
  onImportTraceImage,
  showGlyphSidebar,
  onToggleGlyphSidebar,
  showInspectorPanel,
  onOpenLayersPanel,
  autosaveStatus,
  autosaveMessageAr,
  onSaveAqy,
  onOpenAqy,
  onNewProject,
  onImportSvg,
  onImportFont,
  onExportSvg,
  onExportTtf,
  onExportOtf,
  onExportWoff2,
  onExportPng,
}: TopToolbarProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [toolsMenuOpen, setToolsMenuOpen] = useState(false);
  const menuAnchorRef = useRef<HTMLDivElement | null>(null);
  const toolsAnchorRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!menuOpen && !toolsMenuOpen) return;
    const handlePointerDown = (e: PointerEvent) => {
      if (menuAnchorRef.current && !menuAnchorRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
      if (toolsAnchorRef.current && !toolsAnchorRef.current.contains(e.target as Node)) {
        setToolsMenuOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMenuOpen(false);
        setToolsMenuOpen(false);
      }
    };
    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [menuOpen, toolsMenuOpen]);

  const runMenuAction = (action: () => void) => {
    setMenuOpen(false);
    setToolsMenuOpen(false);
    action();
  };

  return (
    <header className="studio-topbar" data-testid="top-toolbar">
      {/* Right: Brand + Panels */}
      <div className="topbar-group">
        <div className="brand-badge">
          <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
            <rect width="24" height="24" rx="6" fill="#007AFF" />
            <path d="M12 5L18.5 12L12 19L5.5 12Z" fill="#FFFFFF" />
          </svg>
          <span className="brand-title">مِحْبَرَة</span>
          <span
            className={`autosave-dot ${autosaveStatus}`}
            title={autosaveMessageAr}
            data-testid="autosave-badge"
          />
        </div>

        <div className="segmented">
          <button
            type="button"
            className={`seg-btn ${showGlyphSidebar ? 'active' : ''}`}
            aria-pressed={showGlyphSidebar}
            onClick={onToggleGlyphSidebar}
            title="إظهار أو إخفاء قائمة الحروف"
            data-testid="toggle-glyph-sidebar"
          >
            <IconGrid size={15} />
            <span>الحروف</span>
          </button>
          <button
            type="button"
            className={`seg-btn ${showInspectorPanel ? 'active' : ''}`}
            aria-pressed={showInspectorPanel}
            onClick={onOpenLayersPanel}
            title="الطبقات والشفّ والخصائص"
            data-testid="toggle-inspector-panel"
          >
            <IconLayers size={15} />
            <span>الطبقات</span>
          </button>
        </div>
      </div>

      {/* Center: Glyphs 4-style unified drawing tools */}
      <div
        className="segmented segmented-tools"
        role="toolbar"
        aria-label="أدوات الرسم"
        data-testid="tools-toolbar"
      >
        {TOOLS.map(({ id, labelAr, shortcut, Icon }) => {
          const isActive = activeTool === id;
          return (
            <button
              key={id}
              type="button"
              className={`seg-btn ${isActive ? 'active-primary' : ''}`}
              aria-pressed={isActive}
              title={`${labelAr} (${shortcut})`}
              data-testid={`tool-${id}`}
              onClick={() => onSelectTool(id)}
            >
              <Icon size={15} />
              <span>{labelAr}</span>
            </button>
          );
        })}
      </div>

      {/* Left: Smart tools + Trace + Undo/Redo + Export */}
      <div className="topbar-group">
        <button
          type="button"
          className="tb-btn"
          onClick={onImportTraceImage}
          title="استيراد صورة أو SVG للشفّ فوقها"
          data-testid="toolbar-import-trace"
        >
          <IconImage size={15} />
          <span>شفّ</span>
        </button>

        <div className="segmented">
          <button
            type="button"
            className="seg-btn"
            onClick={onUltraSmooth}
            title="إزالة التعرجات وتنعيم المنحنيات"
            data-testid="action-ultra-smooth"
          >
            <IconSparkles size={15} />
            <span>تنعيم</span>
          </button>
          <button
            type="button"
            className="seg-btn"
            onClick={onAutoArrange}
            title="ترتيب وضبط على خطوط السطر والمقاييس"
            data-testid="action-auto-arrange"
          >
            <IconAlign size={15} />
            <span>ضبط</span>
          </button>
        </div>

        <div className="menu-anchor" ref={toolsAnchorRef}>
          <button
            type="button"
            className={`tb-icon-btn ${toolsMenuOpen ? 'active' : ''}`}
            onClick={() => setToolsMenuOpen((v) => !v)}
            title="أدوات مساعدة إضافية"
            aria-label="أدوات مساعدة إضافية"
            data-testid="more-tools-btn"
          >
            <IconMore size={16} />
          </button>
          {toolsMenuOpen ? (
            <div className="menu-dropdown" role="menu">
              <button
                type="button"
                role="menuitem"
                className="menu-item"
                onClick={() => runMenuAction(onAutoSimplify)}
                data-testid="action-simplify"
              >
                <span className="menu-item-left"><IconSparkles size={14} /> تبسيط المسارات</span>
              </button>
              <button
                type="button"
                role="menuitem"
                className="menu-item"
                onClick={() => runMenuAction(onAutoExtremes)}
                data-testid="action-extremes"
              >
                <span className="menu-item-left"><IconNodes size={14} /> إضافة نقاط التطرف</span>
              </button>
              <button
                type="button"
                role="menuitem"
                className="menu-item"
                onClick={() => runMenuAction(() => onSelectTool('ruler'))}
                data-testid="tool-ruler"
              >
                <span className="menu-item-left"><IconRuler size={14} /> مسطرة النقاط</span>
              </button>
              <div className="menu-divider" role="separator" />
              <button
                type="button"
                role="menuitem"
                className="menu-item"
                onClick={() => runMenuAction(onToggleSnap)}
                data-testid="toggle-snap"
              >
                <span>الالتقاط الذكي</span>
                {snapEnabled ? <IconCheck size={14} className="check-blue" /> : null}
              </button>
              <button
                type="button"
                role="menuitem"
                className="menu-item"
                onClick={() => runMenuAction(onToggleGuides)}
                data-testid="toggle-guides"
              >
                <span>خطوط الأدلة</span>
                {showGuides ? <IconCheck size={14} className="check-blue" /> : null}
              </button>
            </div>
          ) : null}
        </div>

        <div className="segmented" role="toolbar" aria-label="التراجع والإعادة">
          <button
            type="button"
            className="seg-btn seg-icon"
            disabled={!canUndo}
            onClick={onUndo}
            title="تراجع (Ctrl+Z أو لمسة بإصبعين)"
            aria-label="تراجع"
            data-testid="action-undo"
          >
            <IconUndo size={15} />
          </button>
          <button
            type="button"
            className="seg-btn seg-icon"
            disabled={!canRedo}
            onClick={onRedo}
            title="إعادة (Ctrl+Shift+Z أو لمسة بـ 3 أصابع)"
            aria-label="إعادة"
            data-testid="action-redo"
          >
            <IconRedo size={15} />
          </button>
        </div>

        <div className="menu-anchor" ref={menuAnchorRef}>
          <button
            type="button"
            className={`tb-btn-primary ${menuOpen ? 'active' : ''}`}
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((prev) => !prev)}
            data-testid="file-export-menu-btn"
          >
            <IconDownload size={14} />
            <span>تصدير</span>
            <IconChevronDown size={13} />
          </button>

          {menuOpen ? (
            <div
              className="menu-dropdown"
              role="menu"
              aria-label="قائمة الملفات والاستيراد والتصدير"
              data-testid="file-export-menu"
            >
              <button
                type="button"
                role="menuitem"
                className="menu-item"
                onClick={() => runMenuAction(onExportSvg)}
                data-testid="menu-export-svg"
              >
                <span>تصدير هذا الحرف</span>
                <span className="badge-ext">SVG</span>
              </button>
              <button
                type="button"
                role="menuitem"
                className="menu-item"
                onClick={() => runMenuAction(onExportPng)}
                data-testid="menu-export-png"
              >
                <span>تصدير صورة</span>
                <span className="badge-ext">PNG</span>
              </button>

              <div className="menu-divider" role="separator" />

              <button
                type="button"
                role="menuitem"
                className="menu-item"
                onClick={() => runMenuAction(onSaveAqy)}
                data-testid="menu-save-aqy"
              >
                <span>حفظ المشروع</span>
                <span className="badge-ext">.aqy</span>
              </button>
              <button
                type="button"
                role="menuitem"
                className="menu-item"
                onClick={() => runMenuAction(onOpenAqy)}
                data-testid="menu-open-aqy"
              >
                <span>فتح مشروع</span>
                <span className="badge-ext">.aqy</span>
              </button>
              <button
                type="button"
                role="menuitem"
                className="menu-item"
                onClick={() => runMenuAction(onNewProject)}
                data-testid="menu-new-project"
              >
                <span>مشروع جديد</span>
              </button>

              <div className="menu-divider" role="separator" />

              <button
                type="button"
                role="menuitem"
                className="menu-item"
                onClick={() => runMenuAction(onImportSvg)}
                data-testid="menu-import-svg"
              >
                <span>استيراد SVG</span>
                <span className="badge-ext">SVG</span>
              </button>
              <button
                type="button"
                role="menuitem"
                className="menu-item"
                onClick={() => runMenuAction(onImportFont)}
                data-testid="menu-import-font"
              >
                <span>استيراد خط</span>
                <span className="badge-ext">TTF/OTF</span>
              </button>

              <div className="menu-divider" role="separator" />

              <button
                type="button"
                role="menuitem"
                className="menu-item"
                onClick={() => runMenuAction(onExportTtf)}
                data-testid="menu-export-ttf"
              >
                <span>تصدير خط TTF</span>
                <span className="badge-ext">TTF</span>
              </button>
              <button
                type="button"
                role="menuitem"
                className="menu-item"
                onClick={() => runMenuAction(onExportOtf)}
                data-testid="menu-export-otf"
              >
                <span>تصدير خط OTF</span>
                <span className="badge-ext">OTF</span>
              </button>
              <button
                type="button"
                role="menuitem"
                className="menu-item"
                onClick={() => runMenuAction(onExportWoff2)}
                data-testid="menu-export-woff2"
              >
                <span>تصدير خط WOFF2</span>
                <span className="badge-ext">WOFF2</span>
              </button>
            </div>
          ) : null}
        </div>
      </div>
    </header>
  );
}
