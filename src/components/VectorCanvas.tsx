import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  closestPointOnContour,
  contourToSvgPathD,
  createGeoId,
  enforceHandleConstraint,
  resolveSegmentControls,
  splitCubicAt,
  vecDist,
} from '../geometry/bezier';
import { fitCubicSpline, rdpSimplify } from '../geometry/fitCurve';
import { createNuqtaStampContours, measureNuqtaDistance } from '../geometry/nuqta';
import { generateQalamContour } from '../geometry/qalam';
import { snapPoint } from '../geometry/snap';
import type { UpdateActionOptions } from '../state/projectStore';
import type {
  CanvasViewport,
  Contour,
  FontMetrics,
  Glyph,
  GlyphLayerId,
  Guide,
  NodePoint,
  PointType,
  SnapResult,
  ToolId,
  Vec2,
} from '../types/project';
import { GhostLayerView } from './GhostLayerView';
import { IconEye, IconEyeOff, IconNodes } from './Icons';
import type { SelectedNodeRef } from './InspectorPanel';

export interface VectorCanvasProps {
  glyph: Glyph;
  metrics: FontMetrics;
  globalGuides: Guide[];
  activeTool: ToolId;
  spacePanActive: boolean;
  activeLayerId: GlyphLayerId;
  onChangeActiveLayer: (layerId: GlyphLayerId) => void;
  nuqtaCount: 1 | 2 | 3;
  snapEnabled: boolean;
  showGuides: boolean;
  snapToGrid?: boolean;
  selectedNodes: SelectedNodeRef[];
  onSelectNodes: (nodes: SelectedNodeRef[]) => void;
  viewport: CanvasViewport;
  onChangeViewport: (vp: CanvasViewport | ((prev: CanvasViewport) => CanvasViewport)) => void;
  onUpdateGlyphContours: (
    glyphId: string,
    layerId: GlyphLayerId,
    contours: Contour[],
    options?: UpdateActionOptions,
  ) => void;
  onPushHistory: (labelAr?: string) => void;
  onNotice: (messageAr: string) => void;
  onUndo?: () => void;
  onRedo?: () => void;
  onToggleLayerVisible?: (layerId: GlyphLayerId) => void;
  onToggleGhostAllVisible?: () => void;
  showNodes?: boolean;
  onToggleShowNodes?: () => void;
}

type DragSession =
  | {
      kind: 'pan';
      startScreen: Vec2;
      startPan: Vec2;
    }
  | {
      kind: 'anchor';
      startFont: Vec2;
      snapshotContours: Contour[];
      movedKeys: Set<string>;
      historyPushed: boolean;
    }
  | {
      kind: 'handle';
      contourId: string;
      nodeId: string;
      which: 'in' | 'out';
      snapshotContours: Contour[];
      historyPushed: boolean;
    }
  | {
      kind: 'marquee';
      startFont: Vec2;
      currentFont: Vec2;
      additive: boolean;
    }
  | {
      kind: 'pen-handle';
      contourId: string;
      nodeId: string;
      anchor: Vec2;
      breakSymmetry: boolean;
      snapshotContours: Contour[];
    }
  | {
      kind: 'pencil';
      points: Vec2[];
    }
  | {
      kind: 'qalam';
      points: Vec2[];
    }
  | {
      kind: 'ruler';
      start: Vec2;
      end: Vec2;
    };

function cloneContours(contours: Contour[]): Contour[] {
  return contours.map((c) => ({
    ...c,
    nodes: c.nodes.map((n) => ({
      ...n,
      inHandle: n.inHandle ? { ...n.inHandle } : null,
      outHandle: n.outHandle ? { ...n.outHandle } : null,
    })),
  }));
}

function makeNodeKey(contourId: string, nodeId: string): string {
  return `${contourId}::${nodeId}`;
}

function isValidClosedOrOpenContour(contour: Contour): boolean {
  if (!contour.closed) return contour.nodes.length >= 2;
  return (
    contour.nodes.length >= 3 ||
    (contour.nodes.length === 2 &&
      contour.nodes.some((n) => n.inHandle !== null || n.outHandle !== null))
  );
}

export function VectorCanvas({
  glyph,
  metrics,
  globalGuides,
  activeTool,
  spacePanActive,
  activeLayerId,
  onChangeActiveLayer,
  nuqtaCount,
  snapEnabled,
  showGuides,
  snapToGrid = false,
  selectedNodes,
  onSelectNodes,
  viewport,
  onChangeViewport,
  onUpdateGlyphContours,
  onPushHistory,
  onNotice,
  onUndo,
  onRedo,
  onToggleLayerVisible,
  onToggleGhostAllVisible,
  showNodes = true,
  onToggleShowNodes,
}: VectorCanvasProps) {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const dragRef = useRef<DragSession | null>(null);
  const lastAutoFitWidthRef = useRef(0);
  const viewportRef = useRef<CanvasViewport>(viewport);
  viewportRef.current = viewport;

  const [stageSize, setStageSize] = useState({ width: 800, height: 600 });
  const [cursorFont, setCursorFont] = useState<Vec2>({ x: 0, y: 0 });
  const [snapFeedback, setSnapFeedback] = useState<SnapResult | null>(null);
  const [penDraftContourId, setPenDraftContourId] = useState<string | null>(null);
  const [freehandPreview, setFreehandPreview] = useState<Vec2[] | null>(null);
  const [marqueeBox, setMarqueeBox] = useState<{ a: Vec2; b: Vec2 } | null>(null);
  const [rulerMeasure, setRulerMeasure] = useState<{ start: Vec2; end: Vec2 } | null>(null);

  const activeLayer =
    activeLayerId === 'thuluth-letterforms' ? glyph.layers.letterforms : glyph.layers.nuqat;
  const allGuides = useMemo(
    () => [...globalGuides, ...glyph.guides],
    [globalGuides, glyph.guides],
  );

  const selectedKeySet = useMemo(() => {
    const set = new Set<string>();
    for (const item of selectedNodes) {
      set.add(makeNodeKey(item.contourId, item.nodeId));
    }
    return set;
  }, [selectedNodes]);

  const toScreen = useCallback(
    (pt: Vec2): Vec2 => ({
      x: viewport.panX + pt.x * viewport.zoom,
      y: viewport.panY - pt.y * viewport.zoom,
    }),
    [viewport],
  );

  const screenToFont = useCallback(
    (sx: number, sy: number): Vec2 => ({
      x: (sx - viewport.panX) / viewport.zoom,
      y: (viewport.panY - sy) / viewport.zoom,
    }),
    [viewport],
  );

  const getLocalScreenCoords = useCallback((clientX: number, clientY: number): Vec2 => {
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect) return { x: clientX, y: clientY };
    return {
      x: clientX - rect.left,
      y: clientY - rect.top,
    };
  }, []);

  const fitToArtboard = useCallback(() => {
    const w = Math.max(320, stageSize.width);
    const h = Math.max(240, stageSize.height);
    const advW = Math.max(400, glyph.advanceWidth);
    const fitZoom = Math.max(
      0.15,
      Math.min(2.4, Math.min((w * 0.68) / advW, (h * 0.74) / Math.max(200, metrics.unitsPerEm))),
    );
    const midY = (metrics.ascender + metrics.descender) * 0.5;
    onChangeViewport({
      zoom: fitZoom,
      panX: (w - advW * fitZoom) * 0.5,
      panY: h * 0.5 + midY * fitZoom,
    });
  }, [stageSize, glyph.advanceWidth, metrics.unitsPerEm, metrics.ascender, metrics.descender, onChangeViewport]);

  // Measure stage dimensions
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;

    const update = () => {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) {
        setStageSize({ width: r.width, height: r.height });
      }
    };
    update();

    if (typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver(update);
      observer.observe(el);
      return () => observer.disconnect();
    }
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, []);

  // Re-center artboard automatically on first load or when sidebars open/close
  useEffect(() => {
    if (
      stageSize.width > 100 &&
      stageSize.height > 100 &&
      Math.abs(stageSize.width - lastAutoFitWidthRef.current) > 40
    ) {
      lastAutoFitWidthRef.current = stageSize.width;
      fitToArtboard();
    }
  }, [stageSize.width, stageSize.height, fitToArtboard]);

  // Clear pen draft if switching glyph/layer/tool
  useEffect(() => {
    if (activeTool !== 'pen') {
      setPenDraftContourId(null);
    }
    if (activeTool !== 'ruler') {
      setRulerMeasure(null);
    }
  }, [activeTool, glyph.id, activeLayerId]);

  // Escape / Enter finish open pen contour
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'Enter') {
        if (penDraftContourId) {
          setPenDraftContourId(null);
        }
        if (e.key === 'Escape' && rulerMeasure) {
          setRulerMeasure(null);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [penDraftContourId, rulerMeasure]);

  const computeSnap = useCallback(
    (rawFont: Vec2, anchorOrigin?: Vec2 | null, excludeKeys?: Set<string>): SnapResult => {
      const anchors: Vec2[] = [];
      for (const c of [...glyph.layers.letterforms.contours, ...glyph.layers.nuqat.contours]) {
        for (const n of c.nodes) {
          if (excludeKeys && excludeKeys.has(makeNodeKey(c.id, n.id))) continue;
          anchors.push({ x: n.x, y: n.y });
        }
      }

      return snapPoint(rawFont, {
        zoom: viewport.zoom,
        enabled: snapEnabled,
        anchors,
        metrics,
        guides: allGuides,
        anchorOrigin: anchorOrigin ?? null,
        advanceWidth: glyph.advanceWidth,
        snapToGrid,
        gridStep: 10,
      });
    },
    [glyph, viewport.zoom, snapEnabled, metrics, allGuides, snapToGrid],
  );

  const hitTestActiveHandles = useCallback(
    (screenPt: Vec2): { contourId: string; nodeId: string; which: 'in' | 'out' } | null => {
      if (activeLayer.locked || !activeLayer.visible) return null;
      const hitRadius = 9;
      for (const contour of activeLayer.contours) {
        for (const node of contour.nodes) {
          const isNodeSel = selectedKeySet.has(makeNodeKey(contour.id, node.id));
          if (!isNodeSel && selectedNodes.length > 0) {
            // Still allow hitting visible handles of selected nodes or any handle if none selected
          }
          if (node.outHandle) {
            const s = toScreen(node.outHandle);
            if (vecDist(screenPt, s) <= hitRadius) {
              return { contourId: contour.id, nodeId: node.id, which: 'out' };
            }
          }
          if (node.inHandle) {
            const s = toScreen(node.inHandle);
            if (vecDist(screenPt, s) <= hitRadius) {
              return { contourId: contour.id, nodeId: node.id, which: 'in' };
            }
          }
        }
      }
      return null;
    },
    [activeLayer, selectedKeySet, selectedNodes.length, toScreen],
  );

  const hitTestActiveAnchors = useCallback(
    (screenPt: Vec2): { contourId: string; nodeId: string; node: NodePoint } | null => {
      if (activeLayer.locked || !activeLayer.visible) return null;
      const hitRadius = 10;
      for (const contour of activeLayer.contours) {
        for (const node of contour.nodes) {
          const s = toScreen(node);
          if (vecDist(screenPt, s) <= hitRadius) {
            return { contourId: contour.id, nodeId: node.id, node };
          }
        }
      }
      return null;
    },
    [activeLayer, toScreen],
  );

  useEffect(() => {
    const svgEl = svgRef.current;
    if (!svgEl) return;

    const onNativeWheel = (e: WheelEvent) => {
      e.preventDefault();
      const vp = viewportRef.current;
      const rect = svgEl.getBoundingClientRect();
      const localX = e.clientX - rect.left;
      const localY = e.clientY - rect.top;
      const beforeFontX = (localX - vp.panX) / vp.zoom;
      const beforeFontY = (vp.panY - localY) / vp.zoom;
      const zoomFactor = Math.exp(-e.deltaY * 0.0014);
      const nextZoom = Math.max(0.1, Math.min(8, vp.zoom * zoomFactor));
      onChangeViewport({
        zoom: nextZoom,
        panX: localX - beforeFontX * nextZoom,
        panY: localY + beforeFontY * nextZoom,
      });
    };

    svgEl.addEventListener('wheel', onNativeWheel, { passive: false });
    return () => {
      svgEl.removeEventListener('wheel', onNativeWheel);
    };
  }, [onChangeViewport]);

  const handlePointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    const svgEl = svgRef.current;
    if (!svgEl) return;

    const screenPt = getLocalScreenCoords(e.clientX, e.clientY);
    const rawFont = screenToFont(screenPt.x, screenPt.y);

    // Pan tool, Spacebar hold, or Middle mouse button
    if (activeTool === 'pan' || spacePanActive || e.button === 1) {
      svgEl.setPointerCapture(e.pointerId);
      dragRef.current = {
        kind: 'pan',
        startScreen: screenPt,
        startPan: { x: viewport.panX, y: viewport.panY },
      };
      return;
    }

    if (e.button !== 0) return;

    // Nuqta Stamper: stamps directly into #nuqat-diamonds regardless of activeLayerId
    if (activeTool === 'nuqta') {
      if (glyph.layers.nuqat.locked) {
        onNotice('طبقة النقاط مقفلة حالياً — افتح قفلها لإضافة النقاط.');
        return;
      }
      const snapped = computeSnap(rawFont);
      const stamped = createNuqtaStampContours(
        { x: snapped.x, y: snapped.y },
        metrics.nuqtaSize,
        nuqtaCount,
      );
      onUpdateGlyphContours(
        glyph.id,
        'nuqat-diamonds',
        [...glyph.layers.nuqat.contours, ...stamped],
        { recordHistory: true, labelAr: `ختم ${nuqtaCount} نقطة` },
      );
      setSnapFeedback(snapped.snapped ? snapped : null);
      return;
    }

    // Ruler tool
    if (activeTool === 'ruler') {
      svgEl.setPointerCapture(e.pointerId);
      const snapped = computeSnap(rawFont);
      const startPt = { x: snapped.x, y: snapped.y };
      setRulerMeasure({ start: startPt, end: startPt });
      dragRef.current = { kind: 'ruler', start: startPt, end: startPt };
      return;
    }

    if (activeLayer.locked) {
      onNotice(`الطبقة «${activeLayer.nameAr}» مقفلة حالياً.`);
      return;
    }

    // Select / Node editor
    if (activeTool === 'select') {
      const handleHit = hitTestActiveHandles(screenPt);
      if (handleHit) {
        svgEl.setPointerCapture(e.pointerId);
        dragRef.current = {
          kind: 'handle',
          contourId: handleHit.contourId,
          nodeId: handleHit.nodeId,
          which: handleHit.which,
          snapshotContours: cloneContours(activeLayer.contours),
          historyPushed: false,
        };
        return;
      }

      const anchorHit = hitTestActiveAnchors(screenPt);
      if (anchorHit) {
        const hitKey = makeNodeKey(anchorHit.contourId, anchorHit.nodeId);
        let nextSelected = [...selectedNodes];
        if (e.shiftKey) {
          if (selectedKeySet.has(hitKey)) {
            nextSelected = nextSelected.filter(
              (s) => makeNodeKey(s.contourId, s.nodeId) !== hitKey,
            );
          } else {
            nextSelected.push({ contourId: anchorHit.contourId, nodeId: anchorHit.nodeId });
          }
          onSelectNodes(nextSelected);
        } else if (!selectedKeySet.has(hitKey)) {
          nextSelected = [{ contourId: anchorHit.contourId, nodeId: anchorHit.nodeId }];
          onSelectNodes(nextSelected);
        }

        const movedKeys = new Set(nextSelected.map((s) => makeNodeKey(s.contourId, s.nodeId)));
        svgEl.setPointerCapture(e.pointerId);
        dragRef.current = {
          kind: 'anchor',
          startFont: rawFont,
          snapshotContours: cloneContours(activeLayer.contours),
          movedKeys,
          historyPushed: false,
        };
        return;
      }

      // Alt+Click on segment inserts node
      if (e.altKey) {
        const maxDist = 10 / viewport.zoom;
        for (const contour of activeLayer.contours) {
          const hit = closestPointOnContour(rawFont, contour);
          if (hit && hit.distance <= maxDist) {
            const n = contour.nodes.length;
            const i = hit.segmentIndex;
            const a = contour.nodes[i];
            const b = contour.nodes[(i + 1) % n];
            const { p0, p1, p2, p3 } = resolveSegmentControls(a, b);
            const { left, right } = splitCubicAt(p0, p1, p2, p3, hit.t);
            const newNode: NodePoint = {
              id: createGeoId('nd'),
              x: left[3].x,
              y: left[3].y,
              type: 'smooth',
              inHandle: left[2],
              outHandle: right[1],
            };
            const nextContours = activeLayer.contours.map((c) => {
              if (c.id !== contour.id) return c;
              const updatedNodes = c.nodes.map((nd, idx) => {
                if (idx === i) return { ...nd, outHandle: left[1] };
                if (idx === (i + 1) % n) return { ...nd, inHandle: right[2] };
                return nd;
              });
              updatedNodes.splice(i + 1, 0, newNode);
              return { ...c, nodes: updatedNodes };
            });
            onUpdateGlyphContours(glyph.id, activeLayerId, nextContours, {
              recordHistory: true,
              labelAr: 'إدراج عقدة على المسار',
            });
            onSelectNodes([{ contourId: contour.id, nodeId: newNode.id }]);
            return;
          }
        }
      }

      // Marquee selection
      svgEl.setPointerCapture(e.pointerId);
      if (!e.shiftKey) {
        onSelectNodes([]);
      }
      setMarqueeBox({ a: rawFont, b: rawFont });
      dragRef.current = {
        kind: 'marquee',
        startFont: rawFont,
        currentFont: rawFont,
        additive: e.shiftKey,
      };
      return;
    }

    // Pen Tool (P)
    if (activeTool === 'pen') {
      const draftContour = penDraftContourId
        ? activeLayer.contours.find((c) => c.id === penDraftContourId && !c.closed)
        : undefined;

      // Check closing on first node
      if (draftContour && draftContour.nodes.length >= 2) {
        const first = draftContour.nodes[0];
        if (vecDist(screenPt, toScreen(first)) <= 11) {
          const nextContours = activeLayer.contours.map((c) =>
            c.id === draftContour.id ? { ...c, closed: true } : c,
          );
          onUpdateGlyphContours(glyph.id, activeLayerId, nextContours, {
            recordHistory: true,
            labelAr: 'إغلاق مسار القلم',
          });
          setPenDraftContourId(null);
          onSelectNodes([{ contourId: draftContour.id, nodeId: first.id }]);
          return;
        }
      }

      const lastNode =
        draftContour && draftContour.nodes.length > 0
          ? draftContour.nodes[draftContour.nodes.length - 1]
          : null;
      const snapped = computeSnap(rawFont, lastNode);
      const anchorPos = { x: snapped.x, y: snapped.y };
      const newNode: NodePoint = {
        id: createGeoId('nd'),
        x: anchorPos.x,
        y: anchorPos.y,
        type: 'corner',
        inHandle: null,
        outHandle: null,
      };

      onPushHistory('إضافة عقدة بالقلم');
      let targetContourId: string;
      let nextContours: Contour[];

      if (draftContour) {
        targetContourId = draftContour.id;
        nextContours = activeLayer.contours.map((c) =>
          c.id === draftContour.id ? { ...c, nodes: [...c.nodes, newNode] } : c,
        );
      } else {
        targetContourId = createGeoId('cnt');
        setPenDraftContourId(targetContourId);
        nextContours = [
          ...activeLayer.contours,
          { id: targetContourId, closed: false, nodes: [newNode] },
        ];
      }

      onUpdateGlyphContours(glyph.id, activeLayerId, nextContours, {
        recordHistory: false,
      });
      onSelectNodes([{ contourId: targetContourId, nodeId: newNode.id }]);

      svgEl.setPointerCapture(e.pointerId);
      dragRef.current = {
        kind: 'pen-handle',
        contourId: targetContourId,
        nodeId: newNode.id,
        anchor: anchorPos,
        breakSymmetry: e.altKey,
        snapshotContours: nextContours,
      };
      return;
    }

    // Freehand Pencil (B)
    if (activeTool === 'pencil') {
      svgEl.setPointerCapture(e.pointerId);
      const pts = [rawFont];
      setFreehandPreview(pts);
      dragRef.current = { kind: 'pencil', points: pts };
      return;
    }

    // Calligraphic Reed Pen / Qalam (Q)
    if (activeTool === 'qalam') {
      svgEl.setPointerCapture(e.pointerId);
      const pts = [rawFont];
      setFreehandPreview(pts);
      dragRef.current = { kind: 'qalam', points: pts };
      return;
    }
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const screenPt = getLocalScreenCoords(e.clientX, e.clientY);
    const rawFont = screenToFont(screenPt.x, screenPt.y);
    setCursorFont(rawFont);

    const session = dragRef.current;
    if (!session) {
      // Hover snap preview for pen/nuqta/ruler
      if (activeTool === 'pen' || activeTool === 'nuqta' || activeTool === 'ruler') {
        const draftContour = penDraftContourId
          ? activeLayer.contours.find((c) => c.id === penDraftContourId && !c.closed)
          : undefined;
        const origin =
          draftContour && draftContour.nodes.length > 0
            ? draftContour.nodes[draftContour.nodes.length - 1]
            : null;
        const snap = computeSnap(rawFont, origin);
        setSnapFeedback(snap.snapped ? snap : null);
      } else {
        if (snapFeedback) setSnapFeedback(null);
      }
      return;
    }

    if (session.kind === 'pan') {
      const dx = screenPt.x - session.startScreen.x;
      const dy = screenPt.y - session.startScreen.y;
      onChangeViewport((prev) => ({
        ...prev,
        panX: session.startPan.x + dx,
        panY: session.startPan.y + dy,
      }));
      return;
    }

    if (session.kind === 'anchor') {
      if (!session.historyPushed) {
        onPushHistory('تحريك عقد المسار');
        session.historyPushed = true;
      }
      const deltaRaw = {
        x: rawFont.x - session.startFont.x,
        y: rawFont.y - session.startFont.y,
      };
      // Snap primary node if single or first moved node
      let dx = deltaRaw.x;
      let dy = deltaRaw.y;

      const firstSnapshotNode = (() => {
        for (const c of session.snapshotContours) {
          for (const n of c.nodes) {
            if (session.movedKeys.has(makeNodeKey(c.id, n.id))) {
              return n;
            }
          }
        }
        return null;
      })();

      if (firstSnapshotNode) {
        const candidate = { x: firstSnapshotNode.x + dx, y: firstSnapshotNode.y + dy };
        const snap = computeSnap(candidate, null, session.movedKeys);
        if (snap.snapped) {
          dx = snap.x - firstSnapshotNode.x;
          dy = snap.y - firstSnapshotNode.y;
          setSnapFeedback(snap);
        } else {
          setSnapFeedback(null);
        }
      }

      const nextContours = session.snapshotContours.map((c) => ({
        ...c,
        nodes: c.nodes.map((n) => {
          if (!session.movedKeys.has(makeNodeKey(c.id, n.id))) return n;
          return {
            ...n,
            x: n.x + dx,
            y: n.y + dy,
            inHandle: n.inHandle ? { x: n.inHandle.x + dx, y: n.inHandle.y + dy } : null,
            outHandle: n.outHandle ? { x: n.outHandle.x + dx, y: n.outHandle.y + dy } : null,
          };
        }),
      }));

      onUpdateGlyphContours(glyph.id, activeLayerId, nextContours, { recordHistory: false });
      return;
    }

    if (session.kind === 'handle') {
      if (!session.historyPushed) {
        onPushHistory('تعديل مقبض المنحنى');
        session.historyPushed = true;
      }
      const nextContours = session.snapshotContours.map((c) => {
        if (c.id !== session.contourId) return c;
        return {
          ...c,
          nodes: c.nodes.map((n) => {
            if (n.id !== session.nodeId) return n;
            const updated: NodePoint = {
              ...n,
              inHandle:
                session.which === 'in'
                  ? { x: rawFont.x, y: rawFont.y }
                  : n.inHandle
                    ? { ...n.inHandle }
                    : null,
              outHandle:
                session.which === 'out'
                  ? { x: rawFont.x, y: rawFont.y }
                  : n.outHandle
                    ? { ...n.outHandle }
                    : null,
            };
            return enforceHandleConstraint(updated, session.which);
          }),
        };
      });

      onUpdateGlyphContours(glyph.id, activeLayerId, nextContours, { recordHistory: false });
      return;
    }

    if (session.kind === 'marquee') {
      session.currentFont = rawFont;
      setMarqueeBox({ a: session.startFont, b: rawFont });
      return;
    }

    if (session.kind === 'pen-handle') {
      const distScreen = vecDist(toScreen(session.anchor), screenPt);
      if (distScreen < 4) return;

      const breakSym = e.altKey || session.breakSymmetry;
      const outH = { x: rawFont.x, y: rawFont.y };
      const inH = breakSym
        ? null
        : {
            x: 2 * session.anchor.x - rawFont.x,
            y: 2 * session.anchor.y - rawFont.y,
          };

      const nextContours = session.snapshotContours.map((c) => {
        if (c.id !== session.contourId) return c;
        return {
          ...c,
          nodes: c.nodes.map((n) => {
            if (n.id !== session.nodeId) return n;
            const nodeType: PointType = breakSym ? 'corner' : 'symmetric';
            return {
              ...n,
              type: nodeType,
              outHandle: outH,
              inHandle: inH ?? n.inHandle,
            };
          }),
        };
      });
      onUpdateGlyphContours(glyph.id, activeLayerId, nextContours, { recordHistory: false });
      return;
    }

    if (session.kind === 'pencil' || session.kind === 'qalam') {
      const last = session.points[session.points.length - 1];
      if (!last || vecDist(toScreen(last), screenPt) >= 3) {
        session.points.push(rawFont);
        setFreehandPreview([...session.points]);
      }
      return;
    }

    if (session.kind === 'ruler') {
      const snapped = computeSnap(rawFont, session.start);
      const endPt = { x: snapped.x, y: snapped.y };
      session.end = endPt;
      setRulerMeasure({ start: session.start, end: endPt });
      setSnapFeedback(snapped.snapped ? snapped : null);
    }
  };

  const handlePointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    const svgEl = svgRef.current;
    if (svgEl && svgEl.hasPointerCapture(e.pointerId)) {
      svgEl.releasePointerCapture(e.pointerId);
    }

    const session = dragRef.current;
    dragRef.current = null;
    if (!session) return;

    if (session.kind === 'anchor' || session.kind === 'handle') {
      setSnapFeedback(null);
      return;
    }

    if (session.kind === 'marquee') {
      const minX = Math.min(session.startFont.x, session.currentFont.x);
      const maxX = Math.max(session.startFont.x, session.currentFont.x);
      const minY = Math.min(session.startFont.y, session.currentFont.y);
      const maxY = Math.max(session.startFont.y, session.currentFont.y);

      const hits: SelectedNodeRef[] = [];
      for (const contour of activeLayer.contours) {
        for (const node of contour.nodes) {
          if (node.x >= minX && node.x <= maxX && node.y >= minY && node.y <= maxY) {
            hits.push({ contourId: contour.id, nodeId: node.id });
          }
        }
      }

      if (session.additive) {
        const merged = [...selectedNodes];
        for (const h of hits) {
          if (!selectedKeySet.has(makeNodeKey(h.contourId, h.nodeId))) {
            merged.push(h);
          }
        }
        onSelectNodes(merged);
      } else {
        onSelectNodes(hits);
      }
      setMarqueeBox(null);
      return;
    }

    if (session.kind === 'pencil') {
      setFreehandPreview(null);
      const pts = session.points;
      if (pts.length >= 2) {
        const closeThreshold = 14 / viewport.zoom;
        const shouldClose =
          pts.length >= 4 && vecDist(pts[0], pts[pts.length - 1]) <= closeThreshold;
        const simplified = rdpSimplify(pts, 5);
        const fitted = fitCubicSpline(simplified, shouldClose, 4);
        if (isValidClosedOrOpenContour(fitted)) {
          onUpdateGlyphContours(
            glyph.id,
            activeLayerId,
            [...activeLayer.contours, fitted],
            { recordHistory: true, labelAr: 'رسم حر ذكي' },
          );
        }
      }
      return;
    }

    if (session.kind === 'qalam') {
      setFreehandPreview(null);
      const pts = session.points;
      if (pts.length >= 1) {
        const contour = generateQalamContour(pts, metrics.qalamAngleDeg, metrics.qalamWidth);
        if (isValidClosedOrOpenContour(contour)) {
          onUpdateGlyphContours(
            glyph.id,
            activeLayerId,
            [...activeLayer.contours, contour],
            { recordHistory: true, labelAr: 'رسم بقلم القصب' },
          );
        }
      }
      return;
    }

    if (session.kind === 'ruler') {
      setSnapFeedback(null);
    }
  };

  const handleDoubleClick = (e: React.MouseEvent<SVGSVGElement>) => {
    if (activeTool !== 'select' || activeLayer.locked || !activeLayer.visible) return;
    const screenPt = getLocalScreenCoords(e.clientX, e.clientY);
    const rawFont = screenToFont(screenPt.x, screenPt.y);

    // 1. Double-click anchor cycles corner -> smooth -> symmetric
    const anchorHit = hitTestActiveAnchors(screenPt);
    if (anchorHit) {
      const cycle: Record<NodePoint['type'], NodePoint['type']> = {
        corner: 'smooth',
        smooth: 'symmetric',
        symmetric: 'corner',
      };
      const nextType = cycle[anchorHit.node.type];
      const nextContours = activeLayer.contours.map((c) => {
        if (c.id !== anchorHit.contourId) return c;
        const len = c.nodes.length;
        return {
          ...c,
          nodes: c.nodes.map((nd, idx) => {
            if (nd.id !== anchorHit.nodeId) return nd;
            let updated: NodePoint = { ...nd, type: nextType };
            if (nextType !== 'corner' && !updated.inHandle && !updated.outHandle && len >= 2) {
              const prev = c.nodes[(idx - 1 + len) % len];
              const next = c.nodes[(idx + 1) % len];
              const tx = next.x - prev.x;
              const ty = next.y - prev.y;
              const tLen = Math.hypot(tx, ty);
              if (tLen > 1) {
                const span = Math.min(80, tLen * 0.22);
                updated.inHandle = {
                  x: nd.x - (tx / tLen) * span,
                  y: nd.y - (ty / tLen) * span,
                };
                updated.outHandle = {
                  x: nd.x + (tx / tLen) * span,
                  y: nd.y + (ty / tLen) * span,
                };
              }
            }
            if (updated.outHandle) {
              updated = enforceHandleConstraint(updated, 'out');
            } else if (updated.inHandle) {
              updated = enforceHandleConstraint(updated, 'in');
            }
            return updated;
          }),
        };
      });

      onUpdateGlyphContours(glyph.id, activeLayerId, nextContours, {
        recordHistory: true,
        labelAr: 'تبديل نوع العقدة',
      });
      return;
    }

    // 2. Double-click segment inserts node via splitCubicAt
    const maxDist = 10 / viewport.zoom;
    for (const contour of activeLayer.contours) {
      const hit = closestPointOnContour(rawFont, contour);
      if (hit && hit.distance <= maxDist) {
        const n = contour.nodes.length;
        const i = hit.segmentIndex;
        const a = contour.nodes[i];
        const b = contour.nodes[(i + 1) % n];
        const { p0, p1, p2, p3 } = resolveSegmentControls(a, b);
        const { left, right } = splitCubicAt(p0, p1, p2, p3, hit.t);

        const newNode: NodePoint = {
          id: createGeoId('nd'),
          x: left[3].x,
          y: left[3].y,
          type: 'smooth',
          inHandle: left[2],
          outHandle: right[1],
        };

        const nextContours = activeLayer.contours.map((c) => {
          if (c.id !== contour.id) return c;
          const updatedNodes = c.nodes.map((nd, idx) => {
            if (idx === i) return { ...nd, outHandle: left[1] };
            if (idx === (i + 1) % n) return { ...nd, inHandle: right[2] };
            return nd;
          });
          updatedNodes.splice(i + 1, 0, newNode);
          return { ...c, nodes: updatedNodes };
        });

        onUpdateGlyphContours(glyph.id, activeLayerId, nextContours, {
          recordHistory: true,
          labelAr: 'إدراج عقدة على المسار',
        });
        onSelectNodes([{ contourId: contour.id, nodeId: newNode.id }]);
        return;
      }
    }
  };

  // Artboard screen coordinates
  const artboardTopLeft = toScreen({ x: 0, y: metrics.ascender });
  const artboardW = Math.max(100, glyph.advanceWidth) * viewport.zoom;
  const artboardH = metrics.unitsPerEm * viewport.zoom;
  const hasVisibleGhost = glyph.ghostLayers.some((g) => g.visible);
  const inkOpacity = hasVisibleGhost ? 0.54 : 0.88;

  // Grid lines
  const gridStep = viewport.zoom >= 1.5 ? 25 : 50;
  const gridLines = useMemo(() => {
    const lines: Array<{ x1: number; y1: number; x2: number; y2: number; key: string }> = [];
    const maxX = Math.max(glyph.advanceWidth, 400);
    for (let x = 0; x <= maxX; x += gridStep) {
      const sx = viewport.panX + x * viewport.zoom;
      lines.push({
        key: `gx-${x}`,
        x1: sx,
        y1: artboardTopLeft.y,
        x2: sx,
        y2: artboardTopLeft.y + artboardH,
      });
    }
    for (let y = metrics.descender; y <= metrics.ascender; y += gridStep) {
      const sy = viewport.panY - y * viewport.zoom;
      lines.push({
        key: `gy-${y}`,
        x1: artboardTopLeft.x,
        y1: sy,
        x2: artboardTopLeft.x + artboardW,
        y2: sy,
      });
    }
    return lines;
  }, [
    glyph.advanceWidth,
    gridStep,
    viewport.panX,
    viewport.panY,
    viewport.zoom,
    artboardTopLeft.x,
    artboardTopLeft.y,
    artboardW,
    artboardH,
    metrics.descender,
    metrics.ascender,
  ]);

  const metricLines = [
    { y: metrics.ascender, label: 'خط الألف', isBaseline: false },
    { y: metrics.capHeight, label: 'ارتفاع الصاعد', isBaseline: false },
    { y: metrics.xHeight, label: 'خط الأسنان', isBaseline: false },
    { y: metrics.baseline, label: 'السطر', isBaseline: true },
    { y: metrics.descender, label: 'خط الكاس', isBaseline: false },
  ];

  // Pen rubber band preview
  const penDraftContour =
    activeTool === 'pen' && penDraftContourId
      ? activeLayer.contours.find((c) => c.id === penDraftContourId && !c.closed)
      : undefined;
  const penLastNode =
    penDraftContour && penDraftContour.nodes.length > 0
      ? penDraftContour.nodes[penDraftContour.nodes.length - 1]
      : null;

  // Ruler readout
  const rulerInfo = useMemo(() => {
    if (!rulerMeasure) return null;
    const stats = measureNuqtaDistance(rulerMeasure.start, rulerMeasure.end, metrics.nuqtaSize);
    const sA = toScreen(rulerMeasure.start);
    const sB = toScreen(rulerMeasure.end);
    const tickCount = Math.floor(stats.distNuqta);
    const ticks: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];
    if (stats.distUnits > 1 && tickCount > 0 && tickCount <= 60) {
      const ux = (sB.x - sA.x) / Math.max(1, vecDist(sA, sB));
      const uy = (sB.y - sA.y) / Math.max(1, vecDist(sA, sB));
      const nx = -uy;
      const ny = ux;
      const stepPx = metrics.nuqtaSize * viewport.zoom;
      for (let k = 1; k <= tickCount; k++) {
        const px = sA.x + ux * k * stepPx;
        const py = sA.y + uy * k * stepPx;
        ticks.push({ x1: px - nx * 5, y1: py - ny * 5, x2: px + nx * 5, y2: py + ny * 5 });
      }
    }
    return { stats, sA, sB, ticks };
  }, [rulerMeasure, metrics.nuqtaSize, toScreen, viewport.zoom]);

  const cursorStyle =
    activeTool === 'pan' || spacePanActive
      ? 'grab'
      : activeTool === 'select'
        ? 'default'
        : 'crosshair';

  const renderLayerPaths = (layer: Glyph['layers']['letterforms'], fillOpacity: number) => {
    if (!layer.visible) return null;
    const dList = layer.contours
      .map((c) => contourToSvgPathD(c, toScreen))
      .filter((d) => d.length > 0);
    if (dList.length === 0) return null;
    const isLetterforms = layer.id === 'thuluth-letterforms';
    return (
      <g id={`canvas-${layer.id}`} data-testid={`canvas-layer-${layer.id}`}>
        {isLetterforms ? (
          <path
            d={dList.join(' ')}
            fill="#1A1612"
            fillOpacity={fillOpacity}
            fillRule="evenodd"
            stroke="#1A1612"
            strokeWidth={1.25}
          />
        ) : (
          dList.map((d, idx) => (
            <path
              key={`${layer.id}-${idx}`}
              d={d}
              fill="#1A1612"
              fillOpacity={fillOpacity}
              stroke="#1A1612"
              strokeWidth={1.1}
            />
          ))
        )}
      </g>
    );
  };

  const renderActiveControls = () => {
    if (!activeLayer.visible || activeLayer.locked) return null;
    // Keep canvas clean and pure while drawing; show node circles & handles when editing!
    const isEditingNodes = activeTool === 'select' || activeTool === 'pen';
    if (!showNodes || !isEditingNodes) return null;
    return (
      <g className="canvas-node-controls" data-testid="canvas-node-controls">
        {activeLayer.contours.map((contour) => {
          const openStrokeD = contourToSvgPathD(contour, toScreen);
          return (
            <g key={contour.id}>
              {!contour.closed && openStrokeD ? (
                <path
                  d={openStrokeD}
                  fill="none"
                  stroke="#4c7ea8"
                  strokeWidth={1.75}
                  strokeDasharray="4 3"
                  pointerEvents="none"
                />
              ) : null}

              {contour.nodes.map((node, idx) => {
                const sAnchor = toScreen(node);
                const isSelected = selectedKeySet.has(makeNodeKey(contour.id, node.id));
                const sIn = node.inHandle ? toScreen(node.inHandle) : null;
                const sOut = node.outHandle ? toScreen(node.outHandle) : null;
                const isStart = idx === 0;

                return (
                  <g key={node.id}>
                    {sIn ? (
                      <>
                        <line
                          x1={sAnchor.x}
                          y1={sAnchor.y}
                          x2={sIn.x}
                          y2={sIn.y}
                          stroke="#4c7ea8"
                          strokeWidth={1.2}
                          pointerEvents="none"
                        />
                        <circle
                          cx={sIn.x}
                          cy={sIn.y}
                          r={4.2}
                          fill="#f6f1e5"
                          stroke="#4c7ea8"
                          strokeWidth={1.5}
                          data-testid={`handle-in-${node.id}`}
                        />
                      </>
                    ) : null}

                    {sOut ? (
                      <>
                        <line
                          x1={sAnchor.x}
                          y1={sAnchor.y}
                          x2={sOut.x}
                          y2={sOut.y}
                          stroke="#4c7ea8"
                          strokeWidth={1.2}
                          pointerEvents="none"
                        />
                        <circle
                          cx={sOut.x}
                          cy={sOut.y}
                          r={4.2}
                          fill="#f6f1e5"
                          stroke="#4c7ea8"
                          strokeWidth={1.5}
                          data-testid={`handle-out-${node.id}`}
                        />
                      </>
                    ) : null}

                    {isStart ? (
                      <circle
                        cx={sAnchor.x}
                        cy={sAnchor.y}
                        r={8}
                        fill="none"
                        stroke="#5da37b"
                        strokeWidth={1.5}
                        pointerEvents="none"
                      />
                    ) : null}

                    {node.type === 'corner' ? (
                      <rect
                        x={sAnchor.x - 4.5}
                        y={sAnchor.y - 4.5}
                        width={9}
                        height={9}
                        fill={isSelected ? '#e0bb6b' : '#f6f1e5'}
                        stroke={isSelected ? '#1a1612' : '#4c7ea8'}
                        strokeWidth={1.75}
                        data-testid={`node-anchor-${node.id}`}
                      />
                    ) : node.type === 'symmetric' ? (
                      <rect
                        x={sAnchor.x - 4.5}
                        y={sAnchor.y - 4.5}
                        width={9}
                        height={9}
                        transform={`rotate(45 ${sAnchor.x} ${sAnchor.y})`}
                        fill={isSelected ? '#e0bb6b' : '#f6f1e5'}
                        stroke={isSelected ? '#1a1612' : '#c8a252'}
                        strokeWidth={1.75}
                        data-testid={`node-anchor-${node.id}`}
                      />
                    ) : (
                      <circle
                        cx={sAnchor.x}
                        cy={sAnchor.y}
                        r={5}
                        fill={isSelected ? '#e0bb6b' : '#f6f1e5'}
                        stroke={isSelected ? '#1a1612' : '#4c7ea8'}
                        strokeWidth={1.75}
                        data-testid={`node-anchor-${node.id}`}
                      />
                    )}
                  </g>
                );
              })}
            </g>
          );
        })}
      </g>
    );
  };

  // Procreate-style iPad touch gestures: 2-finger tap = Undo, 3-finger tap = Redo
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;

    let gestureStartTime = 0;
    let maxTouches = 0;
    let movedTooFar = false;
    const startPoints = new Map<number, Vec2>();

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length >= 2) {
        if (maxTouches < 2) {
          gestureStartTime = Date.now();
          movedTooFar = false;
          startPoints.clear();
          for (let i = 0; i < e.touches.length; i++) {
            const t = e.touches[i];
            startPoints.set(t.identifier, { x: t.clientX, y: t.clientY });
          }
        }
        maxTouches = Math.max(maxTouches, e.touches.length);
      }
    };

    const onTouchMove = (e: TouchEvent) => {
      if (maxTouches < 2) return;
      for (let i = 0; i < e.touches.length; i++) {
        const t = e.touches[i];
        const s = startPoints.get(t.identifier);
        if (s && Math.hypot(t.clientX - s.x, t.clientY - s.y) > 16) {
          movedTooFar = true;
        }
      }
    };

    const onTouchEnd = (e: TouchEvent) => {
      if (maxTouches >= 2 && e.touches.length === 0) {
        const elapsed = Date.now() - gestureStartTime;
        if (!movedTooFar && elapsed < 420) {
          if (maxTouches === 2 && onUndo) {
            e.preventDefault();
            onUndo();
            onNotice('↶ تراجع (إصبعين)');
          } else if (maxTouches >= 3 && onRedo) {
            e.preventDefault();
            onRedo();
            onNotice('↷ إعادة (ثلاثة أصابع)');
          }
        }
        maxTouches = 0;
        movedTooFar = false;
        startPoints.clear();
      }
    };

    el.addEventListener('touchstart', onTouchStart, { passive: true });
    el.addEventListener('touchmove', onTouchMove, { passive: true });
    el.addEventListener('touchend', onTouchEnd, { passive: false });
    return () => {
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('touchmove', onTouchMove);
      el.removeEventListener('touchend', onTouchEnd);
    };
  }, [onUndo, onRedo, onNotice]);

  const anyGhostVisible = glyph.ghostLayers.some((g) => g.visible);

  return (
    <main className="canvas-workspace" aria-label="مساحة الرسم المتجهي" data-testid="vector-canvas-workspace">
      <div className="canvas-stage" ref={stageRef}>
        <div className="canvas-hud-top">
          <div className="hud-pill" data-testid="canvas-glyph-badge">
            <strong style={{ color: 'var(--gold-bright)', fontSize: 15 }}>{glyph.char}</strong>
            <span>{glyph.nameAr}</span>
          </div>

          <div className="hud-pill hud-layers-mini" role="group" aria-label="إظهار وإخفاء الطبقات السريع">
            <button
              type="button"
              className={`btn btn-sm ${activeLayerId === 'thuluth-letterforms' ? 'active' : ''}`}
              onClick={() => onChangeActiveLayer('thuluth-letterforms')}
              data-testid="hud-layer-letterforms"
            >
              جسم
            </button>
            {onToggleLayerVisible ? (
              <button
                type="button"
                className={`btn btn-sm hud-eye-btn ${glyph.layers.letterforms.visible ? 'active' : ''}`}
                onClick={() => onToggleLayerVisible('thuluth-letterforms')}
                title="إظهار أو إخفاء جسم الحرف"
                aria-label="إظهار أو إخفاء جسم الحرف"
                data-testid="hud-eye-letterforms"
              >
                {glyph.layers.letterforms.visible ? <IconEye size={13} /> : <IconEyeOff size={13} />}
              </button>
            ) : null}

            <button
              type="button"
              className={`btn btn-sm ${activeLayerId === 'nuqat-diamonds' ? 'active' : ''}`}
              onClick={() => onChangeActiveLayer('nuqat-diamonds')}
              data-testid="hud-layer-nuqat"
            >
              نقاط
            </button>
            {onToggleLayerVisible ? (
              <button
                type="button"
                className={`btn btn-sm hud-eye-btn ${glyph.layers.nuqat.visible ? 'active' : ''}`}
                onClick={() => onToggleLayerVisible('nuqat-diamonds')}
                title="إظهار أو إخفاء النقاط المعينة"
                aria-label="إظهار أو إخفاء النقاط المعينة"
                data-testid="hud-eye-nuqat"
              >
                {glyph.layers.nuqat.visible ? <IconEye size={13} /> : <IconEyeOff size={13} />}
              </button>
            ) : null}

            {glyph.ghostLayers.length > 0 && onToggleGhostAllVisible ? (
              <button
                type="button"
                className={`btn btn-sm hud-eye-btn ${anyGhostVisible ? 'active' : ''}`}
                onClick={onToggleGhostAllVisible}
                title="إظهار أو إخفاء صور الشفّ المرجعية"
                data-testid="hud-eye-ghost"
              >
                {anyGhostVisible ? <IconEye size={13} /> : <IconEyeOff size={13} />}
                <span>شفّ</span>
              </button>
            ) : null}

            {onToggleShowNodes ? (
              <button
                type="button"
                className={`btn btn-sm hud-eye-btn ${showNodes ? 'active' : ''}`}
                onClick={onToggleShowNodes}
                title="إظهار أو إخفاء دوائر العقد والمقابض"
                data-testid="hud-toggle-nodes"
              >
                <IconNodes size={13} />
                <span>العقد</span>
              </button>
            ) : null}
          </div>
        </div>

        <svg
          ref={svgRef}
          className="canvas-svg"
          style={{ cursor: cursorStyle }}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onDoubleClick={handleDoubleClick}
          data-testid="vector-canvas-svg"
        >
          {/* Archival Parchment Artboard */}
          <rect
            x={artboardTopLeft.x}
            y={artboardTopLeft.y}
            width={artboardW}
            height={artboardH}
            fill="#F6F1E5"
            stroke="#c8a252"
            strokeOpacity={0.35}
            strokeWidth={1}
            data-testid="canvas-artboard"
          />

          {/* Subtle Artboard Grid */}
          <g className="canvas-grid" pointerEvents="none">
            {gridLines.map((line) => (
              <line
                key={line.key}
                x1={line.x1}
                y1={line.y1}
                x2={line.x2}
                y2={line.y2}
                stroke="rgba(26, 22, 18, 0.06)"
                strokeWidth={1}
              />
            ))}
          </g>

          {/* Ghost-Tracing Layers */}
          <GhostLayerView
            ghostLayers={glyph.ghostLayers}
            metrics={metrics}
            viewport={viewport}
          />

          {/* Arabic Calligraphy Metric Guides */}
          {showGuides ? (
            <g className="canvas-guides" pointerEvents="none" data-testid="canvas-guides">
              {metricLines.map((m) => {
                const sy = viewport.panY - m.y * viewport.zoom;
                return (
                  <g key={m.label}>
                    <line
                      x1={artboardTopLeft.x - 90}
                      y1={sy}
                      x2={artboardTopLeft.x + artboardW + 90}
                      y2={sy}
                      stroke={m.isBaseline ? 'rgba(182, 82, 62, 0.72)' : 'rgba(76, 126, 168, 0.48)'}
                      strokeWidth={m.isBaseline ? 1.5 : 1}
                      strokeDasharray={m.isBaseline ? undefined : '5 4'}
                    />
                    <text
                      x={artboardTopLeft.x + artboardW + 10}
                      y={sy - 4}
                      fill={m.isBaseline ? '#b6523e' : '#4c7ea8'}
                      fontSize={11}
                      textAnchor="start"
                    >
                      {m.label} ({m.y})
                    </text>
                  </g>
                );
              })}

              {/* Custom Guides */}
              {allGuides.map((g) => {
                if (g.orientation === 'horizontal') {
                  const sy = viewport.panY - g.position * viewport.zoom;
                  return (
                    <g key={g.id}>
                      <line
                        x1={artboardTopLeft.x - 100}
                        y1={sy}
                        x2={artboardTopLeft.x + artboardW + 100}
                        y2={sy}
                        stroke={g.color ?? '#c8a252'}
                        strokeWidth={1.25}
                        strokeDasharray="6 3"
                      />
                      <text x={artboardTopLeft.x - 8} y={sy - 4} fill="#c8a252" fontSize={10} textAnchor="end">
                        {g.labelAr}
                      </text>
                    </g>
                  );
                }
                if (g.orientation === 'vertical') {
                  const sx = viewport.panX + g.position * viewport.zoom;
                  return (
                    <g key={g.id}>
                      <line
                        x1={sx}
                        y1={artboardTopLeft.y - 60}
                        x2={sx}
                        y2={artboardTopLeft.y + artboardH + 60}
                        stroke={g.color ?? '#c8a252'}
                        strokeWidth={1.25}
                        strokeDasharray="6 3"
                      />
                      <text x={sx + 4} y={artboardTopLeft.y + 14} fill="#c8a252" fontSize={10}>
                        {g.labelAr}
                      </text>
                    </g>
                  );
                }
                const rad = ((g.angleDeg ?? metrics.qalamAngleDeg) * Math.PI) / 180;
                const dx = Math.cos(rad);
                const dy = Math.sin(rad);
                const p1 = toScreen({ x: -1200 * dx, y: g.position - 1200 * dy });
                const p2 = toScreen({ x: 1200 * dx, y: g.position + 1200 * dy });
                return (
                  <line
                    key={g.id}
                    x1={p1.x}
                    y1={p1.y}
                    x2={p2.x}
                    y2={p2.y}
                    stroke={g.color ?? '#c8a252'}
                    strokeWidth={1.25}
                    strokeDasharray="6 3"
                  />
                );
              })}
            </g>
          ) : null}

          {/* Vector Layers */}
          {renderLayerPaths(
            glyph.layers.letterforms,
            activeLayerId === 'thuluth-letterforms' ? inkOpacity : inkOpacity * 0.72,
          )}
          {renderLayerPaths(
            glyph.layers.nuqat,
            activeLayerId === 'nuqat-diamonds' ? inkOpacity : inkOpacity * 0.8,
          )}

          {/* Active Layer Anchors & Bézier Handles */}
          {renderActiveControls()}

          {/* Pen Rubber-band Preview */}
          {penLastNode ? (
            <line
              x1={toScreen(penLastNode).x}
              y1={toScreen(penLastNode).y}
              x2={toScreen(snapFeedback ? { x: snapFeedback.x, y: snapFeedback.y } : cursorFont).x}
              y2={toScreen(snapFeedback ? { x: snapFeedback.x, y: snapFeedback.y } : cursorFont).y}
              stroke="#c8a252"
              strokeWidth={1.25}
              strokeDasharray="4 4"
              pointerEvents="none"
            />
          ) : null}

          {/* Pencil / Qalam Live Freehand Preview */}
          {freehandPreview && freehandPreview.length > 1 ? (
            <polyline
              points={freehandPreview
                .map((p) => {
                  const s = toScreen(p);
                  return `${s.x},${s.y}`;
                })
                .join(' ')}
              fill="none"
              stroke={activeTool === 'qalam' ? '#c8a252' : '#4c7ea8'}
              strokeWidth={activeTool === 'qalam' ? Math.max(2, metrics.qalamWidth * viewport.zoom * 0.35) : 2}
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeOpacity={0.75}
              pointerEvents="none"
            />
          ) : null}

          {/* Marquee Selection Box */}
          {marqueeBox ? (
            (() => {
              const sA = toScreen(marqueeBox.a);
              const sB = toScreen(marqueeBox.b);
              return (
                <rect
                  x={Math.min(sA.x, sB.x)}
                  y={Math.min(sA.y, sB.y)}
                  width={Math.abs(sB.x - sA.x)}
                  height={Math.abs(sB.y - sA.y)}
                  fill="rgba(76, 126, 168, 0.14)"
                  stroke="#4c7ea8"
                  strokeWidth={1.2}
                  strokeDasharray="4 3"
                  pointerEvents="none"
                />
              );
            })()
          ) : null}

          {/* Interactive Nuqta Ruler Overlay */}
          {rulerInfo ? (
            <g className="ruler-overlay" pointerEvents="none" data-testid="nuqta-ruler-overlay">
              <line
                x1={rulerInfo.sA.x}
                y1={rulerInfo.sA.y}
                x2={rulerInfo.sB.x}
                y2={rulerInfo.sB.y}
                stroke="#b6523e"
                strokeWidth={2}
              />
              {rulerInfo.ticks.map((tk, i) => (
                <line
                  key={i}
                  x1={tk.x1}
                  y1={tk.y1}
                  x2={tk.x2}
                  y2={tk.y2}
                  stroke="#b6523e"
                  strokeWidth={1.4}
                />
              ))}
              <circle cx={rulerInfo.sA.x} cy={rulerInfo.sA.y} r={4} fill="#b6523e" />
              <circle cx={rulerInfo.sB.x} cy={rulerInfo.sB.y} r={4} fill="#b6523e" />
              <g
                transform={`translate(${(rulerInfo.sA.x + rulerInfo.sB.x) * 0.5}, ${(rulerInfo.sA.y + rulerInfo.sB.y) * 0.5 - 16})`}
              >
                <rect x={-72} y={-14} width={144} height={24} rx={6} fill="#1d1b18" stroke="#c8a252" />
                <text x={0} y={2} textAnchor="middle" fill="#e0bb6b" fontSize={11}>
                  {rulerInfo.stats.distNuqta.toFixed(1)} نقطة • {Math.round(rulerInfo.stats.distUnits)} و • {Math.round(rulerInfo.stats.angleDeg)}°
                </text>
              </g>
            </g>
          ) : null}

          {/* Smart Snapping Indicator */}
          {snapFeedback?.snapped ? (
            <g className="snap-indicator" pointerEvents="none" data-testid="snap-indicator">
              {snapFeedback.guideLine ? (
                <line
                  x1={toScreen({ x: snapFeedback.guideLine.x1, y: snapFeedback.guideLine.y1 }).x}
                  y1={toScreen({ x: snapFeedback.guideLine.x1, y: snapFeedback.guideLine.y1 }).y}
                  x2={toScreen({ x: snapFeedback.guideLine.x2, y: snapFeedback.guideLine.y2 }).x}
                  y2={toScreen({ x: snapFeedback.guideLine.x2, y: snapFeedback.guideLine.y2 }).y}
                  stroke="#e0bb6b"
                  strokeWidth={1}
                  strokeDasharray="3 3"
                />
              ) : null}
              <circle
                cx={toScreen({ x: snapFeedback.x, y: snapFeedback.y }).x}
                cy={toScreen({ x: snapFeedback.x, y: snapFeedback.y }).y}
                r={7}
                fill="none"
                stroke="#e0bb6b"
                strokeWidth={1.75}
              />
            </g>
          ) : null}
        </svg>

        <div className="canvas-hud-bottom">
          <div className="hud-pill" role="group" aria-label="التحكم في التكبير والتصغير">
            <button
              type="button"
              className="btn btn-sm btn-surface"
              onClick={() =>
                onChangeViewport((prev) => ({
                  ...prev,
                  zoom: Math.max(0.1, Number((prev.zoom / 1.25).toFixed(3))),
                }))
              }
              title="تصغير"
              data-testid="zoom-out-btn"
            >
              -
            </button>
            <button
              type="button"
              className="btn btn-sm btn-surface mono-ltr"
              onClick={() =>
                onChangeViewport((prev) => ({
                  ...prev,
                  zoom: 1,
                }))
              }
              title="حجم ١٠٠٪"
              data-testid="zoom-100-btn"
            >
              {Math.round(viewport.zoom * 100)}%
            </button>
            <button
              type="button"
              className="btn btn-sm btn-surface"
              onClick={fitToArtboard}
              title="احتواء المحرف داخل اللوحة"
              data-testid="zoom-fit-btn"
            >
              احتواء
            </button>
            <button
              type="button"
              className="btn btn-sm btn-surface"
              onClick={() =>
                onChangeViewport((prev) => ({
                  ...prev,
                  zoom: Math.min(8, Number((prev.zoom * 1.25).toFixed(3))),
                }))
              }
              title="تكبير"
              data-testid="zoom-in-btn"
            >
              +
            </button>
          </div>

          <div className="hud-pill status-readout" data-testid="canvas-coords-readout">
            <span>
              X:{Math.round(cursorFont.x)} Y:{Math.round(cursorFont.y)}
            </span>
            {snapFeedback?.snapped && snapFeedback.labelAr ? (
              <span style={{ color: '#e0bb6b', direction: 'rtl' }}>
                • التقط: {snapFeedback.labelAr}
              </span>
            ) : null}
          </div>
        </div>
      </div>
    </main>
  );
}
