import React, { createContext, useContext, useEffect, useState } from 'react';
import {
  createEmptyGlyph,
  createPositionalGlyph,
  createStarterGlyphs,
  getBaseGlyphId,
  getPositionalGlyphId,
} from '../data/arabicCatalog';
import type {
  AqyProject,
  ArabicPosition,
  Contour,
  FontMetrics,
  GhostLayer,
  Glyph,
  GlyphLayerId,
  Guide,
} from '../types/project';

export const STORAGE_KEY = 'mamluk-glyphs-studio:aqy:v1';
export const MAX_HISTORY_DEPTH = 100;
export const AUTOSAVE_DEBOUNCE_MS = 300;

export interface HistorySnapshot {
  glyphs: Record<string, Glyph>;
  glyphOrder: string[];
  activeGlyphId: string;
  metrics: FontMetrics;
  globalGuides: Guide[];
  labelAr: string;
}

export interface StorageSaveResult {
  ok: boolean;
  quotaExceeded: boolean;
  warningAr: string | null;
  error?: unknown;
}

export type AutosaveStatus = 'saved' | 'saving' | 'warning';

export interface UpdateActionOptions {
  recordHistory?: boolean;
  labelAr?: string;
}

function cloneValue<T>(value: T): T {
  if (typeof structuredClone === 'function') {
    return structuredClone(value);
  }
  return JSON.parse(JSON.stringify(value)) as T;
}

export function createId(prefix = 'id'): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID().slice(0, 8)}`;
  }
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}`;
}

export function createDefaultMetrics(): FontMetrics {
  return {
    familyName: 'خط ثلث مملوكي',
    styleName: 'عادي',
    unitsPerEm: 1000,
    ascender: 800,
    capHeight: 720,
    xHeight: 320,
    baseline: 0,
    descender: -200,
    nuqtaSize: 42,
    qalamAngleDeg: 60,
    qalamWidth: 42,
  };
}

export function createDefaultProject(): AqyProject {
  const now = new Date().toISOString();
  const { glyphs, glyphOrder } = createStarterGlyphs();
  return {
    format: 'aqy',
    schemaVersion: 1,
    projectId: createId('aqy'),
    nameAr: 'مشروع خط ثلث مملوكي',
    createdAt: now,
    updatedAt: now,
    metrics: createDefaultMetrics(),
    globalGuides: [],
    activeGlyphId: glyphOrder[0] ?? 'alef-ar',
    previewText: 'أبجد هوز حطي',
    glyphs,
    glyphOrder,
  };
}

function isQuotaExceededError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const record = err as { name?: string; code?: number };
  return (
    record.name === 'QuotaExceededError' ||
    record.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    record.code === 22 ||
    record.code === 1014
  );
}

export function saveProjectToStorage(
  project: AqyProject,
  storage?: Pick<Storage, 'setItem'>,
): StorageSaveResult {
  const targetStorage =
    storage ?? (typeof window !== 'undefined' && window.localStorage ? window.localStorage : undefined);

  if (!targetStorage) {
    return { ok: false, quotaExceeded: false, warningAr: null };
  }

  try {
    const serialized = JSON.stringify(project);
    targetStorage.setItem(STORAGE_KEY, serialized);
    return { ok: true, quotaExceeded: false, warningAr: null };
  } catch (err) {
    if (isQuotaExceededError(err)) {
      return {
        ok: false,
        quotaExceeded: true,
        warningAr: 'تعذر الحفظ التلقائي: مساحة التخزين ممتلئة — احفظ المشروع كملف .aqy',
        error: err,
      };
    }
    return {
      ok: false,
      quotaExceeded: false,
      warningAr: 'تعذر الحفظ التلقائي محلياً — احفظ المشروع كملف .aqy',
      error: err,
    };
  }
}

export function isValidAqyProjectShape(value: unknown): value is AqyProject {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Partial<AqyProject>;
  if (candidate.format !== 'aqy' || candidate.schemaVersion !== 1) return false;
  if (!candidate.metrics || typeof candidate.metrics !== 'object') return false;
  if (!candidate.glyphs || typeof candidate.glyphs !== 'object') return false;
  if (!Array.isArray(candidate.glyphOrder)) return false;
  if (typeof candidate.activeGlyphId !== 'string') return false;
  return true;
}

export function loadProjectFromStorage(
  storage?: Pick<Storage, 'getItem'>,
): AqyProject | null {
  const targetStorage =
    storage ?? (typeof window !== 'undefined' && window.localStorage ? window.localStorage : undefined);

  if (!targetStorage) {
    return null;
  }

  try {
    const raw = targetStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!isValidAqyProjectShape(parsed)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export interface ProjectStoreState {
  project: AqyProject;
  undoStack: HistorySnapshot[];
  redoStack: HistorySnapshot[];
  autosaveStatus: AutosaveStatus;
  autosaveMessageAr: string;
}

export class ProjectStore {
  private state: ProjectStoreState;
  private listeners = new Set<() => void>();
  private autosaveTimer: ReturnType<typeof setTimeout> | null = null;
  private storage?: Pick<Storage, 'getItem' | 'setItem'>;

  constructor(initialProject?: AqyProject, storage?: Pick<Storage, 'getItem' | 'setItem'>) {
    this.storage = storage;
    const restored = initialProject ?? loadProjectFromStorage(storage) ?? createDefaultProject();
    this.state = {
      project: restored,
      undoStack: [],
      redoStack: [],
      autosaveStatus: 'saved',
      autosaveMessageAr: 'تم الحفظ تلقائياً',
    };
  }

  getState(): ProjectStoreState {
    return this.state;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(): void {
    for (const listener of this.listeners) {
      listener();
    }
  }

  private makeSnapshot(labelAr: string): HistorySnapshot {
    const { project } = this.state;
    return {
      glyphs: cloneValue(project.glyphs),
      glyphOrder: [...project.glyphOrder],
      activeGlyphId: project.activeGlyphId,
      metrics: cloneValue(project.metrics),
      globalGuides: cloneValue(project.globalGuides),
      labelAr,
    };
  }

  private scheduleAutosave(): void {
    this.state = {
      ...this.state,
      autosaveStatus: 'saving',
      autosaveMessageAr: 'جارٍ الحفظ...',
    };

    if (this.autosaveTimer !== null) {
      clearTimeout(this.autosaveTimer);
    }

    this.autosaveTimer = setTimeout(() => {
      this.autosaveTimer = null;
      this.flushAutosave();
    }, AUTOSAVE_DEBOUNCE_MS);
  }

  flushAutosave(): StorageSaveResult {
    if (this.autosaveTimer !== null) {
      clearTimeout(this.autosaveTimer);
      this.autosaveTimer = null;
    }

    const res = saveProjectToStorage(this.state.project, this.storage);
    if (res.ok) {
      this.state = {
        ...this.state,
        autosaveStatus: 'saved',
        autosaveMessageAr: 'تم الحفظ تلقائياً',
      };
    } else if (res.warningAr) {
      this.state = {
        ...this.state,
        autosaveStatus: 'warning',
        autosaveMessageAr: res.warningAr,
      };
    } else {
      this.state = {
        ...this.state,
        autosaveStatus: 'saved',
        autosaveMessageAr: 'تم الحفظ تلقائياً',
      };
    }
    this.emit();
    return res;
  }

  dispose(): void {
    if (this.autosaveTimer !== null) {
      clearTimeout(this.autosaveTimer);
      this.autosaveTimer = null;
    }
  }

  pushHistory(labelAr = 'تعديل'): void {
    const snapshot = this.makeSnapshot(labelAr);
    const nextUndo = [...this.state.undoStack, snapshot];
    if (nextUndo.length > MAX_HISTORY_DEPTH) {
      nextUndo.shift();
    }
    this.state = {
      ...this.state,
      undoStack: nextUndo,
      redoStack: [],
    };
    this.emit();
  }

  canUndo(): boolean {
    return this.state.undoStack.length > 0;
  }

  canRedo(): boolean {
    return this.state.redoStack.length > 0;
  }

  undo(): boolean {
    if (this.state.undoStack.length === 0) return false;
    const prev = this.state.undoStack[this.state.undoStack.length - 1];
    const currentSnapshot = this.makeSnapshot(prev.labelAr);
    const nextUndo = this.state.undoStack.slice(0, -1);
    const nextRedo = [...this.state.redoStack, currentSnapshot];
    if (nextRedo.length > MAX_HISTORY_DEPTH) {
      nextRedo.shift();
    }

    this.state = {
      ...this.state,
      project: {
        ...this.state.project,
        glyphs: cloneValue(prev.glyphs),
        glyphOrder: [...prev.glyphOrder],
        activeGlyphId: prev.activeGlyphId,
        metrics: cloneValue(prev.metrics),
        globalGuides: cloneValue(prev.globalGuides),
        updatedAt: new Date().toISOString(),
      },
      undoStack: nextUndo,
      redoStack: nextRedo,
    };
    this.scheduleAutosave();
    this.emit();
    return true;
  }

  redo(): boolean {
    if (this.state.redoStack.length === 0) return false;
    const next = this.state.redoStack[this.state.redoStack.length - 1];
    const currentSnapshot = this.makeSnapshot(next.labelAr);
    const nextRedo = this.state.redoStack.slice(0, -1);
    const nextUndo = [...this.state.undoStack, currentSnapshot];
    if (nextUndo.length > MAX_HISTORY_DEPTH) {
      nextUndo.shift();
    }

    this.state = {
      ...this.state,
      project: {
        ...this.state.project,
        glyphs: cloneValue(next.glyphs),
        glyphOrder: [...next.glyphOrder],
        activeGlyphId: next.activeGlyphId,
        metrics: cloneValue(next.metrics),
        globalGuides: cloneValue(next.globalGuides),
        updatedAt: new Date().toISOString(),
      },
      undoStack: nextUndo,
      redoStack: nextRedo,
    };
    this.scheduleAutosave();
    this.emit();
    return true;
  }

  setActiveGlyph(glyphId: string): void {
    if (!this.state.project.glyphs[glyphId]) return;
    if (this.state.project.activeGlyphId === glyphId) return;
    this.state = {
      ...this.state,
      project: {
        ...this.state.project,
        activeGlyphId: glyphId,
      },
    };
    this.scheduleAutosave();
    this.emit();
  }

  selectOrCreatePositionalGlyph(baseGlyphId: string, position: ArabicPosition): Glyph {
    const cleanBaseId = getBaseGlyphId(baseGlyphId);
    const targetId = getPositionalGlyphId(cleanBaseId, position);
    const existing = this.state.project.glyphs[targetId];
    if (existing) {
      this.setActiveGlyph(existing.id);
      return existing;
    }

    const baseGlyph =
      this.state.project.glyphs[cleanBaseId] ??
      this.state.project.glyphs[baseGlyphId] ??
      this.state.project.glyphs[this.state.project.activeGlyphId];

    const created = createPositionalGlyph(baseGlyph, position);
    this.pushHistory(`إنشاء شكل موضعي: ${created.nameAr}`);

    const baseIndex = this.state.project.glyphOrder.indexOf(cleanBaseId);
    const nextOrder = [...this.state.project.glyphOrder];
    if (baseIndex >= 0) {
      nextOrder.splice(baseIndex + 1, 0, created.id);
    } else {
      nextOrder.push(created.id);
    }

    this.state = {
      ...this.state,
      project: {
        ...this.state.project,
        glyphs: {
          ...this.state.project.glyphs,
          [created.id]: created,
        },
        glyphOrder: nextOrder,
        activeGlyphId: created.id,
        updatedAt: new Date().toISOString(),
      },
    };
    this.scheduleAutosave();
    this.emit();
    return created;
  }

  addCustomGlyph(input: {
    id?: string;
    char: string;
    nameAr: string;
    unicode?: number | null;
    position?: ArabicPosition;
    advanceWidth?: number;
  }): Glyph {
    const baseId = input.id?.trim() || `custom-${createId('g')}`;
    let uniqueId = baseId;
    let counter = 2;
    while (this.state.project.glyphs[uniqueId]) {
      uniqueId = `${baseId}-${counter}`;
      counter++;
    }

    const resolvedUnicode =
      input.unicode !== undefined
        ? input.unicode
        : input.char.length === 1
          ? input.char.charCodeAt(0)
          : null;

    const glyph = createEmptyGlyph({
      id: uniqueId,
      nameAr: input.nameAr.trim() || `حرف مخصص (${input.char})`,
      char: input.char,
      unicode: resolvedUnicode,
      position: input.position ?? 'isolated',
      advanceWidth: input.advanceWidth ?? 700,
    });

    this.pushHistory(`إضافة حرف: ${glyph.nameAr}`);
    this.state = {
      ...this.state,
      project: {
        ...this.state.project,
        glyphs: {
          ...this.state.project.glyphs,
          [glyph.id]: glyph,
        },
        glyphOrder: [...this.state.project.glyphOrder, glyph.id],
        activeGlyphId: glyph.id,
        updatedAt: new Date().toISOString(),
      },
    };
    this.scheduleAutosave();
    this.emit();
    return glyph;
  }

  updateGlyph(
    glyphId: string,
    updater: Partial<Glyph> | ((glyph: Glyph) => Glyph),
    options?: UpdateActionOptions,
  ): void {
    const target = this.state.project.glyphs[glyphId];
    if (!target) return;

    if (options?.recordHistory !== false) {
      this.pushHistory(options?.labelAr ?? `تعديل ${target.nameAr}`);
    }

    const now = new Date().toISOString();
    const updatedGlyph: Glyph =
      typeof updater === 'function'
        ? { ...updater(cloneValue(target)), updatedAt: now }
        : { ...target, ...updater, updatedAt: now };

    this.state = {
      ...this.state,
      project: {
        ...this.state.project,
        glyphs: {
          ...this.state.project.glyphs,
          [glyphId]: updatedGlyph,
        },
        updatedAt: now,
      },
    };
    this.scheduleAutosave();
    this.emit();
  }

  updateGlyphContours(
    glyphId: string,
    layerId: GlyphLayerId,
    contours: Contour[],
    options?: UpdateActionOptions,
  ): void {
    const target = this.state.project.glyphs[glyphId];
    if (!target) return;

    this.updateGlyph(
      glyphId,
      (glyph) => {
        const layerKey = layerId === 'thuluth-letterforms' ? 'letterforms' : 'nuqat';
        return {
          ...glyph,
          layers: {
            ...glyph.layers,
            [layerKey]: {
              ...glyph.layers[layerKey],
              contours: cloneValue(contours),
            },
          },
        };
      },
      {
        recordHistory: options?.recordHistory,
        labelAr: options?.labelAr ?? `تحرير مسار ${target.nameAr}`,
      },
    );
  }

  updateMetrics(patch: Partial<FontMetrics>, options?: UpdateActionOptions): void {
    if (options?.recordHistory !== false) {
      this.pushHistory(options?.labelAr ?? 'تحديث قياسات الخط');
    }

    this.state = {
      ...this.state,
      project: {
        ...this.state.project,
        metrics: {
          ...this.state.project.metrics,
          ...patch,
        },
        updatedAt: new Date().toISOString(),
      },
    };
    this.scheduleAutosave();
    this.emit();
  }

  addGuide(
    guide: Omit<Guide, 'id'> & { id?: string },
    scope: 'global' | 'glyph' = 'global',
  ): Guide {
    const newGuide: Guide = {
      ...guide,
      id: guide.id ?? createId('guide'),
    };

    if (scope === 'global') {
      this.pushHistory(`إضافة دليل: ${newGuide.labelAr}`);
      this.state = {
        ...this.state,
        project: {
          ...this.state.project,
          globalGuides: [...this.state.project.globalGuides, newGuide],
          updatedAt: new Date().toISOString(),
        },
      };
      this.scheduleAutosave();
      this.emit();
    } else {
      const activeId = this.state.project.activeGlyphId;
      this.updateGlyph(
        activeId,
        (glyph) => ({
          ...glyph,
          guides: [...glyph.guides, newGuide],
        }),
        { recordHistory: true, labelAr: `إضافة دليل للحرف: ${newGuide.labelAr}` },
      );
    }

    return newGuide;
  }

  removeGuide(guideId: string, scope: 'global' | 'glyph' = 'global'): void {
    if (scope === 'global') {
      this.pushHistory('حذف دليل');
      this.state = {
        ...this.state,
        project: {
          ...this.state.project,
          globalGuides: this.state.project.globalGuides.filter((g) => g.id !== guideId),
          updatedAt: new Date().toISOString(),
        },
      };
      this.scheduleAutosave();
      this.emit();
    } else {
      const activeId = this.state.project.activeGlyphId;
      this.updateGlyph(
        activeId,
        (glyph) => ({
          ...glyph,
          guides: glyph.guides.filter((g) => g.id !== guideId),
        }),
        { recordHistory: true, labelAr: 'حذف دليل الحرف' },
      );
    }
  }

  addGhostLayer(
    glyphId: string,
    layer: Omit<GhostLayer, 'id'> & { id?: string },
  ): GhostLayer {
    const newLayer: GhostLayer = {
      ...layer,
      id: layer.id ?? createId('ghost'),
    };

    this.updateGlyph(
      glyphId,
      (glyph) => ({
        ...glyph,
        ghostLayers: [...glyph.ghostLayers, newLayer],
      }),
      { recordHistory: true, labelAr: `إضافة طبقة تتبع: ${newLayer.nameAr}` },
    );

    return newLayer;
  }

  updateGhostLayer(
    glyphId: string,
    ghostId: string,
    patch: Partial<GhostLayer>,
    options?: UpdateActionOptions,
  ): void {
    this.updateGlyph(
      glyphId,
      (glyph) => ({
        ...glyph,
        ghostLayers: glyph.ghostLayers.map((layer) =>
          layer.id === ghostId ? { ...layer, ...patch } : layer,
        ),
      }),
      {
        recordHistory: options?.recordHistory ?? false,
        labelAr: options?.labelAr ?? 'تعديل طبقة التتبع',
      },
    );
  }

  removeGhostLayer(glyphId: string, ghostId: string): void {
    this.updateGlyph(
      glyphId,
      (glyph) => ({
        ...glyph,
        ghostLayers: glyph.ghostLayers.filter((layer) => layer.id !== ghostId),
      }),
      { recordHistory: true, labelAr: 'حذف طبقة التتبع' },
    );
  }

  loadProject(project: AqyProject): void {
    const cloned = cloneValue(project);
    const fallbackActive = cloned.glyphOrder[0] ?? Object.keys(cloned.glyphs)[0] ?? 'alef-ar';
    if (!cloned.glyphs[cloned.activeGlyphId]) {
      cloned.activeGlyphId = fallbackActive;
    }

    this.state = {
      ...this.state,
      project: cloned,
      undoStack: [],
      redoStack: [],
    };
    this.flushAutosave();
    this.emit();
  }

  resetProject(): void {
    const fresh = createDefaultProject();
    this.loadProject(fresh);
  }

  setPreviewText(previewText: string): void {
    if (this.state.project.previewText === previewText) return;
    this.state = {
      ...this.state,
      project: {
        ...this.state.project,
        previewText,
        updatedAt: new Date().toISOString(),
      },
    };
    this.scheduleAutosave();
    this.emit();
  }
}

export interface ProjectStoreContextValue {
  store: ProjectStore;
  state: ProjectStoreState;
  project: AqyProject;
  activeGlyph: Glyph;
  canUndo: boolean;
  canRedo: boolean;
  autosaveStatus: AutosaveStatus;
  autosaveMessageAr: string;
  setActiveGlyph: (glyphId: string) => void;
  selectOrCreatePositionalGlyph: (baseGlyphId: string, position: ArabicPosition) => Glyph;
  addCustomGlyph: (input: {
    id?: string;
    char: string;
    nameAr: string;
    unicode?: number | null;
    position?: ArabicPosition;
    advanceWidth?: number;
  }) => Glyph;
  updateGlyph: (
    glyphId: string,
    updater: Partial<Glyph> | ((glyph: Glyph) => Glyph),
    options?: UpdateActionOptions,
  ) => void;
  updateGlyphContours: (
    glyphId: string,
    layerId: GlyphLayerId,
    contours: Contour[],
    options?: UpdateActionOptions,
  ) => void;
  updateMetrics: (patch: Partial<FontMetrics>, options?: UpdateActionOptions) => void;
  addGuide: (guide: Omit<Guide, 'id'> & { id?: string }, scope?: 'global' | 'glyph') => Guide;
  removeGuide: (guideId: string, scope?: 'global' | 'glyph') => void;
  addGhostLayer: (glyphId: string, layer: Omit<GhostLayer, 'id'> & { id?: string }) => GhostLayer;
  updateGhostLayer: (
    glyphId: string,
    ghostId: string,
    patch: Partial<GhostLayer>,
    options?: UpdateActionOptions,
  ) => void;
  removeGhostLayer: (glyphId: string, ghostId: string) => void;
  loadProject: (project: AqyProject) => void;
  resetProject: () => void;
  setPreviewText: (text: string) => void;
  pushHistory: (labelAr?: string) => void;
  undo: () => boolean;
  redo: () => boolean;
  flushAutosave: () => StorageSaveResult;
}

const ProjectStoreContext = createContext<ProjectStoreContextValue | null>(null);

export interface ProjectStoreProviderProps {
  children: React.ReactNode;
  store?: ProjectStore;
}

export function ProjectStoreProvider({ children, store: providedStore }: ProjectStoreProviderProps) {
  const [store] = useState<ProjectStore>(() => providedStore ?? new ProjectStore());
  const [state, setState] = useState<ProjectStoreState>(() => store.getState());

  useEffect(() => {
    setState(store.getState());
    const unsubscribe = store.subscribe(() => {
      setState(store.getState());
    });

    const handleBeforeUnload = () => {
      store.flushAutosave();
    };
    window.addEventListener('beforeunload', handleBeforeUnload);

    return () => {
      unsubscribe();
      window.removeEventListener('beforeunload', handleBeforeUnload);
      if (!providedStore) {
        store.dispose();
      }
    };
  }, [store, providedStore]);

  const { project } = state;
  const activeGlyph =
    project.glyphs[project.activeGlyphId] ??
    project.glyphs[project.glyphOrder[0]] ??
    Object.values(project.glyphs)[0];

  const value: ProjectStoreContextValue = {
    store,
    state,
    project,
    activeGlyph,
    canUndo: state.undoStack.length > 0,
    canRedo: state.redoStack.length > 0,
    autosaveStatus: state.autosaveStatus,
    autosaveMessageAr: state.autosaveMessageAr,
    setActiveGlyph: (glyphId) => store.setActiveGlyph(glyphId),
    selectOrCreatePositionalGlyph: (baseId, pos) => store.selectOrCreatePositionalGlyph(baseId, pos),
    addCustomGlyph: (input) => store.addCustomGlyph(input),
    updateGlyph: (glyphId, updater, opts) => store.updateGlyph(glyphId, updater, opts),
    updateGlyphContours: (glyphId, layerId, contours, opts) =>
      store.updateGlyphContours(glyphId, layerId, contours, opts),
    updateMetrics: (patch, opts) => store.updateMetrics(patch, opts),
    addGuide: (guide, scope) => store.addGuide(guide, scope),
    removeGuide: (guideId, scope) => store.removeGuide(guideId, scope),
    addGhostLayer: (glyphId, layer) => store.addGhostLayer(glyphId, layer),
    updateGhostLayer: (glyphId, ghostId, patch, opts) =>
      store.updateGhostLayer(glyphId, ghostId, patch, opts),
    removeGhostLayer: (glyphId, ghostId) => store.removeGhostLayer(glyphId, ghostId),
    loadProject: (nextProject) => store.loadProject(nextProject),
    resetProject: () => store.resetProject(),
    setPreviewText: (text) => store.setPreviewText(text),
    pushHistory: (labelAr) => store.pushHistory(labelAr),
    undo: () => store.undo(),
    redo: () => store.redo(),
    flushAutosave: () => store.flushAutosave(),
  };

  return React.createElement(ProjectStoreContext.Provider, { value }, children);
}

export function useProjectStore(): ProjectStoreContextValue {
  const ctx = useContext(ProjectStoreContext);
  if (!ctx) {
    throw new Error('useProjectStore must be used inside a ProjectStoreProvider');
  }
  return ctx;
}
