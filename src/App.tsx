import { useCallback, useEffect, useRef, useState } from 'react';
import { AddGlyphDialog, ConfirmNewProjectDialog } from './components/Dialogs';
import { GlyphSidebar } from './components/GlyphSidebar';
import {
  InspectorPanel,
  type InspectorTabId,
  type SelectedNodeRef,
} from './components/InspectorPanel';
import { LivePreviewBar } from './components/LivePreviewBar';
import { LayersPopover } from './components/LayersPopover';
import { TopToolbar } from './components/TopToolbar';
import { VectorCanvas } from './components/VectorCanvas';
import {
  createGeoId,
  enforceHandleConstraint,
  resolveSegmentControls,
  reverseContour,
  splitCubicAt,
} from './geometry/bezier';
import { addExtremesToContour } from './geometry/extremes';
import { simplifyContour } from './geometry/simplify';
import { autoArrangeContours, ultraSmoothContours } from './geometry/smartPolish';
import {
  downloadBlob,
  exportGlyphToPngBlob,
  exportGlyphToSvg,
  exportProjectToOtf,
  exportProjectToTtf,
  exportProjectToWoff2,
  importFontBuffer,
  normalizeSvgDataUri,
  parseAqyJson,
  parseSvgToContours,
  serializeAqyProject,
} from './io';
import { useProjectStore } from './state/projectStore';
import type {
  CanvasViewport,
  Contour,
  GlyphLayerId,
  NodePoint,
  PointType,
  ToolId,
} from './types/project';

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  return target.isContentEditable;
}

function isInteractiveControl(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return (
    target.closest(
      'button, a[href], select, input, textarea, [role="tab"], [role="menuitem"], [role="button"], summary, dialog',
    ) !== null
  );
}

function isValidContour(c: Contour): boolean {
  if (!c.closed) return c.nodes.length >= 2;
  return (
    c.nodes.length >= 3 ||
    (c.nodes.length === 2 &&
      c.nodes.some((n) => n.inHandle !== null || n.outHandle !== null))
  );
}

export default function App() {
  const {
    project,
    activeGlyph,
    canUndo,
    canRedo,
    autosaveStatus,
    autosaveMessageAr,
    setActiveGlyph,
    selectOrCreatePositionalGlyph,
    addCustomGlyph,
    updateGlyph,
    updateGlyphContours,
    updateMetrics,
    addGuide,
    removeGuide,
    addGhostLayer,
    updateGhostLayer,
    removeGhostLayer,
    loadProject,
    resetProject,
    setPreviewText,
    pushHistory,
    undo,
    redo,
  } = useProjectStore();

  const [activeTool, setActiveTool] = useState<ToolId>('select');
  const [spacePanActive, setSpacePanActive] = useState(false);
  const [activeLayerId, setActiveLayerId] = useState<GlyphLayerId>('thuluth-letterforms');
  const [inspectorTab, setInspectorTab] = useState<InspectorTabId>('layers');
  const [snapEnabled, setSnapEnabled] = useState(true);
  const [showGuides, setShowGuides] = useState(true);
  const [nuqtaCount, setNuqtaCount] = useState<1 | 2 | 3>(1);
  const [selectedNodes, setSelectedNodes] = useState<SelectedNodeRef[]>([]);
  const [viewport, setViewport] = useState<CanvasViewport>({
    panX: 160,
    panY: 420,
    zoom: 0.45,
  });

  const [addGlyphOpen, setAddGlyphOpen] = useState(false);
  const [newProjectOpen, setNewProjectOpen] = useState(false);
  const [showGlyphSidebar, setShowGlyphSidebar] = useState(false);
  const [showInspectorPanel, setShowInspectorPanel] = useState(false);
  const [layersPopoverOpen, setLayersPopoverOpen] = useState(false);
  const [showNodes, setShowNodes] = useState(true);
  const [dragOverCanvas, setDragOverCanvas] = useState(false);
  const [noticeAr, setNoticeAr] = useState<string | null>(null);
  const noticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const aqyInputRef = useRef<HTMLInputElement | null>(null);
  const svgInputRef = useRef<HTMLInputElement | null>(null);
  const fontInputRef = useRef<HTMLInputElement | null>(null);
  const traceInputRef = useRef<HTMLInputElement | null>(null);

  const showNotice = useCallback((msg: string) => {
    setNoticeAr(msg);
    if (noticeTimerRef.current !== null) {
      clearTimeout(noticeTimerRef.current);
    }
    noticeTimerRef.current = setTimeout(() => {
      noticeTimerRef.current = null;
      setNoticeAr(null);
    }, 4500);
  }, []);

  useEffect(() => {
    return () => {
      if (noticeTimerRef.current !== null) {
        clearTimeout(noticeTimerRef.current);
      }
    };
  }, []);

  // Clear selection when changing active glyph or layer
  useEffect(() => {
    setSelectedNodes([]);
  }, [activeGlyph.id, activeLayerId]);

  const activeLayer =
    activeLayerId === 'thuluth-letterforms' ? activeGlyph.layers.letterforms : activeGlyph.layers.nuqat;

  const handleDeleteSelectedNodes = useCallback(() => {
    if (selectedNodes.length === 0 || activeLayer.locked) return;
    const deleteMap = new Map<string, Set<string>>();
    for (const ref of selectedNodes) {
      let set = deleteMap.get(ref.contourId);
      if (!set) {
        set = new Set<string>();
        deleteMap.set(ref.contourId, set);
      }
      set.add(ref.nodeId);
    }

    const nextContours: Contour[] = [];
    for (const contour of activeLayer.contours) {
      const toDelete = deleteMap.get(contour.id);
      if (!toDelete) {
        nextContours.push(contour);
        continue;
      }
      const remaining = contour.nodes.filter((n) => !toDelete.has(n.id));
      if (remaining.length >= 2) {
        const keepClosed =
          contour.closed &&
          (remaining.length >= 3 ||
            (remaining.length === 2 &&
              remaining.some((n) => n.inHandle !== null || n.outHandle !== null)));
        nextContours.push({
          ...contour,
          closed: keepClosed,
          nodes: remaining,
        });
      }
    }

    updateGlyphContours(activeGlyph.id, activeLayerId, nextContours, {
      recordHistory: true,
      labelAr: 'حذف العقد المحددة',
    });
    setSelectedNodes([]);
  }, [selectedNodes, activeLayer, activeGlyph.id, activeLayerId, updateGlyphContours]);

  // Global keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (isEditableElement(e.target)) return;

      const isMod = e.metaKey || e.ctrlKey;
      if (isMod) {
        const lower = e.key.toLowerCase();
        if (lower === 'z' || e.code === 'KeyZ') {
          e.preventDefault();
          if (e.shiftKey) {
            redo();
          } else {
            undo();
          }
          return;
        }
        if (lower === 'y' || e.code === 'KeyY') {
          e.preventDefault();
          redo();
          return;
        }
      }

      if (e.code === 'Space') {
        if (isInteractiveControl(e.target)) return;
        e.preventDefault();
        setSpacePanActive(true);
        return;
      }

      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (selectedNodes.length > 0) {
          e.preventDefault();
          handleDeleteSelectedNodes();
        }
        return;
      }

      if (e.altKey || e.ctrlKey || e.metaKey) return;

      const codeMap: Record<string, ToolId> = {
        KeyV: 'select',
        KeyP: 'pen',
        KeyB: 'pencil',
        KeyQ: 'qalam',
        KeyD: 'nuqta',
        KeyM: 'ruler',
        KeyH: 'pan',
      };
      const keyMap: Record<string, ToolId> = {
        v: 'select',
        p: 'pen',
        b: 'pencil',
        q: 'qalam',
        d: 'nuqta',
        m: 'ruler',
        h: 'pan',
      };

      const matchedTool = codeMap[e.code] ?? keyMap[e.key.toLowerCase()];
      if (matchedTool) {
        e.preventDefault();
        setActiveTool(matchedTool);
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        setSpacePanActive(false);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [undo, redo, selectedNodes.length, handleDeleteSelectedNodes]);

  // Geometry action handlers
  const handleAutoSimplify = () => {
    if (activeLayer.locked) {
      showNotice(`الطبقة «${activeLayer.nameAr}» مقفلة حالياً.`);
      return;
    }
    if (activeLayer.contours.length === 0) {
      showNotice('لا توجد مسارات لتبسيطها في الطبقة النشطة.');
      return;
    }
    const targetIds = new Set(selectedNodes.map((s) => s.contourId));
    const nextContours = activeLayer.contours
      .map((c) => {
        if (targetIds.size > 0 && !targetIds.has(c.id)) return c;
        return simplifyContour(c, 2.5);
      })
      .filter(isValidContour);

    updateGlyphContours(activeGlyph.id, activeLayerId, nextContours, {
      recordHistory: true,
      labelAr: 'تبسيط وتنظيف المسارات',
    });
    setSelectedNodes([]);
    showNotice('تم تبسيط وتنظيف المسارات بنجاح.');
  };

  const handleAutoExtremes = () => {
    if (activeLayer.locked) {
      showNotice(`الطبقة «${activeLayer.nameAr}» مقفلة حالياً.`);
      return;
    }
    if (activeLayer.contours.length === 0) {
      showNotice('لا توجد مسارات لإضافة نقاط التطرف إليها.');
      return;
    }
    const targetIds = new Set(selectedNodes.map((s) => s.contourId));
    const nextContours = activeLayer.contours.map((c) => {
      if (targetIds.size > 0 && !targetIds.has(c.id)) return c;
      return addExtremesToContour(c);
    });

    updateGlyphContours(activeGlyph.id, activeLayerId, nextContours, {
      recordHistory: true,
      labelAr: 'إضافة نقاط التطرف',
    });
    showNotice('تمت إضافة نقاط التطرف عند القمم الأفقية والرأسية.');
  };

  const handleUltraSmooth = () => {
    if (activeLayer.locked) {
      showNotice(`الطبقة «${activeLayer.nameAr}» مقفلة حالياً.`);
      return;
    }
    if (activeLayer.contours.length === 0) {
      showNotice('لا توجد مسارات لإزالة تعرجاتها في الطبقة النشطة.');
      return;
    }
    const targetIds = new Set(selectedNodes.map((s) => s.contourId));
    const targetContours =
      targetIds.size > 0
        ? activeLayer.contours.filter((c) => targetIds.has(c.id))
        : activeLayer.contours;
    const res = ultraSmoothContours(targetContours);
    const nextContours =
      targetIds.size > 0
        ? activeLayer.contours.flatMap((c) =>
            targetIds.has(c.id) ? res.contours.filter((rc) => rc.id === c.id) : [c],
          )
        : res.contours;

    updateGlyphContours(activeGlyph.id, activeLayerId, nextContours, {
      recordHistory: true,
      labelAr: 'إزالة التعرجات وتنعيم المنحنيات',
    });
    setSelectedNodes([]);
    showNotice(
      `✨ تم إزالة التعرجات بنجاح: ${res.beforeNodes} ← ${res.afterNodes} عقدة ناعمة مع حفظ الزوايا الحادة.`,
    );
  };

  const handleAutoArrange = () => {
    if (activeLayer.locked) {
      showNotice(`الطبقة «${activeLayer.nameAr}» مقفلة حالياً.`);
      return;
    }
    if (activeLayer.contours.length === 0) {
      showNotice('لا توجد مسارات لترتيبها في الطبقة النشطة.');
      return;
    }
    const res = autoArrangeContours(activeLayer.contours, project.metrics);
    updateGlyphContours(activeGlyph.id, activeLayerId, res.contours, {
      recordHistory: true,
      labelAr: 'ترتيب وضبط على خطوط السطر والمقاييس',
    });
    setSelectedNodes([]);
    showNotice(
      `📐 تم الترتيب والضبط: ${res.snappedMetrics} عقدة على السطر والمقاييس · ${res.straightenedSegments} خط مقوّم · ${res.alignedHandles} مقبض متزن.`,
    );
  };

  const loadTraceFile = useCallback(
    async (file: File) => {
      const lower = file.name.toLowerCase();
      const isSvg = lower.endsWith('.svg') || file.type === 'image/svg+xml';
      try {
        if (isSvg) {
          const text = await file.text();
          let vbW = 1000;
          let vbH = 1000;
          try {
            const parsed = parseSvgToContours(text, project.metrics);
            if (parsed.viewBox.width > 0 && parsed.viewBox.height > 0) {
              vbW = parsed.viewBox.width;
              vbH = parsed.viewBox.height;
            }
          } catch {
            // fallback 1000x1000
          }
          addGhostLayer(activeGlyph.id, {
            nameAr: file.name,
            sourceType: 'uploaded-svg',
            src: normalizeSvgDataUri(text),
            intrinsicWidth: vbW,
            intrinsicHeight: vbH,
            visible: true,
            locked: false,
            opacity: 0.42,
            scale: 1,
            offsetX: 0,
            offsetY: 0,
            rotationDeg: 0,
          });
          showNotice(`🖼 تم تحميل SVG للشفّ: ${file.name} — ارسم فوقه مباشرةً!`);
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
          addGhostLayer(activeGlyph.id, {
            nameAr: file.name,
            sourceType: 'uploaded-image',
            src: dataUrl,
            intrinsicWidth: dims.width,
            intrinsicHeight: dims.height,
            visible: true,
            locked: false,
            opacity: 0.42,
            scale: 1,
            offsetX: 0,
            offsetY: 0,
            rotationDeg: 0,
          });
          showNotice(`🖼 تم تحميل الصورة للشفّ: ${file.name} — عدّل الشفافية من «اللوحة» إن أردت.`);
        }
        setShowInspectorPanel(true);
        setInspectorTab('layers');
      } catch (err) {
        showNotice(err instanceof Error ? err.message : 'تعذر تحميل صورة التتبع الشفاف.');
      }
    },
    [activeGlyph.id, addGhostLayer, project.metrics, showNotice],
  );

  const handleImportTraceFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    await loadTraceFile(file);
  };

  const handleUpdateSelectedNodeCoords = (x: number, y: number) => {
    const primary = selectedNodes[0];
    if (!primary || activeLayer.locked) return;
    const nextContours = activeLayer.contours.map((c) => {
      if (c.id !== primary.contourId) return c;
      return {
        ...c,
        nodes: c.nodes.map((n) => {
          if (n.id !== primary.nodeId) return n;
          const dx = x - n.x;
          const dy = y - n.y;
          return {
            ...n,
            x,
            y,
            inHandle: n.inHandle ? { x: n.inHandle.x + dx, y: n.inHandle.y + dy } : null,
            outHandle: n.outHandle ? { x: n.outHandle.x + dx, y: n.outHandle.y + dy } : null,
          };
        }),
      };
    });
    updateGlyphContours(activeGlyph.id, activeLayerId, nextContours, {
      recordHistory: true,
      labelAr: 'تعديل إحداثيات العقدة',
    });
  };

  const handleChangeSelectedNodeType = (type: PointType) => {
    if (selectedNodes.length === 0 || activeLayer.locked) return;
    const selSet = new Set(selectedNodes.map((s) => `${s.contourId}::${s.nodeId}`));
    const nextContours = activeLayer.contours.map((c) => ({
      ...c,
      nodes: c.nodes.map((n) => {
        if (!selSet.has(`${c.id}::${n.id}`)) return n;
        const updated: NodePoint = { ...n, type };
        if (updated.outHandle) return enforceHandleConstraint(updated, 'out');
        if (updated.inHandle) return enforceHandleConstraint(updated, 'in');
        return updated;
      }),
    }));
    updateGlyphContours(activeGlyph.id, activeLayerId, nextContours, {
      recordHistory: true,
      labelAr: 'تغيير نوع العقدة',
    });
  };

  const handleReverseSelectedContour = () => {
    const primary = selectedNodes[0];
    if (!primary || activeLayer.locked) return;
    const nextContours = activeLayer.contours.map((c) =>
      c.id === primary.contourId ? reverseContour(c) : c,
    );
    updateGlyphContours(activeGlyph.id, activeLayerId, nextContours, {
      recordHistory: true,
      labelAr: 'عكس اتجاه المسار',
    });
  };

  const handleToggleCloseSelectedContour = () => {
    const primary = selectedNodes[0];
    if (!primary || activeLayer.locked) return;
    const nextContours = activeLayer.contours.map((c) =>
      c.id === primary.contourId ? { ...c, closed: !c.closed } : c,
    );
    updateGlyphContours(activeGlyph.id, activeLayerId, nextContours, {
      recordHistory: true,
      labelAr: 'تبديل إغلاق المسار',
    });
  };

  const handleSplitSelectedSegment = () => {
    const primary = selectedNodes[0];
    if (!primary || activeLayer.locked) return;
    const targetContour = activeLayer.contours.find((c) => c.id === primary.contourId);
    if (!targetContour || targetContour.nodes.length < 2) return;

    const idx = targetContour.nodes.findIndex((n) => n.id === primary.nodeId);
    if (idx < 0) return;
    if (!targetContour.closed && idx === targetContour.nodes.length - 1) {
      showNotice('اختر عقدة غير أخيرة في المسار المفتوح لتقسيم الضلع.');
      return;
    }

    const nextIdx = (idx + 1) % targetContour.nodes.length;
    const a = targetContour.nodes[idx];
    const b = targetContour.nodes[nextIdx];
    const { p0, p1, p2, p3 } = resolveSegmentControls(a, b);
    const { left, right } = splitCubicAt(p0, p1, p2, p3, 0.5);

    const inserted: NodePoint = {
      id: createGeoId('nd'),
      x: left[3].x,
      y: left[3].y,
      type: 'smooth',
      inHandle: left[2],
      outHandle: right[1],
    };

    const nextContours = activeLayer.contours.map((c) => {
      if (c.id !== targetContour.id) return c;
      const updated = c.nodes.map((nd, i) => {
        if (i === idx) return { ...nd, outHandle: left[1] };
        if (i === nextIdx) return { ...nd, inHandle: right[2] };
        return nd;
      });
      updated.splice(idx + 1, 0, inserted);
      return { ...c, nodes: updated };
    });

    updateGlyphContours(activeGlyph.id, activeLayerId, nextContours, {
      recordHistory: true,
      labelAr: 'تقسيم ضلع المسار',
    });
    setSelectedNodes([{ contourId: targetContour.id, nodeId: inserted.id }]);
  };

  const handleJoinOpenEndpoints = () => {
    if (selectedNodes.length !== 2 || activeLayer.locked) return;
    const [r1, r2] = selectedNodes;
    const c1 = activeLayer.contours.find((c) => c.id === r1.contourId);
    const c2 = activeLayer.contours.find((c) => c.id === r2.contourId);
    if (!c1 || !c2 || c1.closed || c2.closed) return;

    if (c1.id === c2.id) {
      const nextContours = activeLayer.contours.map((c) =>
        c.id === c1.id ? { ...c, closed: true } : c,
      );
      updateGlyphContours(activeGlyph.id, activeLayerId, nextContours, {
        recordHistory: true,
        labelAr: 'وصل طرفي المسار وإغلاقه',
      });
      return;
    }

    const c1Start = c1.nodes[0]?.id === r1.nodeId;
    const c2Start = c2.nodes[0]?.id === r2.nodeId;
    const firstOrdered = c1Start ? reverseContour(c1) : c1;
    const secondOrdered = c2Start ? c2 : reverseContour(c2);

    const joined: Contour = {
      id: c1.id,
      closed: false,
      nodes: [...firstOrdered.nodes, ...secondOrdered.nodes],
    };

    const nextContours = activeLayer.contours
      .filter((c) => c.id !== c2.id)
      .map((c) => (c.id === c1.id ? joined : c));

    updateGlyphContours(activeGlyph.id, activeLayerId, nextContours, {
      recordHistory: true,
      labelAr: 'وصل مسارين مفتوحين',
    });
    setSelectedNodes([]);
  };

  // File Import & Export Handlers
  const handleSaveAqy = () => {
    try {
      const json = serializeAqyProject(project);
      const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
      downloadBlob(blob, 'mamluk-thuluth.aqy');
      showNotice('تم حفظ ملف المشروع (.aqy) بنجاح.');
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'تعذر حفظ ملف المشروع.');
    }
  };

  const handleOpenAqyFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const raw = await file.text();
      const loaded = parseAqyJson(raw);
      loadProject(loaded);
      showNotice(`تم فتح المشروع «${loaded.nameAr}» بنجاح.`);
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'تعذر فتح ملف المشروع (.aqy).');
    }
  };

  const handleImportSvgFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const raw = await file.text();
      const parsed = parseSvgToContours(raw, project.metrics);
      updateGlyph(
        activeGlyph.id,
        (g) => ({
          ...g,
          layers: {
            letterforms: {
              ...g.layers.letterforms,
              contours:
                parsed.letterforms.length > 0
                  ? parsed.letterforms
                  : g.layers.letterforms.contours,
            },
            nuqat: {
              ...g.layers.nuqat,
              contours: parsed.nuqat.length > 0 ? parsed.nuqat : g.layers.nuqat.contours,
            },
          },
        }),
        { recordHistory: true, labelAr: `استيراد SVG إلى ${activeGlyph.nameAr}` },
      );
      showNotice(
        `تم استيراد ${parsed.letterforms.length} مسار حرف و${parsed.nuqat.length} نقطة من SVG.`,
      );
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'تعذر استيراد ملف SVG.');
    }
  };

  const handleImportFontFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const buffer = await file.arrayBuffer();
      const res = await importFontBuffer(buffer, file.name, project);
      loadProject({
        ...project,
        glyphs: res.glyphs,
        glyphOrder: res.glyphOrder,
        updatedAt: new Date().toISOString(),
      });
      const warnSuffix = res.warnings.length > 0 ? ` (${res.warnings[0]})` : '';
      showNotice(`تم استيراد ${res.importedCount} محرفاً من ملف الخط.${warnSuffix}`);
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'تعذر استيراد ملف الخط.');
    }
  };

  const handleExportSvg = () => {
    try {
      const svg = exportGlyphToSvg(activeGlyph, project.metrics);
      const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
      downloadBlob(blob, `${activeGlyph.id}.svg`);
      showNotice(`تم تصدير SVG مسطح 1× للمحرف «${activeGlyph.nameAr}».`);
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'تعذر تصدير ملف SVG.');
    }
  };

  const handleExportTtf = () => {
    try {
      const buf = exportProjectToTtf(project);
      const copy = new Uint8Array(buf.byteLength);
      copy.set(buf);
      const blob = new Blob([copy.buffer], { type: 'font/ttf' });
      downloadBlob(blob, 'mamluk-thuluth.ttf');
      showNotice('تم تصدير خط TTF بنجاح.');
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'تعذر تصدير خط TTF.');
    }
  };

  const handleExportOtf = () => {
    try {
      const buf = exportProjectToOtf(project);
      const copy = new Uint8Array(buf.byteLength);
      copy.set(buf);
      const blob = new Blob([copy.buffer], { type: 'font/otf' });
      downloadBlob(blob, 'mamluk-thuluth.otf');
      showNotice('تم تصدير خط OTF بنجاح.');
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'تعذر تصدير خط OTF.');
    }
  };

  const handleExportWoff2 = async () => {
    try {
      const buf = await exportProjectToWoff2(project);
      const copy = new Uint8Array(buf.byteLength);
      copy.set(buf);
      const blob = new Blob([copy.buffer], { type: 'font/woff2' });
      downloadBlob(blob, 'mamluk-thuluth.woff2');
      showNotice('تم تصدير خط الويب WOFF2 بنجاح.');
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'تعذر تصدير خط WOFF2.');
    }
  };

  const handleExportPng = async () => {
    try {
      const blob = await exportGlyphToPngBlob(activeGlyph, project.metrics, 1024);
      downloadBlob(blob, `${activeGlyph.id}.png`);
      showNotice(`تم تصدير صورة PNG للمحرف «${activeGlyph.nameAr}».`);
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'تعذر تصدير صورة PNG.');
    }
  };

  const shellClass = [
    'studio-shell',
    !showGlyphSidebar ? 'hide-right' : '',
    !showInspectorPanel ? 'hide-left' : '',
    !showGlyphSidebar && !showInspectorPanel ? 'hide-both' : '',
    dragOverCanvas ? 'drag-over-trace' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div
      className={shellClass}
      data-testid="studio-shell"
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault();
          setDragOverCanvas(true);
        }
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragOverCanvas(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setDragOverCanvas(false);
        const file = e.dataTransfer.files?.[0];
        if (!file) return;
        const lower = file.name.toLowerCase();
        if (lower.endsWith('.aqy') || lower.endsWith('.json')) {
          file.text().then((raw) => {
            try {
              const loaded = parseAqyJson(raw);
              loadProject(loaded);
              showNotice(`تم فتح المشروع «${loaded.nameAr}» بنجاح.`);
            } catch (err) {
              showNotice(err instanceof Error ? err.message : 'تعذر فتح ملف المشروع.');
            }
          });
        } else {
          void loadTraceFile(file);
        }
      }}
    >
      <TopToolbar
        activeTool={activeTool}
        onSelectTool={setActiveTool}
        snapEnabled={snapEnabled}
        onToggleSnap={() => setSnapEnabled((s) => !s)}
        showGuides={showGuides}
        onToggleGuides={() => setShowGuides((g) => !g)}
        canUndo={canUndo}
        canRedo={canRedo}
        onUndo={undo}
        onRedo={redo}
        onAutoSimplify={handleAutoSimplify}
        onUltraSmooth={handleUltraSmooth}
        onAutoArrange={handleAutoArrange}
        onAutoExtremes={handleAutoExtremes}
        onImportTraceImage={() => traceInputRef.current?.click()}
        showGlyphSidebar={showGlyphSidebar}
        onToggleGlyphSidebar={() => setShowGlyphSidebar((v) => !v)}
        showInspectorPanel={showInspectorPanel || layersPopoverOpen}
        onToggleInspectorPanel={() => setShowInspectorPanel((v) => !v)}
        onOpenLayersPanel={() => {
          setLayersPopoverOpen((v) => !v);
        }}
        autosaveStatus={autosaveStatus}
        autosaveMessageAr={autosaveMessageAr}
        onSaveAqy={handleSaveAqy}
        onOpenAqy={() => aqyInputRef.current?.click()}
        onNewProject={() => setNewProjectOpen(true)}
        onImportSvg={() => svgInputRef.current?.click()}
        onImportFont={() => fontInputRef.current?.click()}
        onExportSvg={handleExportSvg}
        onExportTtf={handleExportTtf}
        onExportOtf={handleExportOtf}
        onExportWoff2={handleExportWoff2}
        onExportPng={handleExportPng}
      />

      {showGlyphSidebar ? (
        <GlyphSidebar
          glyphs={project.glyphs}
          glyphOrder={project.glyphOrder}
          activeGlyph={activeGlyph}
          metrics={project.metrics}
          onSelectGlyph={setActiveGlyph}
          onSelectOrCreatePosition={selectOrCreatePositionalGlyph}
          onOpenAddGlyph={() => setAddGlyphOpen(true)}
          onPushHistory={pushHistory}
          onUpdateGlyph={updateGlyph}
          onNotice={showNotice}
        />
      ) : null}

      <VectorCanvas
        glyph={activeGlyph}
        metrics={project.metrics}
        globalGuides={project.globalGuides}
        activeTool={activeTool}
        spacePanActive={spacePanActive}
        activeLayerId={activeLayerId}
        onChangeActiveLayer={setActiveLayerId}
        nuqtaCount={nuqtaCount}
        snapEnabled={snapEnabled}
        showGuides={showGuides}
        selectedNodes={selectedNodes}
        onSelectNodes={setSelectedNodes}
        viewport={viewport}
        onChangeViewport={setViewport}
        onUpdateGlyphContours={updateGlyphContours}
        onPushHistory={pushHistory}
        onNotice={showNotice}
        onUndo={undo}
        onRedo={redo}
        showNodes={showNodes}
        onToggleShowNodes={() => setShowNodes((v) => !v)}
        onToggleLayerVisible={(layerId) => {
          const key = layerId === 'thuluth-letterforms' ? 'letterforms' : 'nuqat';
          updateGlyph(
            activeGlyph.id,
            (g) => ({
              ...g,
              layers: {
                ...g.layers,
                [key]: { ...g.layers[key], visible: !g.layers[key].visible },
              },
            }),
            { recordHistory: false },
          );
        }}
        onToggleGhostAllVisible={() => {
          const anyVisible = activeGlyph.ghostLayers.some((gl) => gl.visible);
          for (const gl of activeGlyph.ghostLayers) {
            updateGhostLayer(activeGlyph.id, gl.id, { visible: !anyVisible });
          }
        }}
      />

      {showInspectorPanel ? (
        <InspectorPanel
          activeTab={inspectorTab}
          onChangeTab={setInspectorTab}
          activeGlyph={activeGlyph}
          metrics={project.metrics}
          globalGuides={project.globalGuides}
          activeLayerId={activeLayerId}
          onChangeActiveLayer={setActiveLayerId}
          nuqtaCount={nuqtaCount}
          onChangeNuqtaCount={setNuqtaCount}
          selectedNodes={selectedNodes}
          onUpdateGlyph={updateGlyph}
          onUpdateMetrics={updateMetrics}
          onAddGuide={addGuide}
          onRemoveGuide={removeGuide}
          onAddGhostLayer={addGhostLayer}
          onUpdateGhostLayer={updateGhostLayer}
          onRemoveGhostLayer={removeGhostLayer}
          onUpdateSelectedNodeCoords={handleUpdateSelectedNodeCoords}
          onChangeSelectedNodeType={handleChangeSelectedNodeType}
          onDeleteSelectedNodes={handleDeleteSelectedNodes}
          onReverseSelectedContour={handleReverseSelectedContour}
          onToggleCloseSelectedContour={handleToggleCloseSelectedContour}
          onSplitSelectedSegment={handleSplitSelectedSegment}
          onJoinOpenEndpoints={handleJoinOpenEndpoints}
          onAutoSimplify={handleAutoSimplify}
          onAutoExtremes={handleAutoExtremes}
          onNotice={showNotice}
        />
      ) : null}

      <LivePreviewBar
        previewText={project.previewText}
        onChangePreviewText={setPreviewText}
        glyphs={project.glyphs}
        metrics={project.metrics}
      />

      <LayersPopover
        open={layersPopoverOpen}
        onClose={() => setLayersPopoverOpen(false)}
        glyph={activeGlyph}
        activeLayerId={activeLayerId}
        onSelectActiveLayer={(layerId) => setActiveLayerId(layerId)}
        onToggleLayerVisible={(layerId) => {
          const key = layerId === 'thuluth-letterforms' ? 'letterforms' : 'nuqat';
          updateGlyph(
            activeGlyph.id,
            (g) => ({
              ...g,
              layers: {
                ...g.layers,
                [key]: { ...g.layers[key], visible: !g.layers[key].visible },
              },
            }),
            { recordHistory: false },
          );
        }}
        onToggleLayerLock={(layerId) => {
          const key = layerId === 'thuluth-letterforms' ? 'letterforms' : 'nuqat';
          updateGlyph(
            activeGlyph.id,
            (g) => ({
              ...g,
              layers: {
                ...g.layers,
                [key]: { ...g.layers[key], locked: !g.layers[key].locked },
              },
            }),
            { recordHistory: false },
          );
        }}
        onUpdateGhostLayer={(ghostId, patch) => updateGhostLayer(activeGlyph.id, ghostId, patch)}
        onRemoveGhostLayer={(ghostId) => removeGhostLayer(activeGlyph.id, ghostId)}
        onImportTraceImage={() => traceInputRef.current?.click()}
        onOpenFullInspector={() => {
          setInspectorTab('layers');
          setShowInspectorPanel(true);
        }}
      />

      {/* Hidden File Inputs */}
      <input
        ref={traceInputRef}
        type="file"
        accept="image/*,.svg,image/svg+xml"
        style={{ display: 'none' }}
        onChange={handleImportTraceFile}
        data-testid="file-input-trace"
      />
      <input
        ref={aqyInputRef}
        type="file"
        accept=".aqy,.json,application/json"
        style={{ display: 'none' }}
        onChange={handleOpenAqyFile}
        data-testid="file-input-aqy"
      />
      <input
        ref={svgInputRef}
        type="file"
        accept=".svg,image/svg+xml"
        style={{ display: 'none' }}
        onChange={handleImportSvgFile}
        data-testid="file-input-svg"
      />
      <input
        ref={fontInputRef}
        type="file"
        accept=".ttf,.otf,.woff,.woff2"
        style={{ display: 'none' }}
        onChange={handleImportFontFile}
        data-testid="file-input-font"
      />

      {/* Modal Dialogs */}
      <AddGlyphDialog
        open={addGlyphOpen}
        onClose={() => setAddGlyphOpen(false)}
        onSubmit={(input) => {
          const created = addCustomGlyph(input);
          showNotice(`تمت إضافة المحرف «${created.nameAr}».`);
        }}
      />

      <ConfirmNewProjectDialog
        open={newProjectOpen}
        onClose={() => setNewProjectOpen(false)}
        onConfirm={() => {
          resetProject();
          showNotice('تم إنشاء مشروع جديد بنجاح.');
        }}
      />

      {/* Status Live Region */}
      <div
        role="status"
        aria-live="polite"
        className={noticeAr ? 'studio-notice' : 'sr-only'}
        data-testid="studio-notice"
      >
        {noticeAr ?? ''}
      </div>
    </div>
  );
}
