'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSync } from '@tldraw/sync';
import {
  createTLStore,
  DefaultStylePanel,
  getSnapshot,
  loadSnapshot,
  Tldraw,
  type Editor,
  type TLAssetStore,
  type TLComponents,
  type TLEditorSnapshot,
  type TLImageShape,
  type TLShapeId,
} from 'tldraw';
import 'tldraw/tldraw.css';
import {
  arrangeAssetsByDirectionOnCanvas,
  focusCanvasCard,
  saveImageLayoutsFromEditor,
  syncActiveIssueSpotlight,
  syncProjectToCanvas,
  type CanvasAnnotationMode,
  type MultiImageComparisonAnchor,
} from '@/lib/canvas/coordinate-mapper';
import {
  allShapeUtils,
  customShapeUtils,
  type ReviewIssueShape,
} from '@/lib/canvas/shapes';
import { getCanvasSnapshot, saveCanvasSnapshot } from '@/lib/storage/repositories';
import {
  SCREENING_STATUS_LABELS,
  type AgentIssue,
  type AgentRole,
  type CanvasExplorationSuggestion,
  type ConsolidatedIssue,
  type HumanDecision,
  type ProjectAsset,
} from '@/lib/types/review';

export type CanvasDrawerTarget =
  | { kind: 'role_group'; assetId: string; role: AgentRole; activeIssueId?: string }
  | { kind: 'comparison_group'; reviewId: string; role: AgentRole; activeIssueId?: string }
  | { kind: 'comparison_frame'; reviewId: string; assetIds: string[]; activeIssueId?: string }
  | { kind: 'consolidated'; consolidatedId: string }
  | { kind: 'single'; issueId: string };

export interface SelectedImageBounds {
  assetIds: string[];
  /** Right edge X + top Y of the selected image shapes on canvas */
  anchorX: number;
  anchorY: number;
}

export interface CanvasFocusRequest {
  issueId?: string;
  assetId?: string;
  agentRole?: AgentRole;
  consolidatedId?: string;
  comparisonReviewId?: string;
  nonce: number;
}

export interface DesignReviewCanvasProps {
  projectId: string;
  assets: ProjectAsset[];
  issues: AgentIssue[];
  consolidatedIssues?: ConsolidatedIssue[];
  comparisonAnchors?: MultiImageComparisonAnchor[];
  decisionsMap: Record<string, HumanDecision>;
  viewMode: CanvasAnnotationMode;
  onViewModeChange: (mode: CanvasAnnotationMode) => void;
  activeSpotlightIssue?: AgentIssue | null;
  focusRequest?: CanvasFocusRequest | null;
  selectedAssetIds?: string[];
  onSelectTarget: (target: CanvasDrawerTarget) => void;
  onSelectedAssetsChange?: (selection: SelectedImageBounds) => void;
  onUnlocatedFocusAttempt?: () => void;
  onImportImageFiles?: (files: File[]) => Promise<void>;
  /** 01 Visual Canvas: AI direction classification, exploration coverage & manual screening */
  explorationSuggestion?: CanvasExplorationSuggestion | null;
  checkingExploration?: boolean;
  autoArrangeNonce?: number;
  onRunExplorationCheck?: () => Promise<void>;
  onUpdateAssetMeta?: (
    assetId: string,
    patch: Partial<
      Pick<
        ProjectAsset,
        'direction_tag' | 'screening_status' | 'screening_reason' | 'design_version'
      >
    >
  ) => Promise<void>;
}

interface InnerCanvasProps extends DesignReviewCanvasProps {
  onEditorReady: (editor: Editor) => void;
}

/**
 * Collapsible wrapper around tldraw's DefaultStylePanel so the right side of the canvas
 * stays completely unobstructed unless the user explicitly expands style controls.
 */
function CollapsibleStylePanel() {
  const [open, setOpen] = useState(false);

  return (
    <div
      className="pointer-events-auto mr-2 mt-2 flex flex-col items-end gap-1.5"
      onPointerDown={(e) => e.stopPropagation()}
    >
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white/95 px-2.5 py-1 text-[11px] font-medium text-slate-700 shadow-sm backdrop-blur hover:bg-slate-50"
      >
        <span>{open ? '收起样式' : '样式'}</span>
      </button>
      {open && <DefaultStylePanel />}
    </div>
  );
}

const CANVAS_COMPONENTS: TLComponents = {
  StylePanel: CollapsibleStylePanel,
};

function parseShapeTarget(shape: ReviewIssueShape): CanvasDrawerTarget | null {
  if (
    shape.props.cardMode === 'asset_tags' ||
    shape.props.cardMode === 'direction_header' ||
    shape.props.cardMode === 'active_bbox'
  ) {
    return null;
  }
  const key = shape.props.issueId;
  if (!key) return null;

  if (key.startsWith('group:')) {
    const parts = key.split(':');
    const role = parts[parts.length - 1] as AgentRole;
    const assetId = parts.slice(1, -1).join(':');
    if (assetId && role) {
      return { kind: 'role_group', assetId, role };
    }
  }
  if (key.startsWith('frame:')) {
    const reviewId = key.slice('frame:'.length);
    const assetIds = shape.props.assetId
      ? shape.props.assetId.split(',').filter(Boolean)
      : [];
    if (reviewId) {
      return { kind: 'comparison_frame', reviewId, assetIds };
    }
  }
  if (key.startsWith('compare:')) {
    const parts = key.split(':');
    const role = parts[parts.length - 1] as AgentRole;
    const reviewId = parts.slice(1, -1).join(':');
    if (reviewId && role) {
      return { kind: 'comparison_group', reviewId, role };
    }
  }
  if (key.startsWith('topic:')) {
    const consolidatedId = key.slice('topic:'.length);
    if (consolidatedId) {
      return { kind: 'consolidated', consolidatedId };
    }
  }
  return { kind: 'single', issueId: key };
}

/**
 * Synced canvas using `@tldraw/sync`.
 * Custom shapeUtils are registered identically on BOTH `useSync` and `<Tldraw>`.
 */
function SyncedTldrawCanvas({
  projectId,
  syncUri,
  onFallbackToLocal,
  onEditorReady,
  onImportImageFiles,
}: InnerCanvasProps & { syncUri: string; onFallbackToLocal: () => void }) {
  const roomUri = `${syncUri.replace(/\/+$/, '')}/room/${encodeURIComponent(projectId)}`;

  const assetStore: TLAssetStore = useMemo(
    () => ({
      async upload(_asset, file) {
        if (onImportImageFiles && file instanceof File && file.type.startsWith('image/')) {
          void onImportImageFiles([file]);
        }
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onloadend = () => resolve(typeof reader.result === 'string' ? reader.result : '');
          reader.onerror = () => reject(new Error('读取画布图片失败'));
          reader.readAsDataURL(file);
        });
        return { src: dataUrl };
      },
      resolve(asset) {
        return asset.props.src;
      },
    }),
    [onImportImageFiles]
  );

  const storeWithStatus = useSync({
    uri: roomUri,
    assets: assetStore,
    shapeUtils: allShapeUtils,
  });

  if (storeWithStatus.status === 'error') {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 bg-slate-50 p-6 text-center">
        <p className="text-sm font-medium text-amber-800">
          无法连接到实时协作服务 ({roomUri})
        </p>
        <p className="text-xs text-slate-500">
          {storeWithStatus.error?.message || '请检查同步服务状态，或切换至单浏览器本地画布模式继续评审。'}
        </p>
        <button
          type="button"
          onClick={onFallbackToLocal}
          className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800"
        >
          切换为本地画布模式 (IndexedDB)
        </button>
      </div>
    );
  }

  return (
    <Tldraw
      store={storeWithStatus}
      shapeUtils={customShapeUtils}
      components={CANVAS_COMPONENTS}
      onMount={onEditorReady}
    />
  );
}

/**
 * Local single-browser canvas backed by IndexedDB snapshot persistence.
 * Custom shapeUtils are registered identically on BOTH `createTLStore` and `<Tldraw>`.
 */
function LocalTldrawCanvas({ projectId, onEditorReady }: InnerCanvasProps) {
  const [ready, setReady] = useState(false);

  const localStore = useMemo(
    () =>
      createTLStore({
        shapeUtils: allShapeUtils,
      }),
    []
  );

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const saved = await getCanvasSnapshot(projectId);
        if (!cancelled && saved?.snapshot) {
          loadSnapshot(localStore, saved.snapshot as Partial<TLEditorSnapshot>);
        }
      } catch {
        // Ignore corrupt/incompatible legacy snapshot and start clean
      } finally {
        if (!cancelled) setReady(true);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [projectId, localStore]);

  useEffect(() => {
    if (!ready) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let dirty = false;

    const flushSave = () => {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      if (!dirty) return;
      dirty = false;
      void saveCanvasSnapshot(projectId, getSnapshot(localStore));
    };

    const cleanup = localStore.listen(
      () => {
        dirty = true;
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => {
          flushSave();
        }, 200);
      },
      { source: 'user', scope: 'document' }
    );

    const handlePointerUp = () => {
      if (dirty) flushSave();
    };
    const handleVisibilityOrUnload = () => {
      if (dirty) flushSave();
    };

    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('beforeunload', handleVisibilityOrUnload);
    document.addEventListener('visibilitychange', handleVisibilityOrUnload);

    return () => {
      cleanup();
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('beforeunload', handleVisibilityOrUnload);
      document.removeEventListener('visibilitychange', handleVisibilityOrUnload);
      // Always flush any pending layout edits before unmounting (e.g. switching workspace views)
      flushSave();
    };
  }, [projectId, localStore, ready]);

  if (!ready) {
    return (
      <div className="flex h-full items-center justify-center bg-slate-50 text-xs text-slate-500">
        正在从 IndexedDB 恢复本地画布状态...
      </div>
    );
  }

  return (
    <Tldraw
      store={localStore}
      shapeUtils={customShapeUtils}
      components={CANVAS_COMPONENTS}
      onMount={onEditorReady}
    />
  );
}

export function DesignReviewCanvas(props: DesignReviewCanvasProps) {
  const {
    projectId,
    assets,
    issues,
    consolidatedIssues = [],
    comparisonAnchors = [],
    decisionsMap,
    viewMode,
    onViewModeChange,
    activeSpotlightIssue = null,
    focusRequest,
    selectedAssetIds = [],
    onSelectTarget,
    onSelectedAssetsChange,
    onUnlocatedFocusAttempt,
    onImportImageFiles,
    explorationSuggestion,
    checkingExploration = false,
    autoArrangeNonce = 0,
    onRunExplorationCheck,
    onUpdateAssetMeta,
  } = props;

  const configuredSyncUri = process.env.NEXT_PUBLIC_TLDRAW_SYNC_URI?.trim() || '';
  const [useLocalFallback, setUseLocalFallback] = useState(!configuredSyncUri);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [isDragOver, setIsDragOver] = useState(false);
  const [importing, setImporting] = useState(false);
  const [syncStats, setSyncStats] = useState<{
    placedCards: number;
    attachedIssues: number;
    unattachedIssues: number;
  }>({ placedCards: 0, attachedIssues: 0, unattachedIssues: 0 });

  const onSelectTargetRef = useRef(onSelectTarget);
  onSelectTargetRef.current = onSelectTarget;
  const onSelectedAssetsChangeRef = useRef(onSelectedAssetsChange);
  onSelectedAssetsChangeRef.current = onSelectedAssetsChange;
  const onUnlocatedFocusAttemptRef = useRef(onUnlocatedFocusAttempt);
  onUnlocatedFocusAttemptRef.current = onUnlocatedFocusAttempt;
  const onImportImageFilesRef = useRef(onImportImageFiles);
  onImportImageFilesRef.current = onImportImageFiles;
  const adoptingShapeIdsRef = useRef<Set<string>>(new Set());
  const lastHandledFocusNonceRef = useRef<number | null>(null);
  const pointerDragScrollLockRef = useRef<{ active: boolean; y: number; x: number }>({
    active: false,
    y: 0,
    x: 0,
  });

  // Prevent browser auto-scroll from scrolling the outer page while mouse button is held & dragged inside canvas
  useEffect(() => {
    const handleWindowScroll = () => {
      if (pointerDragScrollLockRef.current.active) {
        window.scrollTo(
          pointerDragScrollLockRef.current.x,
          pointerDragScrollLockRef.current.y
        );
      }
    };
    const handlePointerRelease = () => {
      pointerDragScrollLockRef.current.active = false;
    };

    window.addEventListener('scroll', handleWindowScroll, { passive: true });
    window.addEventListener('pointerup', handlePointerRelease);
    window.addEventListener('pointercancel', handlePointerRelease);
    window.addEventListener('blur', handlePointerRelease);
    return () => {
      window.removeEventListener('scroll', handleWindowScroll);
      window.removeEventListener('pointerup', handlePointerRelease);
      window.removeEventListener('pointercancel', handlePointerRelease);
      window.removeEventListener('blur', handlePointerRelease);
    };
  }, []);

  const handleEditorReady = useCallback((mountedEditor: Editor) => {
    setEditor(mountedEditor);
  }, []);

  // Listen to tldraw selection changes:
  // 1) Selecting a `review-issue` card opens the right-side Drawer (role group or consolidated topic)
  // 2) Selecting 1+ design `image` shapes sets targeted assets for selective AI review
  useEffect(() => {
    if (!editor) return;

    let lastSelectedKey: string | null = null;
    let lastSelectedAssetKey = '';

    const cleanup = editor.store.listen(() => {
      const selected = editor.getSelectedShapes();

      if (selected.length === 1 && selected[0].type === 'review-issue') {
        const issueShape = selected[0] as ReviewIssueShape;
        const key = issueShape.props.issueId;
        if (key && key !== lastSelectedKey) {
          lastSelectedKey = key;
          const target = parseShapeTarget(issueShape);
          if (target) {
            onSelectTargetRef.current(target);
          }
        }
      } else {
        lastSelectedKey = null;
      }

      const selectedImages = selected.filter((s) => s.type === 'image');
      const nextAssetIds = Array.from(
        new Set(
          selectedImages
            .map((s) => (s.meta as { assetId?: string } | undefined)?.assetId)
            .filter((id): id is string => typeof id === 'string' && id.length > 0)
        )
      );

      let anchorX = 0;
      let anchorY = 0;
      if (selectedImages.length > 0) {
        let maxX = -Infinity;
        let minY = Infinity;
        for (const s of selectedImages) {
          const b = editor.getShapePageBounds(s.id);
          if (b) {
            maxX = Math.max(maxX, b.maxX);
            minY = Math.min(minY, b.minY);
          }
        }
        anchorX = Number.isFinite(maxX) ? maxX + 24 : 0;
        anchorY = Number.isFinite(minY) ? minY : 0;
      }

      const nextKey = `${[...nextAssetIds].sort().join(',')}@${Math.round(anchorX)},${Math.round(anchorY)}`;
      if (nextKey !== lastSelectedAssetKey) {
        lastSelectedAssetKey = nextKey;
        onSelectedAssetsChangeRef.current?.({
          assetIds: nextAssetIds,
          anchorX,
          anchorY,
        });
      }
    });

    return () => cleanup();
  }, [editor]);

  // Auto-adopt ANY native tldraw image shapes (inserted via tldraw bottom image tool, Ctrl+V paste,
  // or native drag-and-drop) into IndexedDB project assets so counts, left sidebar, and AI always sync!
  useEffect(() => {
    if (!editor) return;
    let disposed = false;
    let debounceTimer: ReturnType<typeof setTimeout> | null = null;

    const adoptUnmanagedNativeImages = async () => {
      if (disposed || !onImportImageFilesRef.current) return;
      const unmanaged = editor.getCurrentPageShapes().filter((s): s is TLImageShape => {
        if (s.type !== 'image') return false;
        const meta = s.meta as { assetId?: string } | undefined;
        return !meta?.assetId && !adoptingShapeIdsRef.current.has(s.id);
      });

      if (unmanaged.length === 0) return;
      for (const s of unmanaged) adoptingShapeIdsRef.current.add(s.id);

      const filesToImport: File[] = [];
      const adoptedShapeIds: TLShapeId[] = [];

      for (const shape of unmanaged) {
        const tldrawAssetId = shape.props.assetId;
        if (!tldrawAssetId) continue;
        const assetRecord = editor.getAsset(tldrawAssetId);
        const src =
          assetRecord && assetRecord.type === 'image' ? assetRecord.props.src : null;
        if (!src) continue;
        try {
          const resp = await fetch(src);
          const blob = await resp.blob();
          const rawName =
            (assetRecord && assetRecord.type === 'image' && assetRecord.props.name) ||
            `画布方案图-${shape.id.slice(-4)}.png`;
          const mime =
            blob.type && blob.type.startsWith('image/') ? blob.type : 'image/png';
          filesToImport.push(new File([blob], rawName, { type: mime }));
          adoptedShapeIds.push(shape.id);
        } catch {
          adoptingShapeIdsRef.current.delete(shape.id);
        }
      }

      if (!disposed && filesToImport.length > 0 && onImportImageFilesRef.current) {
        editor.deleteShapes(adoptedShapeIds);
        await onImportImageFilesRef.current(filesToImport);
      }
    };

    const scheduleAdopt = () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        void adoptUnmanagedNativeImages();
      }, 280);
    };

    // Check once on mount/snapshot load (adopts any existing unmanaged images immediately)
    scheduleAdopt();

    const cleanup = editor.store.listen(
      () => {
        scheduleAdopt();
      },
      { source: 'user', scope: 'document' }
    );

    return () => {
      disposed = true;
      if (debounceTimer) clearTimeout(debounceTimer);
      cleanup();
    };
  }, [editor]);

  const latestSyncDataRef = useRef({
    projectId,
    assets,
    issues,
    consolidatedIssues,
    comparisonAnchors,
    decisionsMap,
    viewMode,
    activeSpotlightIssue,
    useLocalFallback,
  });
  latestSyncDataRef.current = {
    projectId,
    assets,
    issues,
    consolidatedIssues,
    comparisonAnchors,
    decisionsMap,
    viewMode,
    activeSpotlightIssue,
    useLocalFallback,
  };

  // Follow moved/resized design images in real time AND persist exact image positions synchronously
  // to localStorage so refreshing NEVER resets custom layout and attached cards ALWAYS move with photos!
  useEffect(() => {
    if (!editor) return;
    let rafId: number | null = null;
    let syncing = false;
    let needsResync = false;
    const lastImagePosMap = new Map<string, string>();

    const captureCurrentImagePositions = (): boolean => {
      let changed = false;
      for (const shape of editor.getCurrentPageShapes()) {
        if (shape.type !== 'image') continue;
        const img = shape as TLImageShape;
        const key = `${Math.round(img.x)},${Math.round(img.y)},${Math.round(img.props.w)},${Math.round(img.props.h)}`;
        const prev = lastImagePosMap.get(img.id);
        if (prev !== undefined && prev !== key) {
          changed = true;
        }
        lastImagePosMap.set(img.id, key);
      }
      return changed;
    };

    // Seed initial positions
    captureCurrentImagePositions();

    const runFollowSync = () => {
      if (syncing) {
        needsResync = true;
        return;
      }
      syncing = true;
      needsResync = false;
      const d = latestSyncDataRef.current;

      // Persist exact image coordinates synchronously to localStorage (survives immediate F5!)
      saveImageLayoutsFromEditor(d.projectId, editor);

      void syncProjectToCanvas({
        editor,
        projectId: d.projectId,
        assets: d.assets,
        issues: d.issues,
        consolidatedIssues: d.consolidatedIssues,
        comparisonAnchors: d.comparisonAnchors,
        decisionsMap: d.decisionsMap,
        viewMode: d.viewMode,
      })
        .then(() => {
          const matchedAnchor = d.activeSpotlightIssue?.review_id
            ? d.comparisonAnchors.find(
                (a) => a.reviewId === d.activeSpotlightIssue?.review_id
              )
            : undefined;
          syncActiveIssueSpotlight(editor, d.activeSpotlightIssue, matchedAnchor?.assetIds);
        })
        .finally(() => {
          syncing = false;
          if (needsResync) {
            needsResync = false;
            runFollowSync();
          }
        });
    };

    const cleanup = editor.store.listen(
      () => {
        if (!captureCurrentImagePositions()) return;
        if (rafId !== null) cancelAnimationFrame(rafId);
        rafId = requestAnimationFrame(() => {
          rafId = null;
          runFollowSync();
        });
      },
      { scope: 'document' }
    );

    const handlePointerUp = () => {
      if (captureCurrentImagePositions()) {
        runFollowSync();
      } else {
        saveImageLayoutsFromEditor(latestSyncDataRef.current.projectId, editor);
      }
    };
    window.addEventListener('pointerup', handlePointerUp);

    return () => {
      cleanup();
      window.removeEventListener('pointerup', handlePointerUp);
      if (rafId !== null) cancelAnimationFrame(rafId);
    };
  }, [editor]);

  // Sync design images and right-side cards idempotently whenever data or viewMode updates
  useEffect(() => {
    if (!editor) return;
    let cancelled = false;

    void (async () => {
      const stats = await syncProjectToCanvas({
        editor,
        projectId,
        assets,
        issues,
        consolidatedIssues,
        comparisonAnchors,
        decisionsMap,
        viewMode,
      });
      if (!cancelled) {
        setSyncStats({
          placedCards: stats.placedCards,
          attachedIssues: stats.attachedIssues,
          unattachedIssues: stats.unattachedIssues,
        });
        if (stats.placedImages > 0) {
          editor.zoomToFit({ animation: { duration: 250 } });
        }
        if (useLocalFallback) {
          await saveCanvasSnapshot(projectId, getSnapshot(editor.store));
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    editor,
    assets,
    issues,
    consolidatedIssues,
    comparisonAnchors,
    decisionsMap,
    viewMode,
    projectId,
    useLocalFallback,
  ]);

  // Physically rearrange images by AI-classified direction whenever autoArrangeNonce increments
  const lastArrangeNonceRef = useRef<number>(0);
  useEffect(() => {
    if (!editor || autoArrangeNonce <= 0 || autoArrangeNonce === lastArrangeNonceRef.current) {
      return;
    }
    lastArrangeNonceRef.current = autoArrangeNonce;
    let cancelled = false;

    void (async () => {
      await syncProjectToCanvas({
        editor,
        projectId,
        assets,
        issues,
        consolidatedIssues,
        comparisonAnchors,
        decisionsMap,
        viewMode,
      });
      if (cancelled) return;
      arrangeAssetsByDirectionOnCanvas(editor, assets, projectId);
      await syncProjectToCanvas({
        editor,
        projectId,
        assets,
        issues,
        consolidatedIssues,
        comparisonAnchors,
        decisionsMap,
        viewMode,
      });
      if (!cancelled && useLocalFallback) {
        await saveCanvasSnapshot(projectId, getSnapshot(editor.store));
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    editor,
    autoArrangeNonce,
    assets,
    issues,
    consolidatedIssues,
    comparisonAnchors,
    decisionsMap,
    viewMode,
    projectId,
    useLocalFallback,
  ]);

  // Show on-demand bbox / multi-image spotlight highlights for the currently inspected issue
  useEffect(() => {
    if (!editor) return;
    const matchedAnchor = activeSpotlightIssue?.review_id
      ? comparisonAnchors.find((a) => a.reviewId === activeSpotlightIssue.review_id)
      : undefined;
    syncActiveIssueSpotlight(editor, activeSpotlightIssue, matchedAnchor?.assetIds);
  }, [editor, activeSpotlightIssue, comparisonAnchors]);

  // Respond to explicit focus requests strictly once per nonce
  useEffect(() => {
    if (!editor || !focusRequest) return;
    if (lastHandledFocusNonceRef.current === focusRequest.nonce) return;
    lastHandledFocusNonceRef.current = focusRequest.nonce;

    const ok = focusCanvasCard(editor, focusRequest);
    if (!ok) {
      onUnlocatedFocusAttemptRef.current?.();
    }
  }, [editor, focusRequest]);

  async function handleFilesImported(files: File[]) {
    if (!onImportImageFiles || files.length === 0) return;
    setImporting(true);
    try {
      await onImportImageFiles(files);
    } finally {
      setImporting(false);
    }
  }

  function handleDragOverCapture(e: React.DragEvent<HTMLDivElement>) {
    if (e.dataTransfer.types.includes('Files')) {
      e.preventDefault();
      e.stopPropagation();
      if (!isDragOver) setIsDragOver(true);
    }
  }

  function handleDragLeaveCapture(e: React.DragEvent<HTMLDivElement>) {
    if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
    setIsDragOver(false);
  }

  function handleDropCapture(e: React.DragEvent<HTMLDivElement>) {
    const droppedFiles = Array.from(e.dataTransfer.files ?? []).filter((f) =>
      f.type.startsWith('image/')
    );
    if (droppedFiles.length > 0 && onImportImageFiles) {
      e.preventDefault();
      e.stopPropagation();
      setIsDragOver(false);
      void handleFilesImported(droppedFiles);
    } else {
      setIsDragOver(false);
    }
  }

  const hasConsolidated = consolidatedIssues.length > 0;
  const viewModeBadge =
    viewMode === 'explore'
      ? '纯净探索视角'
      : viewMode === 'consolidated'
        ? `核心议题视角 (${consolidatedIssues.length})`
        : '四专业标注视角';

  return (
    <div className="flex flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
      {/* Compact canvas toolbar header (canvas tools only; primary mode is controlled by top nav) */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-3.5 py-2 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-semibold text-slate-800">设计画布</span>
          <span className="rounded-full bg-white px-2.5 py-0.5 text-[11px] font-medium text-slate-600 ring-1 ring-slate-200">
            {viewModeBadge}
          </span>
          {viewMode !== 'explore' ? (
            <button
              type="button"
              onClick={() => onViewModeChange('explore')}
              className="rounded border border-slate-200 bg-white px-2 py-0.5 text-[11px] text-slate-500 hover:bg-slate-100"
            >
              隐藏标注
            </button>
          ) : (
            issues.length > 0 && (
              <button
                type="button"
                onClick={() =>
                  onViewModeChange(hasConsolidated ? 'consolidated' : 'role_group')
                }
                className="rounded border border-slate-200 bg-white px-2 py-0.5 text-[11px] text-slate-500 hover:bg-slate-100"
              >
                显示标注
              </button>
            )
          )}

          {selectedAssetIds.length > 0 && (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-blue-50 px-2.5 py-0.5 text-[11px] font-medium text-blue-700 ring-1 ring-blue-200">
              <span>已选 {selectedAssetIds.length} 图</span>
              {editor && (
                <button
                  type="button"
                  onClick={() => editor.selectNone()}
                  className="text-blue-500 underline hover:text-blue-800"
                >
                  取消
                </button>
              )}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2.5 text-[11px] text-slate-500">
          <span>图 {assets.length}</span>
          <span>右侧卡片 {syncStats.placedCards}</span>
          {syncStats.unattachedIssues > 0 && (
            <span className="text-amber-700" title="跨多图且未绑定单张图片的全局建议">
              跨图全局 {syncStats.unattachedIssues}
            </span>
          )}
          {onImportImageFiles && (
            <label className="cursor-pointer rounded border border-blue-200 bg-blue-50 px-2.5 py-0.5 text-[11px] font-medium text-blue-700 hover:bg-blue-100">
              {importing ? '导入中...' : '+ 拖入/添加图片'}
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                multiple
                disabled={importing}
                onChange={(e) => {
                  const files = Array.from(e.target.files ?? []);
                  e.target.value = '';
                  void handleFilesImported(files);
                }}
                className="hidden"
              />
            </label>
          )}
          {onRunExplorationCheck && assets.length > 0 && (
            <button
              type="button"
              disabled={checkingExploration}
              onClick={() => void onRunExplorationCheck()}
              className="rounded border border-amber-300 bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-800 hover:bg-amber-100 disabled:opacity-50"
            >
              {checkingExploration ? 'AI 分析方向中...' : '✨ AI 方向分类 & 覆盖检查'}
            </button>
          )}
          {editor && assets.some((a) => Boolean(a.direction_tag)) && (
            <button
              type="button"
              onClick={() => {
                arrangeAssetsByDirectionOnCanvas(editor, assets, projectId);
                void syncProjectToCanvas({
                  editor,
                  projectId,
                  assets,
                  issues,
                  consolidatedIssues,
                  comparisonAnchors,
                  decisionsMap,
                  viewMode,
                });
              }}
              className="rounded border border-emerald-300 bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-800 hover:bg-emerald-100"
            >
              按方向重排
            </button>
          )}
          {editor && assets.length > 0 && (
            <button
              type="button"
              onClick={() => {
                const imgIds = editor
                  .getCurrentPageShapes()
                  .filter(
                    (s) =>
                      s.type === 'image' &&
                      typeof (s.meta as { assetId?: string } | undefined)?.assetId === 'string'
                  )
                  .map((s) => s.id);
                if (imgIds.length > 0) {
                  editor.select(...imgIds);
                }
              }}
              className="rounded border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
            >
              全选所有图片
            </button>
          )}
          {editor && (
            <button
              type="button"
              onClick={() => editor.zoomToFit({ animation: { duration: 250 } })}
              className="rounded border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
            >
              适配全图
            </button>
          )}
        </div>
      </div>

      {/* 01 Visual Canvas: Single-selected asset direction / version / screening quick bar */}
      {selectedAssetIds.length === 1 && onUpdateAssetMeta && (() => {
        const activeAsset = assets.find((a) => a.asset_id === selectedAssetIds[0]);
        if (!activeAsset) return null;
        return (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-blue-100 bg-blue-50/60 px-3.5 py-2 text-[11px]">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold text-blue-900">
                当前方案：{activeAsset.filename}
              </span>
              <label className="inline-flex items-center gap-1 text-slate-600">
                <span>方向</span>
                <input
                  type="text"
                  defaultValue={activeAsset.direction_tag ?? ''}
                  key={`dir-${activeAsset.asset_id}-${activeAsset.direction_tag ?? ''}`}
                  onBlur={(e) => {
                    const val = e.target.value.trim();
                    if (val !== (activeAsset.direction_tag ?? '')) {
                      void onUpdateAssetMeta(activeAsset.asset_id, {
                        direction_tag: val || undefined,
                      });
                    }
                  }}
                  placeholder="商务/功能/休闲"
                  className="w-24 rounded border border-slate-300 bg-white px-1.5 py-0.5 text-[11px]"
                />
              </label>
              <label className="inline-flex items-center gap-1 text-slate-600">
                <span>版本</span>
                <select
                  value={activeAsset.design_version ?? 'V1'}
                  onChange={(e) =>
                    void onUpdateAssetMeta(activeAsset.asset_id, {
                      design_version: e.target.value,
                    })
                  }
                  className="rounded border border-slate-300 bg-white px-1.5 py-0.5 text-[11px]"
                >
                  <option value="V1">V1</option>
                  <option value="V2">V2</option>
                  <option value="V3">V3</option>
                </select>
              </label>
              <label className="inline-flex items-center gap-1 text-slate-600">
                <span>筛选</span>
                <select
                  value={activeAsset.screening_status ?? 'exploring'}
                  onChange={(e) =>
                    void onUpdateAssetMeta(activeAsset.asset_id, {
                      screening_status: e.target.value as 'exploring' | 'kept' | 'eliminated',
                    })
                  }
                  className="rounded border border-slate-300 bg-white px-1.5 py-0.5 text-[11px] font-medium"
                >
                  {(['exploring', 'kept', 'eliminated'] as const).map((st) => (
                    <option key={st} value={st}>
                      {SCREENING_STATUS_LABELS[st]}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <input
              type="text"
              defaultValue={activeAsset.screening_reason ?? ''}
              key={`reason-${activeAsset.asset_id}-${activeAsset.screening_reason ?? ''}`}
              onBlur={(e) => {
                const val = e.target.value.trim();
                if (val !== (activeAsset.screening_reason ?? '')) {
                  void onUpdateAssetMeta(activeAsset.asset_id, {
                    screening_reason: val || undefined,
                  });
                }
              }}
              placeholder="记录保留 / 淘汰理由..."
              className="w-56 rounded border border-slate-300 bg-white px-2 py-0.5 text-[11px]"
            />
          </div>
        );
      })()}

      {/* 01 Exploration Coverage Check Suggestion Card (AI 提示相似方向 & 待补充探索) */}
      {explorationSuggestion && (
        <div className="space-y-1.5 border-b border-dashed border-amber-300 bg-amber-50/70 px-3.5 py-2 text-[11px] text-amber-950">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded bg-amber-200/80 px-1.5 py-0.5 font-semibold text-amber-900">
                AI 探索覆盖提示
              </span>
              <span>{explorationSuggestion.coverage_summary}</span>
            </div>
            {explorationSuggestion.suggested_directions.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[10px] font-medium text-amber-800/80">方向关键词：</span>
                {explorationSuggestion.suggested_directions.map((d, i) => (
                  <span
                    key={i}
                    title={d.reason}
                    className="rounded-full border border-amber-300 bg-white px-2.5 py-0.5 font-medium text-amber-900"
                  >
                    {d.title}
                  </span>
                ))}
              </div>
            )}
          </div>
          {explorationSuggestion.similar_groups && explorationSuggestion.similar_groups.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
              <span className="rounded bg-rose-100 px-1.5 py-0.5 font-semibold text-rose-800">
                相似方向提醒
              </span>
              {explorationSuggestion.similar_groups.map((g, idx) => (
                <span
                  key={idx}
                  className="rounded bg-white/90 px-2 py-0.5 text-slate-700 ring-1 ring-rose-200"
                >
                  {g.summary}
                </span>
              ))}
            </div>
          )}
        </div>
      )}

      {/* tldraw viewport with direct file drag-and-drop capture, drag scroll-lock & isolated stacking context */}
      <div
        className="relative isolate z-0 h-[560px] w-full select-none touch-none overflow-hidden overscroll-contain"
        onPointerDownCapture={() => {
          pointerDragScrollLockRef.current = {
            active: true,
            x: window.scrollX,
            y: window.scrollY,
          };
        }}
        onDragOverCapture={handleDragOverCapture}
        onDragLeaveCapture={handleDragLeaveCapture}
        onDropCapture={handleDropCapture}
      >
        {useLocalFallback || !configuredSyncUri ? (
          <LocalTldrawCanvas {...props} onEditorReady={handleEditorReady} />
        ) : (
          <SyncedTldrawCanvas
            {...props}
            syncUri={configuredSyncUri}
            onFallbackToLocal={() => setUseLocalFallback(true)}
            onEditorReady={handleEditorReady}
          />
        )}

        {isDragOver && (
          <div className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center bg-blue-600/15 backdrop-blur-[1px]">
            <div className="rounded-xl border-2 border-dashed border-blue-600 bg-white/95 px-6 py-4 text-center shadow-lg">
              <div className="text-sm font-semibold text-blue-700">
                松开即可将设计图导入画布
              </div>
              <div className="mt-1 text-xs text-slate-500">
                图片将自动保存至本地 IndexedDB，并立即参与四专业 AI 识别评审
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
