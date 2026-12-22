'use client';

import { use, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { CanvasChatAssistant } from '@/app/_components/CanvasChatAssistant';
import { ConsolidationPanel } from '@/app/_components/ConsolidationPanel';
import { CriteriaPanel } from '@/app/_components/CriteriaPanel';
import { CrossExamPanel } from '@/app/_components/CrossExamPanel';
import type {
  CanvasDrawerTarget,
  CanvasFocusRequest,
  SelectedImageBounds,
} from '@/app/_components/DesignReviewCanvas';
import { IssueDetailDrawer } from '@/app/_components/IssueDetailDrawer';
import { IterationTrackerPanel } from '@/app/_components/IterationTrackerPanel';
import { TierFeedbackPanel } from '@/app/_components/TierFeedbackPanel';
import { VersionCompareTimeline } from '@/app/_components/VersionCompareTimeline';
import { SPECIALIST_AGENTS } from '@/lib/ai/agent-configs';
import {
  isValidNormalizedBBox,
  type CanvasAnnotationMode,
  type MultiImageComparisonAnchor,
} from '@/lib/canvas/coordinate-mapper';
import {
  compressImageForModel,
  MAX_ASSETS_PER_PROJECT,
  readImageDimensions,
  validateImageFile,
} from '@/lib/canvas/image-cropper';
import {
  addProjectAsset,
  deleteCriterion,
  deleteIterationTask,
  deleteTierFeedback,
  getProject,
  listProjectAgentIssues,
  listProjectAssets,
  listProjectConsolidatedIssues,
  listProjectCriteria,
  listProjectCrossExaminations,
  listProjectHumanDecisions,
  listProjectIterationTasks,
  listProjectReviews,
  listProjectTierFeedbacks,
  saveAgentIssues,
  saveConsolidatedIssues,
  saveCriteriaBatch,
  saveCriterion,
  saveCrossExaminations,
  saveHumanDecision,
  saveIterationTask,
  saveProject,
  saveReviewRecord,
  saveTierFeedback,
  updateAssetMetadata,
} from '@/lib/storage/repositories';
import {
  AGENT_ROLES,
  ASSET_VIEW_LABELS,
  DECISION_STATUS_LABELS,
  FEEDBACK_TIER_META,
  SCREENING_STATUS_LABELS,
  type AgentIssue,
  type AgentRole,
  type AgentRunRecord,
  type CanvasExplorationSuggestion,
  type CertaintyLabel,
  type ConsolidatedIssue,
  type CriterionPriority,
  type CriterionSourceType,
  type CrossExamination,
  type FeedbackTier,
  type HumanDecision,
  type IterationTask,
  type Project,
  type ProjectAsset,
  type ProjectCriterion,
  type ReviewPhase,
  type ReviewRecord,
  type TierFeedback,
} from '@/lib/types/review';

const DesignReviewCanvas = dynamic(
  () =>
    import('@/app/_components/DesignReviewCanvas').then((mod) => mod.DesignReviewCanvas),
  {
    ssr: false,
    loading: () => (
      <div className="flex h-[560px] items-center justify-center rounded-xl border border-slate-200 bg-white text-xs text-slate-500">
        正在加载 tldraw 设计评审画布...
      </div>
    ),
  }
);

const MAX_INLINE_IMAGE_BYTES = 32 * 1024 * 1024;
const MAX_INLINE_TOTAL_BYTES = 44 * 1024 * 1024;

interface ReviewStatusResponse {
  reviewId: string;
  projectId: string;
  phase: ReviewPhase;
  crossExamLocked: boolean;
  agents: AgentRunRecord[];
  summaryNotice: string | null;
  crossExaminations?: CrossExamination[];
  consolidatedIssues?: ConsolidatedIssue[];
  updatedAt: string;
}

type PrimaryWorkspaceView = 'canvas' | 'criteria' | 'review' | 'iterations';
type ReviewSubTab = 'issues' | 'cross_exam' | 'consolidated';
type FileSidebarFilter = 'all' | 'kept' | 'revised' | string;

const STATUS_DOT: Record<AgentRunRecord['status'], { text: string; className: string }> = {
  queued: { text: '待命', className: 'text-slate-400' },
  running: { text: '分析中…', className: 'text-blue-600 animate-pulse' },
  completed: { text: '完成', className: 'text-emerald-600' },
  failed: { text: '失败', className: 'text-rose-600' },
  timeout: { text: '超时', className: 'text-amber-700' },
};

function getCertaintyBadge(label: CertaintyLabel): { text: string; className: string } {
  switch (label) {
    case 'confirmed_visible':
      return { text: '画面可见', className: 'bg-sky-50 text-sky-700 ring-1 ring-sky-200' };
    case 'insufficient_data':
      return { text: '资料不足', className: 'bg-slate-100 text-slate-700 ring-1 ring-slate-200' };
    case 'needs_verification':
    default:
      return { text: '待验证', className: 'bg-amber-50 text-amber-800 ring-1 ring-amber-200' };
  }
}

function summarizeOneLine(text: string, maxLen = 58): string {
  const first = text.split(/[。！？\n]/)[0]?.trim() || text.trim();
  return first.length <= maxLen ? first : `${first.slice(0, maxLen)}…`;
}

function buildClientSummaryNotice(agents: AgentRunRecord[]): string | null {
  const completed = agents.filter((a) => a.status === 'completed');
  const timedOut = agents.filter((a) => a.status === 'timeout');
  const failed = agents.filter((a) => a.status === 'failed');

  if (timedOut.length === 1 && completed.length === 3 && failed.length === 0) {
    return `${SPECIALIST_AGENTS[timedOut[0].agentRole].name} 超时，其余 3 个结果正常`;
  }
  const abnormal = [...timedOut, ...failed];
  if (abnormal.length > 0 && completed.length > 0) {
    const names = abnormal.map((a) => SPECIALIST_AGENTS[a.agentRole].name).join('、');
    return `${names} 执行异常，其余 ${completed.length} 个结果正常`;
  }
  if (abnormal.length === agents.length && abnormal.length > 0) {
    return '全部 4 个 Agent 执行失败或超时，请检查环境变量配置后重试';
  }
  return null;
}

async function prepareAssetsPayload(assets: ProjectAsset[]) {
  const payloads = [];
  for (const asset of assets) {
    // Compress copy for API transport to stay safely under Vercel's 4.5 MB Serverless payload limit
    const compressed = await compressImageForModel(asset.blob, 1400, 0.84);
    payloads.push({
      assetId: asset.asset_id,
      viewType: ASSET_VIEW_LABELS[asset.view_type],
      filename: asset.filename,
      mimeType: compressed.mimeType,
      byteLength: compressed.byteLength,
      base64: compressed.base64,
      detailNote: asset.detail_note,
    });
  }
  return payloads;
}

export default function ProjectReviewPage({
  params,
}: {
  params: Promise<{ projectId: string }>;
}) {
  const { projectId } = use(params);

  const [project, setProject] = useState<Project | null>(null);
  const [assets, setAssets] = useState<ProjectAsset[]>([]);
  const [loading, setLoading] = useState(true);

  // Active review state
  const [reviewId, setReviewId] = useState<string | null>(null);
  const [phase, setPhase] = useState<ReviewPhase | null>(null);
  const [crossExamLocked, setCrossExamLocked] = useState(false);
  const [agents, setAgents] = useState<AgentRunRecord[]>(
    AGENT_ROLES.map((role) => ({ agentRole: role, status: 'queued', issues: [] }))
  );
  const [issues, setIssues] = useState<AgentIssue[]>([]);
  const [crossExaminations, setCrossExaminations] = useState<CrossExamination[]>([]);
  const [consolidatedIssues, setConsolidatedIssues] = useState<ConsolidatedIssue[]>([]);
  const [decisionsMap, setDecisionsMap] = useState<Record<string, HumanDecision>>({});

  // New 5-pillar workbench state (01 exploration, 02 criteria, 03 role toggle, 04 tier feedback, 05 iteration tasks)
  const [criteria, setCriteria] = useState<ProjectCriterion[]>([]);
  const [tierFeedbacks, setTierFeedbacks] = useState<TierFeedback[]>([]);
  const [iterationTasks, setIterationTasks] = useState<IterationTask[]>([]);
  const [explorationSuggestion, setExplorationSuggestion] =
    useState<CanvasExplorationSuggestion | null>(null);
  const [checkingExploration, setCheckingExploration] = useState(false);
  const [autoArrangeNonce, setAutoArrangeNonce] = useState(0);
  const [extractingCriteria, setExtractingCriteria] = useState(false);
  const [verifyingTaskId, setVerifyingTaskId] = useState<string | null>(null);
  const [enabledRoles, setEnabledRoles] = useState<Record<AgentRole, boolean>>({
    structure: true,
    manufacturing: true,
    market: true,
    experience: true,
  });

  // Canvas, Drawer & Progressive Disclosure state
  const [drawerTarget, setDrawerTarget] = useState<CanvasDrawerTarget | null>(null);
  const [activeSpotlightIssue, setActiveSpotlightIssue] = useState<AgentIssue | null>(null);
  const [canvasViewMode, setCanvasViewMode] = useState<CanvasAnnotationMode>('explore');
  const [selectedImages, setSelectedImages] = useState<SelectedImageBounds>({
    assetIds: [],
    anchorX: 0,
    anchorY: 0,
  });
  const [comparisonAnchors, setComparisonAnchors] = useState<MultiImageComparisonAnchor[]>([]);
  const selectedAssetIds = selectedImages.assetIds;
  const [onlySelectedAssetIssues, setOnlySelectedAssetIssues] = useState(false);
  const [expandedIssueIds, setExpandedIssueIds] = useState<Record<string, boolean>>({});
  const [focusRequest, setFocusRequest] = useState<CanvasFocusRequest | null>(null);
  const canvasSectionRef = useRef<HTMLDivElement | null>(null);

  const [summaryNotice, setSummaryNotice] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [retryingRole, setRetryingRole] = useState<AgentRole | null>(null);
  const [runningCrossExam, setRunningCrossExam] = useState(false);
  const [runningConsolidate, setRunningConsolidate] = useState(false);

  const [primaryView, setPrimaryView] = useState<PrimaryWorkspaceView>('canvas');
  const [reviewSubTab, setReviewSubTab] = useState<ReviewSubTab>('issues');
  const [fileFilter, setFileFilter] = useState<FileSidebarFilter>('all');
  const [selectedIterationBaseId, setSelectedIterationBaseId] = useState<string>('');
  const [roleFilter, setRoleFilter] = useState<AgentRole | 'all'>('all');
  const [hideInsufficientData, setHideInsufficientData] = useState(true);

  // Inline Brief editing state inside 02 mode (no need to fill Brief before entering canvas!)
  const [briefDraft, setBriefDraft] = useState('');
  const [goalsDraft, setGoalsDraft] = useState('');
  const [materialDraft, setMaterialDraft] = useState('');
  const [dimensionDraft, setDimensionDraft] = useState('');
  const [savingBrief, setSavingBrief] = useState(false);

  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const pollTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  function showToast(msg: string) {
    setToastMsg(msg);
    setTimeout(() => {
      setToastMsg((prev) => (prev === msg ? null : prev));
    }, 3500);
  }

  function stopPolling() {
    if (pollTimerRef.current) {
      clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }

  useEffect(() => {
    void (async () => {
      setLoading(true);
      try {
        const [
          proj,
          assetList,
          savedReviews,
          savedIssues,
          savedCross,
          savedConsolidated,
          savedDecisions,
          savedCriteria,
          savedFeedbacks,
          savedTasks,
        ] = await Promise.all([
          getProject(projectId),
          listProjectAssets(projectId),
          listProjectReviews(projectId),
          listProjectAgentIssues(projectId),
          listProjectCrossExaminations(projectId),
          listProjectConsolidatedIssues(projectId),
          listProjectHumanDecisions(projectId),
          listProjectCriteria(projectId),
          listProjectTierFeedbacks(projectId),
          listProjectIterationTasks(projectId),
        ]);
        setProject(proj ?? null);
        setAssets(assetList);
        if (proj) {
          setBriefDraft(proj.brief);
          setGoalsDraft(proj.design_goals);
          setMaterialDraft(proj.material_notes ?? '');
          setDimensionDraft(proj.dimension_notes ?? '');
        }

        if (savedReviews.length > 0) {
          const latest = savedReviews[0];
          setReviewId(latest.review_id);
          setPhase(latest.phase);
          setCrossExamLocked(latest.cross_exam_locked);
          setAgents(latest.agents);
        }
        if (savedIssues.length > 0) {
          setIssues(savedIssues);
        } else {
          setCanvasViewMode('explore');
        }
        if (savedCross.length > 0) setCrossExaminations(savedCross);
        if (savedConsolidated.length > 0) setConsolidatedIssues(savedConsolidated);
        if (savedCriteria.length > 0) setCriteria(savedCriteria);
        if (savedFeedbacks.length > 0) setTierFeedbacks(savedFeedbacks);
        if (savedTasks.length > 0) setIterationTasks(savedTasks);
        if (savedDecisions.length > 0) {
          const map: Record<string, HumanDecision> = {};
          for (const d of savedDecisions) map[d.target_id] = d;
          setDecisionsMap(map);
        }
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : '加载本地评审数据失败');
      } finally {
        setLoading(false);
      }
    })();

    return () => stopPolling();
  }, [projectId]);

  async function persistReviewRecordSnapshot(paramsToSave: {
    id: string;
    nextPhase: ReviewPhase;
    locked: boolean;
    nextAgents: AgentRunRecord[];
  }) {
    const record: ReviewRecord = {
      review_id: paramsToSave.id,
      project_id: projectId,
      phase: paramsToSave.nextPhase,
      cross_exam_locked: paramsToSave.locked,
      agents: paramsToSave.nextAgents,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    await saveReviewRecord(record);
  }

  function startPolling(targetReviewId: string) {
    stopPolling();

    const pollOnce = async () => {
      try {
        const res = await fetch(`/api/review/${targetReviewId}/status`, { cache: 'no-store' });
        if (!res.ok) {
          stopPolling();
          const err = (await res.json().catch(() => ({}))) as { error?: string };
          setErrorMsg(err.error || '轮询评审状态失败');
          return;
        }

        const data = (await res.json()) as ReviewStatusResponse;
        setPhase(data.phase);
        setCrossExamLocked(data.crossExamLocked);
        setAgents(data.agents);
        setSummaryNotice(data.summaryNotice);

        const incomingIssues = data.agents.flatMap((a) => a.issues);
        if (incomingIssues.length > 0) {
          setIssues((prev) => {
            const byId = new Map<string, AgentIssue>();
            for (const item of prev) byId.set(item.issue_id, item);
            for (const item of incomingIssues) byId.set(item.issue_id, item);
            return Array.from(byId.values());
          });
        }

        const allSettled = data.agents.every(
          (a) => a.status === 'completed' || a.status === 'failed' || a.status === 'timeout'
        );

        if (allSettled) {
          stopPolling();
          await persistReviewRecordSnapshot({
            id: data.reviewId,
            nextPhase: data.phase,
            locked: data.crossExamLocked,
            nextAgents: data.agents,
          });
          if (incomingIssues.length > 0) {
            await saveAgentIssues(incomingIssues);
          }
          showToast('四专业分析结果已合并保存，历史图片标注均已保留并重新整理排版');
        }
      } catch (err) {
        stopPolling();
        setErrorMsg(err instanceof Error ? err.message : '轮询网络异常');
      }
    };

    void pollOnce();
    pollTimerRef.current = setInterval(() => {
      void pollOnce();
    }, 1200);
  }

  const handleImportCanvasImages = useCallback(
    async (files: File[]) => {
      if (files.length === 0) return;
      setErrorMsg(null);

      const currentAssets = await listProjectAssets(projectId);
      if (currentAssets.length + files.length > MAX_ASSETS_PER_PROJECT) {
        setErrorMsg(`单个项目最多上传 ${MAX_ASSETS_PER_PROJECT} 张设计图片`);
        return;
      }

      try {
        let importedCount = 0;
        for (const file of files) {
          const validationError = validateImageFile(file);
          if (validationError) {
            throw new Error(validationError);
          }
          const dims = await readImageDimensions(file);
          await addProjectAsset({
            project_id: projectId,
            filename: file.name,
            view_type: currentAssets.length + importedCount === 0 ? 'front' : 'other',
            mime_type: file.type,
            byte_length: file.size,
            width: dims.width,
            height: dims.height,
            blob: file,
          });
          importedCount += 1;
        }
        const refreshed = await listProjectAssets(projectId);
        setAssets(refreshed);
        showToast(
          `已将 ${importedCount} 张图片导入画布并写入本地存储，可直接点击「1. 启动评审」进行识别`
        );
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : '拖入图片导入失败');
      }
    },
    [projectId]
  );

  const lastTargetAssetsRef = useRef<ProjectAsset[]>([]);

  async function invokeSingleAgentStateless(params: {
    targetReviewId: string;
    role: AgentRole;
    assetsPayload: Awaited<ReturnType<typeof prepareAssetsPayload>>;
  }): Promise<AgentRunRecord> {
    const startMs = Date.now();
    const startedAt = new Date().toISOString();

    try {
      const confirmedCriteria = criteria
        .filter((c) => c.confirmed)
        .map((c) => ({
          dimension: c.dimension,
          description: c.description,
          priority: c.priority,
          source_detail: c.source_detail,
        }));

      const res = await fetch('/api/agent/invoke', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectId: project!.project_id,
          reviewId: params.targetReviewId,
          agentRole: params.role,
          brief: project!.brief,
          designGoals: project!.design_goals,
          reviewFocus: project!.review_focus,
          materialNotes: project!.material_notes,
          dimensionNotes: project!.dimension_notes,
          criteria: confirmedCriteria,
          images: params.assetsPayload,
        }),
      });

      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        analysisNote?: string;
        issues?: AgentIssue[];
      };

      if (!res.ok) {
        const isTimeout = res.status === 504;
        return {
          agentRole: params.role,
          status: isTimeout ? 'timeout' : 'failed',
          startedAt,
          completedAt: new Date().toISOString(),
          durationMs: Date.now() - startMs,
          issues: [],
          error: {
            code: isTimeout ? 'TIMEOUT_504' : `HTTP_${res.status}`,
            message: data.error || `调用失败 (HTTP ${res.status})`,
            retryable: true,
          },
        };
      }

      return {
        agentRole: params.role,
        status: 'completed',
        startedAt,
        completedAt: new Date().toISOString(),
        durationMs: Date.now() - startMs,
        analysisNote: data.analysisNote,
        issues: data.issues ?? [],
      };
    } catch (err) {
      return {
        agentRole: params.role,
        status: 'failed',
        startedAt,
        completedAt: new Date().toISOString(),
        durationMs: Date.now() - startMs,
        issues: [],
        error: {
          code: 'NETWORK_ERROR',
          message: err instanceof Error ? err.message : '网络请求异常',
          retryable: true,
        },
      };
    }
  }

  async function handleStartReview() {
    if (!project) return;
    setStarting(true);
    setErrorMsg(null);
    setSummaryNotice(null);

    try {
      const targetAssets =
        selectedAssetIds.length > 0
          ? assets.filter((a) => selectedAssetIds.includes(a.asset_id))
          : assets;
      lastTargetAssetsRef.current = targetAssets;

      const assetsPayload = await prepareAssetsPayload(targetAssets);
      const nextReviewId = `REVIEW-${Date.now().toString(36).toUpperCase().slice(-5)}${Math.random()
        .toString(36)
        .slice(2, 6)
        .toUpperCase()}`;

      setReviewId(nextReviewId);
      setPhase('round1_running');
      setCrossExamLocked(false);

      const activeRoles = AGENT_ROLES.filter((r) => enabledRoles[r]);
      if (activeRoles.length === 0) {
        setErrorMsg('请至少勾选 1 个参与评审的专业角色');
        setStarting(false);
        return;
      }

      const initialAgents: AgentRunRecord[] = AGENT_ROLES.map((role) => ({
        agentRole: role,
        status: enabledRoles[role] ? 'running' : 'queued',
        issues: [],
      }));
      setAgents(initialAgents);

      // If user explicitly selected 2+ images on canvas (even duplicated copies),
      // anchor the comparison review cards right beside their selection bounding box!
      if (selectedImages.assetIds.length >= 2) {
        setComparisonAnchors((prev) => [
          ...prev,
          {
            reviewId: nextReviewId,
            assetIds: selectedImages.assetIds,
            x: selectedImages.anchorX,
            y: selectedImages.anchorY,
          },
        ]);
      }

      setCrossExaminations([]);
      setConsolidatedIssues([]);
      setReviewSubTab('issues');
      setCanvasViewMode('role_group');
      setStarting(false);

      // Stateless parallel dispatch for all enabled roles (100% Vercel Serverless compatible)
      const latestAgentsMap: Record<AgentRole, AgentRunRecord> = {
        structure: initialAgents[0],
        manufacturing: initialAgents[1],
        market: initialAgents[2],
        experience: initialAgents[3],
      };

      await Promise.allSettled(
        activeRoles.map(async (role) => {
          const record = await invokeSingleAgentStateless({
            targetReviewId: nextReviewId,
            role,
            assetsPayload,
          });
          latestAgentsMap[role] = record;

          const ordered = AGENT_ROLES.map((r) => latestAgentsMap[r]);
          setAgents(ordered);
          setSummaryNotice(buildClientSummaryNotice(ordered));

          if (record.issues.length > 0) {
            setIssues((prev) => {
              const byId = new Map<string, AgentIssue>();
              for (const item of prev) byId.set(item.issue_id, item);
              for (const item of record.issues) byId.set(item.issue_id, item);
              return Array.from(byId.values());
            });
            await saveAgentIssues(record.issues);
          }
        })
      );

      const finalAgents = AGENT_ROLES.map((r) => latestAgentsMap[r]);
      setPhase('round1_completed');
      setSummaryNotice(buildClientSummaryNotice(finalAgents));
      await persistReviewRecordSnapshot({
        id: nextReviewId,
        nextPhase: 'round1_completed',
        locked: false,
        nextAgents: finalAgents,
      });
      showToast('四专业分析结果已合并保存，右侧卡片已同步更新');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '启动评审失败');
      setStarting(false);
    }
  }

  async function handleRetrySingleAgent(role: AgentRole) {
    if (!project || !reviewId) return;
    setRetryingRole(role);
    setErrorMsg(null);

    try {
      const targetAssets =
        lastTargetAssetsRef.current.length > 0
          ? lastTargetAssetsRef.current
          : selectedAssetIds.length > 0
            ? assets.filter((a) => selectedAssetIds.includes(a.asset_id))
            : assets;

      const assetsPayload = await prepareAssetsPayload(targetAssets);

      setAgents((prev) =>
        prev.map((a) => (a.agentRole === role ? { ...a, status: 'running', error: undefined } : a))
      );

      const record = await invokeSingleAgentStateless({
        targetReviewId: reviewId,
        role,
        assetsPayload,
      });

      let updatedAgents: AgentRunRecord[] = [];
      setAgents((prev) => {
        updatedAgents = prev.map((a) => (a.agentRole === role ? record : a));
        return updatedAgents;
      });
      setSummaryNotice(buildClientSummaryNotice(updatedAgents));

      if (record.issues.length > 0) {
        setIssues((prev) => {
          const byId = new Map<string, AgentIssue>();
          for (const item of prev) byId.set(item.issue_id, item);
          for (const item of record.issues) byId.set(item.issue_id, item);
          return Array.from(byId.values());
        });
        await saveAgentIssues(record.issues);
      }

      await persistReviewRecordSnapshot({
        id: reviewId,
        nextPhase: 'round1_completed',
        locked: crossExamLocked,
        nextAgents: updatedAgents,
      });
      if (record.status === 'completed') {
        showToast(`${SPECIALIST_AGENTS[role].name} 重试成功，已保留其余专业结果`);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '重试 Agent 失败');
    } finally {
      setRetryingRole(null);
    }
  }

  async function handleRunCrossExamination() {
    if (!project || !reviewId || crossExamLocked) return;
    setRunningCrossExam(true);
    setErrorMsg(null);
    setPrimaryView('review');
    setReviewSubTab('cross_exam');

    try {
      const res = await fetch(`/api/review/${reviewId}/cross-examine`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectId: project.project_id,
          brief: project.brief,
          issues,
          round: 1,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        crossExaminations?: CrossExamination[];
      };

      if (!res.ok) {
        throw new Error(data.error || `执行交叉质疑失败 (HTTP ${res.status})`);
      }

      const items = data.crossExaminations ?? [];
      setCrossExaminations(items);
      setCrossExamLocked(true);
      setPhase('cross_exam_completed');

      await persistReviewRecordSnapshot({
        id: reviewId,
        nextPhase: 'cross_exam_completed',
        locked: true,
        nextAgents: agents,
      });
      if (items.length > 0) await saveCrossExaminations(items);
      showToast(`一轮交叉质疑完成（共 ${items.length} 条回应，已锁定 Round 1）`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '执行交叉质疑失败');
    } finally {
      setRunningCrossExam(false);
    }
  }

  async function handleRunConsolidation() {
    if (!project || !reviewId || issues.length === 0) return;
    setRunningConsolidate(true);
    setErrorMsg(null);
    setPrimaryView('review');
    setReviewSubTab('consolidated');

    try {
      const res = await fetch(`/api/review/${reviewId}/consolidate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectId: project.project_id,
          brief: project.brief,
          issues,
          crossExaminations,
          tierFeedbacks: tierFeedbacks.map((f) => ({
            tier: FEEDBACK_TIER_META[f.tier].label,
            author: f.author,
            content: f.content,
            asset_id: f.asset_id,
          })),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        consolidatedIssues?: ConsolidatedIssue[];
      };

      if (!res.ok) {
        throw new Error(data.error || `主协调 Agent 整合失败 (HTTP ${res.status})`);
      }

      const items = data.consolidatedIssues ?? [];
      setConsolidatedIssues(items);
      setPhase('consolidated');
      if (items.length > 0) {
        setCanvasViewMode('consolidated');
      }

      await persistReviewRecordSnapshot({
        id: reviewId,
        nextPhase: 'consolidated',
        locked: crossExamLocked,
        nextAgents: agents,
      });
      if (items.length > 0) await saveConsolidatedIssues(items);
      showToast(`主协调整合完成（共 ${items.length} 条核心议题，画布已切换至去重核心议题视图）`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '主协调 Agent 整合失败');
    } finally {
      setRunningConsolidate(false);
    }
  }

  const insufficientCount = useMemo(
    () => issues.filter((item) => item.certainty_label === 'insufficient_data').length,
    [issues]
  );

  const filteredIssues = useMemo(() => {
    let list = issues;
    if (hideInsufficientData) {
      list = list.filter((item) => item.certainty_label !== 'insufficient_data');
    }
    if (onlySelectedAssetIssues && selectedAssetIds.length > 0) {
      list = list.filter((item) => item.asset_id && selectedAssetIds.includes(item.asset_id));
    }
    if (roleFilter !== 'all') {
      list = list.filter((item) => item.agent_role === roleFilter);
    }
    return list;
  }, [issues, hideInsufficientData, roleFilter, onlySelectedAssetIssues, selectedAssetIds]);

  const singleAssetFallbackId = assets[0]?.asset_id;

  const handleLocateTargetOnCanvas = useCallback(
    (target: CanvasDrawerTarget) => {
      if (target.kind === 'consolidated') {
        setCanvasViewMode('consolidated');
        setFocusRequest({ consolidatedId: target.consolidatedId, nonce: Date.now() });
      } else if (target.kind === 'role_group') {
        setCanvasViewMode('role_group');
        setFocusRequest({
          assetId: target.assetId,
          agentRole: target.role,
          nonce: Date.now(),
        });
      } else if (target.kind === 'comparison_frame') {
        setCanvasViewMode('role_group');
        setFocusRequest({
          comparisonReviewId: target.reviewId,
          nonce: Date.now(),
        });
      } else if (target.kind === 'comparison_group') {
        setCanvasViewMode('role_group');
        setFocusRequest({
          comparisonReviewId: target.reviewId,
          agentRole: target.role,
          nonce: Date.now(),
        });
      } else {
        const issue = issues.find((i) => i.issue_id === target.issueId);
        const assetId = issue?.asset_id || singleAssetFallbackId;
        setCanvasViewMode('role_group');
        setFocusRequest({
          issueId: target.issueId,
          assetId,
          agentRole: issue?.agent_role,
          nonce: Date.now(),
        });
      }
      canvasSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    },
    [issues, singleAssetFallbackId]
  );

  const handleSaveDecision = useCallback(
    async (
      decision: HumanDecision,
      options?: {
        createTask?: boolean;
        targetLocation?: string;
        sourceAssetId?: string;
        rationale?: string;
      }
    ) => {
      await saveHumanDecision(decision);
      setDecisionsMap((prev) => ({
        ...prev,
        [decision.target_id]: decision,
      }));

      if (options?.createTask) {
        const goalText =
          decision.modified_suggestion ||
          decision.decision_note ||
          decision.modified_description ||
          options.rationale ||
          '按评审决策优化对应设计部位';
        const createdTask = await saveIterationTask({
          project_id: projectId,
          source_target_id: decision.target_id,
          source_asset_id: options.sourceAssetId,
          target_location: options.targetLocation || decision.target_id,
          goal: goalText,
          rationale: options.rationale || decision.decision_note || '',
          status: 'todo',
        });
        setIterationTasks((prev) => [createdTask, ...prev]);
        showToast(
          `已保存人工确认（${DECISION_STATUS_LABELS[decision.decision_status]}），并同步生成迭代修改任务`
        );
        return;
      }

      showToast(`已保存人工确认（${DECISION_STATUS_LABELS[decision.decision_status]}），画布已同步`);
    },
    [projectId]
  );

  // ============================================================
  // 01 Visual Canvas Exploration & Metadata Handlers
  // ============================================================

  const handleUpdateAssetMeta = useCallback(
    async (
      assetId: string,
      patch: Partial<
        Pick<
          ProjectAsset,
          'direction_tag' | 'screening_status' | 'screening_reason' | 'design_version'
        >
      >
    ) => {
      const updated = await updateAssetMetadata(assetId, patch);
      if (updated) {
        setAssets((prev) => prev.map((a) => (a.asset_id === assetId ? updated : a)));
        showToast('方案方向 / 版本 / 筛选状态已保存');
      }
    },
    []
  );

  const handleRunExplorationCheck = useCallback(async () => {
    if (!project || assets.length === 0) return;
    setCheckingExploration(true);
    setErrorMsg(null);
    try {
      const images = await prepareAssetsPayload(assets);
      const res = await fetch('/api/canvas/explore-check', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectId: project.project_id,
          brief: project.brief || '',
          images,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        classifications?: Array<{
          assetId: string;
          directionTag: string;
          multiTags?: string[];
          reason?: string;
        }>;
        similarGroups?: Array<{ asset_ids: string[]; summary: string }>;
        coverageSummary?: string;
        suggestedDirections?: Array<{ title: string; reason: string }>;
        checkedAt?: string;
      };
      if (!res.ok) throw new Error(data.error || 'AI 方向分类失败');

      if (data.classifications && data.classifications.length > 0) {
        for (const c of data.classifications) {
          await updateAssetMetadata(c.assetId, {
            direction_tag: c.directionTag,
            multi_tags: c.multiTags && c.multiTags.length > 0 ? c.multiTags : [c.directionTag],
            direction_reason: c.reason || undefined,
          });
        }
        const refreshed = await listProjectAssets(projectId);
        setAssets(refreshed);
        setCanvasViewMode('explore');
        setAutoArrangeNonce((n) => n + 1);
      }
      setExplorationSuggestion({
        coverage_summary: data.coverageSummary || '已完成画布多维度标签与方向归类',
        similar_groups: data.similarGroups ?? [],
        suggested_directions: data.suggestedDirections ?? [],
        checked_at: data.checkedAt || new Date().toISOString(),
      });
      showToast(
        `已完成 ${data.classifications?.length ?? 0} 个方案的多维度标签归类，并按主方向自动分组排布`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'AI 方向检查失败');
    } finally {
      setCheckingExploration(false);
    }
  }, [project, assets, projectId]);

  // ============================================================
  // 02 Dynamic Project Criteria Handlers
  // ============================================================

  const handleExtractCriteriaWithAI = useCallback(async () => {
    if (!project) return;
    setExtractingCriteria(true);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/criteria/extract', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectId: project.project_id,
          brief: project.brief,
          designGoals: project.design_goals,
          materialNotes: project.material_notes,
          dimensionNotes: project.dimension_notes,
          tierFeedbacks: tierFeedbacks.map((f) => ({
            tier: FEEDBACK_TIER_META[f.tier].label,
            author: f.author,
            content: f.content,
          })),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        criteria?: ProjectCriterion[];
      };
      if (!res.ok) throw new Error(data.error || 'AI 提取标准失败');
      const extracted = data.criteria ?? [];
      if (extracted.length > 0) {
        await saveCriteriaBatch(extracted);
        const refreshed = await listProjectCriteria(projectId);
        setCriteria(refreshed);
        showToast(`已由 AI 提取 ${extracted.length} 条动态项目判断标准`);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'AI 提取标准失败');
    } finally {
      setExtractingCriteria(false);
    }
  }, [project, projectId, tierFeedbacks]);

  const handleAddCriterion = useCallback(
    async (input: {
      dimension: string;
      description: string;
      source_type: CriterionSourceType;
      source_detail: string;
      priority: CriterionPriority;
    }) => {
      const saved = await saveCriterion({
        ...input,
        project_id: projectId,
        confirmed: true,
      });
      setCriteria((prev) => [...prev, saved]);
      showToast('已新增项目判断标准并保存');
    },
    [projectId]
  );

  const handleUpdateCriterion = useCallback(async (item: ProjectCriterion) => {
    const saved = await saveCriterion(item);
    setCriteria((prev) => prev.map((c) => (c.criterion_id === saved.criterion_id ? saved : c)));
  }, []);

  const handleDeleteCriterion = useCallback(async (criterionId: string) => {
    await deleteCriterion(criterionId);
    setCriteria((prev) => prev.filter((c) => c.criterion_id !== criterionId));
    showToast('已删除该判断标准');
  }, []);

  // ============================================================
  // 04 Cross-Tier Real Feedback Handlers
  // ============================================================

  const handleAddTierFeedback = useCallback(
    async (input: {
      tier: FeedbackTier;
      author: string;
      asset_id?: string;
      content: string;
    }) => {
      const saved = await saveTierFeedback({
        ...input,
        project_id: projectId,
      });
      setTierFeedbacks((prev) => [saved, ...prev]);
      showToast(`已录入「${FEEDBACK_TIER_META[input.tier].label}」真实评审反馈`);
    },
    [projectId]
  );

  const handlePromoteFeedbackToCriterion = useCallback(
    async (fb: TierFeedback) => {
      const newCrit = await saveCriterion({
        project_id: projectId,
        dimension: `${FEEDBACK_TIER_META[fb.tier].label}关注点`,
        description: fb.content,
        source_type: fb.tier === 'professional' ? 'domain_knowledge' : 'client_feedback',
        source_detail: `${FEEDBACK_TIER_META[fb.tier].label} · ${fb.author}`,
        priority: fb.tier === 'client' ? 'core' : 'important',
        confirmed: true,
      });
      const updatedFb = await saveTierFeedback({
        ...fb,
        promoted_to_criterion_id: newCrit.criterion_id,
      });
      setCriteria((prev) => [...prev, newCrit]);
      setTierFeedbacks((prev) =>
        prev.map((item) => (item.feedback_id === updatedFb.feedback_id ? updatedFb : item))
      );
      showToast('已将该真实反馈沉淀为动态项目判断标准（下轮评审自动生效）');
    },
    [projectId]
  );

  const handleDeleteTierFeedback = useCallback(async (feedbackId: string) => {
    await deleteTierFeedback(feedbackId);
    setTierFeedbacks((prev) => prev.filter((f) => f.feedback_id !== feedbackId));
  }, []);

  // ============================================================
  // 05 Continuous Iteration Task & AI V1->V2 Verification Handlers
  // ============================================================

  const handleUpdateIterationTask = useCallback(async (task: IterationTask) => {
    const saved = await saveIterationTask(task);
    setIterationTasks((prev) => prev.map((t) => (t.task_id === saved.task_id ? saved : t)));
  }, []);

  const handleDeleteIterationTask = useCallback(async (taskId: string) => {
    await deleteIterationTask(taskId);
    setIterationTasks((prev) => prev.filter((t) => t.task_id !== taskId));
  }, []);

  const handleVerifyTaskWithAI = useCallback(
    async (task: IterationTask) => {
      if (!project || !task.revised_asset_id) return;
      const revisedAsset = assets.find((a) => a.asset_id === task.revised_asset_id);
      if (!revisedAsset) return;
      const originalAsset = task.source_asset_id
        ? assets.find((a) => a.asset_id === task.source_asset_id)
        : undefined;

      setVerifyingTaskId(task.task_id);
      setErrorMsg(null);
      try {
        const [revisedPayload] = await prepareAssetsPayload([revisedAsset]);
        const originalPayload = originalAsset
          ? (await prepareAssetsPayload([originalAsset]))[0]
          : undefined;

        const res = await fetch('/api/iteration/verify', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            projectId: project.project_id,
            brief: project.brief,
            task: {
              target_location: task.target_location,
              original_problem: task.original_problem || task.rationale || '',
              problem_source: task.problem_source || '',
              goal: task.goal,
              preserved_values: task.preserved_values ?? [],
              constraints: task.constraints ?? [],
              rationale: task.rationale,
            },
            originalImage: originalPayload,
            revisedImage: revisedPayload,
          }),
        });
        const data = (await res.json().catch(() => ({}))) as {
          error?: string;
          verification_result?: IterationTask['verification_result'];
        };
        if (!res.ok || !data.verification_result) {
          throw new Error(data.error || 'AI 复查修改结果失败');
        }

        const updated = await saveIterationTask({
          ...task,
          status: data.verification_result.resolved ? 'confirmed' : 'pending_verify',
          verification_result: data.verification_result,
        });
        setIterationTasks((prev) =>
          prev.map((t) => (t.task_id === updated.task_id ? updated : t))
        );
        showToast('AI 已完成 V1→V2 修改结果对照复查');
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'AI 复查失败');
      } finally {
        setVerifyingTaskId(null);
      }
    },
    [project, assets]
  );

  const handlePromoteTaskExperience = useCallback(
    async (task: IterationTask) => {
      const newCrit = await saveCriterion({
        project_id: projectId,
        dimension: `迭代经验 · ${task.target_location}`,
        description: task.verification_result?.summary || task.goal,
        source_type: 'domain_knowledge',
        source_detail: `已确认迭代经验 (${task.task_id})`,
        priority: 'important',
        confirmed: true,
      });
      const updatedTask = await saveIterationTask({
        ...task,
        promoted_to_criterion_id: newCrit.criterion_id,
      });
      setCriteria((prev) => [...prev, newCrit]);
      setIterationTasks((prev) =>
        prev.map((t) => (t.task_id === updatedTask.task_id ? updatedTask : t))
      );
      showToast('已将该条迭代验证经验沉淀回「动态项目判断标准」');
    },
    [projectId]
  );

  const handleUploadRevisedVersion = useCallback(
    async (
      parentAssetId: string,
      file: File,
      options?: { note?: string; linkTask?: IterationTask }
    ) => {
      const parent = assets.find((a) => a.asset_id === parentAssetId) ?? assets[0];
      if (!parent) return;
      try {
        const dims = await readImageDimensions(file);
        const existingChildren = assets.filter((a) => a.parent_asset_id === parent.asset_id);
        const parentVerNum = Number((parent.design_version || 'V1').replace(/[^0-9]/g, '')) || 1;
        const nextVersion = `V${parentVerNum + existingChildren.length + 1}`;

        const createdAsset = await addProjectAsset({
          project_id: projectId,
          filename: file.name,
          view_type: parent.view_type,
          mime_type: file.type || 'image/png',
          byte_length: file.size,
          width: dims.width,
          height: dims.height,
          blob: file,
          direction_tag: parent.direction_tag,
          multi_tags: parent.multi_tags,
          screening_status: 'kept',
          screening_reason: options?.note || options?.linkTask?.goal || undefined,
          design_version: nextVersion,
          parent_asset_id: parent.asset_id,
        });

        const refreshed = await listProjectAssets(projectId);
        setAssets(refreshed);

        if (options?.linkTask) {
          const updatedTask = await saveIterationTask({
            ...options.linkTask,
            source_asset_id: options.linkTask.source_asset_id || parent.asset_id,
            revised_asset_id: createdAsset.asset_id,
            status: options.linkTask.status === 'todo' ? 'revised' : options.linkTask.status,
          });
          setIterationTasks((prev) =>
            prev.map((t) => (t.task_id === updatedTask.task_id ? updatedTask : t))
          );
          showToast(`已为任务上传改稿图 ${nextVersion}，并同步生成修改前后对比`);
        } else {
          showToast(`已上传修改版 ${nextVersion}，已加入演进时间轴与前后对比`);
        }
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : '上传修改版失败');
      }
    },
    [assets, projectId]
  );

  const handleCreateManualIterationTask = useCallback(
    async (input: {
      source_asset_id?: string;
      target_location: string;
      original_problem?: string;
      problem_source?: string;
      goal: string;
      preserved_values?: string[];
      constraints?: string[];
      rationale: string;
    }) => {
      const created = await saveIterationTask({
        project_id: projectId,
        source_target_id: `MANUAL-${Date.now()}`,
        source_asset_id: input.source_asset_id,
        target_location: input.target_location,
        original_problem: input.original_problem,
        problem_source: input.problem_source,
        goal: input.goal,
        preserved_values: input.preserved_values,
        constraints: input.constraints,
        rationale: input.rationale,
        status: 'todo',
      });
      setIterationTasks((prev) => [created, ...prev]);
      showToast('已创建新的迭代判断卡');
    },
    [projectId]
  );

  const handleSwitchPrimaryView = useCallback(
    (nextView: PrimaryWorkspaceView) => {
      setPrimaryView(nextView);
      if (nextView === 'canvas') {
        setCanvasViewMode('explore');
      } else if (nextView === 'review') {
        setCanvasViewMode(
          reviewSubTab === 'consolidated' && consolidatedIssues.length > 0
            ? 'consolidated'
            : 'role_group'
        );
      }
    },
    [reviewSubTab, consolidatedIssues.length]
  );

  const directionTags = useMemo(
    () =>
      Array.from(
        new Set(
          assets
            .map((a) => a.direction_tag?.trim())
            .filter((tag): tag is string => Boolean(tag))
        )
      ),
    [assets]
  );

  const visibleCanvasAssets = useMemo(() => {
    if (fileFilter === 'all') return assets;
    if (fileFilter === 'kept') return assets.filter((a) => a.screening_status === 'kept');
    if (fileFilter === 'revised') {
      return assets.filter((a) => a.design_version && a.design_version !== 'V1');
    }
    return assets.filter((a) => a.direction_tag === fileFilter);
  }, [assets, fileFilter]);

  const selectedCanvasAssets = useMemo(() => {
    if (selectedAssetIds.length === 0) return [];
    const idSet = new Set(selectedAssetIds);
    return assets.filter((a) => idSet.has(a.asset_id));
  }, [assets, selectedAssetIds]);

  const handleSaveInlineBrief = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      if (!project) return;
      setSavingBrief(true);
      try {
        const updated = await saveProject({
          ...project,
          brief: briefDraft.trim() || project.brief,
          design_goals: goalsDraft.trim(),
          material_notes: materialDraft.trim() || undefined,
          dimension_notes: dimensionDraft.trim() || undefined,
        });
        setProject(updated);
        showToast('项目 Brief 与材料/尺寸说明已保存至本地');
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : '保存 Brief 失败');
      } finally {
        setSavingBrief(false);
      }
    },
    [project, briefDraft, goalsDraft, materialDraft, dimensionDraft]
  );

  const isRound1Running = phase === 'round1_running';
  const round1Settled =
    Boolean(reviewId) &&
    !isRound1Running &&
    agents.every(
      (a) => a.status === 'completed' || a.status === 'failed' || a.status === 'timeout'
    );

  if (loading) {
    return (
      <main className="mx-auto max-w-6xl px-4 py-12 text-center text-sm text-slate-500">
        正在加载协同评审工作台...
      </main>
    );
  }

  if (!project) {
    return (
      <main className="mx-auto max-w-4xl px-4 py-12">
        <div className="rounded-xl border border-slate-200 bg-white p-8 text-center">
          <p className="text-base font-medium text-slate-800">未找到对应项目</p>
          <Link href="/" className="mt-4 inline-block rounded-lg bg-slate-900 px-4 py-2 text-sm text-white">
            返回项目列表
          </Link>
        </div>
      </main>
    );
  }

  return (
    <main className="mx-auto max-w-[1440px] px-4 py-3 sm:px-5">
      {/* Top Primary Product Header (Wireframe-Aligned: Brand + Project + 4 Primary Views + Report) */}
      <header className="mb-3 flex flex-col justify-between gap-2.5 rounded-xl border border-slate-200 bg-white px-4 py-2.5 shadow-xs lg:flex-row lg:items-center">
        <div className="flex min-w-0 items-center gap-3">
          <Link
            href="/"
            className="shrink-0 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-semibold text-emerald-800 hover:bg-slate-100"
          >
            ← AI Design Review
          </Link>
          <span className="hidden text-slate-300 sm:inline">|</span>
          <h1 className="truncate text-sm font-semibold text-slate-800">{project.name}</h1>
        </div>

        {/* 4 Primary Workspace Views */}
        <nav className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => handleSwitchPrimaryView('canvas')}
            className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition ${
              primaryView === 'canvas'
                ? 'bg-emerald-700 text-white shadow-xs'
                : 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
            }`}
          >
            设计画布
          </button>
          <button
            type="button"
            onClick={() => handleSwitchPrimaryView('criteria')}
            className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition ${
              primaryView === 'criteria'
                ? 'bg-emerald-700 text-white shadow-xs'
                : 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
            }`}
          >
            判断标准
            {criteria.length > 0 && (
              <span className="ml-1 opacity-80">
                ({criteria.filter((c) => c.confirmed).length}/{criteria.length})
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => handleSwitchPrimaryView('review')}
            className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition ${
              primaryView === 'review'
                ? 'bg-emerald-700 text-white shadow-xs'
                : 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
            }`}
          >
            协同评审
            {issues.length > 0 && (
              <span className="ml-1 opacity-80">
                ({hideInsufficientData ? issues.length - insufficientCount : issues.length})
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => handleSwitchPrimaryView('iterations')}
            className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition ${
              primaryView === 'iterations'
                ? 'bg-emerald-700 text-white shadow-xs'
                : 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
            }`}
          >
            迭代判断
            {iterationTasks.length > 0 && (
              <span className="ml-1 opacity-80">({iterationTasks.length})</span>
            )}
          </button>
        </nav>

        <div className="flex shrink-0 items-center gap-2">
          <Link
            href={`/projects/${project.project_id}/report`}
            className="rounded-lg border border-emerald-600 bg-emerald-50 px-3 py-1.5 text-xs font-medium text-emerald-800 hover:bg-emerald-100"
          >
            评审报告 →
          </Link>
        </div>
      </header>

      {/* Global Feedback Toasts & Agent Error Alerts */}
      {toastMsg && (
        <div className="mb-3 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs font-medium text-emerald-800">
          {toastMsg}
        </div>
      )}
      {errorMsg && (
        <div className="mb-3 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs text-rose-700">
          {errorMsg}
        </div>
      )}
      {summaryNotice && (
        <div
          role="alert"
          className="mb-3 rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2 text-xs text-amber-900"
        >
          <div className="font-semibold">{summaryNotice}</div>
          {agents
            .filter((a) => a.error?.message)
            .map((a) => (
              <div key={a.agentRole} className="mt-1 text-[11px] font-normal text-amber-800">
                {SPECIALIST_AGENTS[a.agentRole].name} 原因：{a.error?.message}
              </div>
            ))}
        </div>
      )}

      {/* ============================================================
          VIEW 01: 设计画布 (Default 3-Column Wireframe Layout)
          Left: 项目设计文件 | Center: 候选方案画布 | Right: AI 多专家分析
         ============================================================ */}
      {primaryView === 'canvas' && (
        <div className="flex flex-col gap-3 lg:flex-row lg:items-start">
          {/* Left Column: 项目设计文件 */}
          <aside className="w-full shrink-0 rounded-xl border border-slate-200 bg-white p-3.5 shadow-xs lg:w-52">
            <div className="mb-2.5 flex items-center justify-between">
              <h2 className="text-xs font-semibold text-slate-900">项目设计文件</h2>
              <span className="text-[11px] text-slate-400">{assets.length} 图</span>
            </div>

            <div className="space-y-1 text-xs">
              <button
                type="button"
                onClick={() => handleSwitchPrimaryView('criteria')}
                className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-slate-600 transition hover:bg-slate-100"
              >
                <span>参考资料 / Brief</span>
                <span className="text-[10px] text-slate-400">
                  {criteria.length > 0 ? `${criteria.length}条` : '去补充'}
                </span>
              </button>

              <div className="my-1.5 border-t border-slate-100" />

              <button
                type="button"
                onClick={() => setFileFilter('all')}
                className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left font-medium transition ${
                  fileFilter === 'all'
                    ? 'bg-emerald-50 text-emerald-900 ring-1 ring-emerald-200'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                <span>候选方案集合</span>
                <span className="text-[10px] opacity-75">{assets.length}</span>
              </button>

              {directionTags.map((tag) => {
                const count = assets.filter((a) => a.direction_tag === tag).length;
                return (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => setFileFilter(tag)}
                    className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left transition ${
                      fileFilter === tag
                        ? 'bg-emerald-50 font-medium text-emerald-900 ring-1 ring-emerald-200'
                        : 'text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    <span className="truncate">{tag}</span>
                    <span className="text-[10px] opacity-75">{count}</span>
                  </button>
                );
              })}

              <button
                type="button"
                onClick={() => setFileFilter('kept')}
                className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left transition ${
                  fileFilter === 'kept'
                    ? 'bg-emerald-50 font-medium text-emerald-900 ring-1 ring-emerald-200'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                <span>保留方案</span>
                <span className="text-[10px] opacity-75">
                  {assets.filter((a) => a.screening_status === 'kept').length}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setFileFilter('revised')}
                className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left transition ${
                  fileFilter === 'revised'
                    ? 'bg-emerald-50 font-medium text-emerald-900 ring-1 ring-emerald-200'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                <span>深化方案 (V2/V3)</span>
                <span className="text-[10px] opacity-75">
                  {assets.filter((a) => a.design_version && a.design_version !== 'V1').length}
                </span>
              </button>
            </div>

            <div className="mt-3 border-t border-slate-100 pt-3">
              <label className="flex w-full cursor-pointer items-center justify-center rounded-lg border border-dashed border-slate-300 bg-slate-50 px-2.5 py-2 text-xs font-medium text-slate-700 transition hover:border-emerald-400 hover:bg-emerald-50/40 hover:text-emerald-800">
                + 导入候选方案图
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  multiple
                  className="hidden"
                  onChange={(e) => {
                    const files = e.target.files ? Array.from(e.target.files) : [];
                    if (files.length > 0) {
                      void handleImportCanvasImages(files);
                    }
                    e.target.value = '';
                  }}
                />
              </label>
              <p className="mt-1.5 text-[10px] leading-relaxed text-slate-400">
                也可直接拖拽 PNG / JPG 图片到中间画布区域。
              </p>
            </div>
          </aside>

          {/* Center Column: 候选方案画布 */}
          <section ref={canvasSectionRef} className="min-w-0 flex-1">
            <DesignReviewCanvas
              projectId={project.project_id}
              assets={visibleCanvasAssets}
              issues={issues}
              consolidatedIssues={consolidatedIssues}
              comparisonAnchors={comparisonAnchors}
              decisionsMap={decisionsMap}
              viewMode={canvasViewMode}
              onViewModeChange={setCanvasViewMode}
              activeSpotlightIssue={activeSpotlightIssue}
              focusRequest={focusRequest}
              selectedAssetIds={selectedAssetIds}
              onSelectTarget={(target) => {
                setFocusRequest(null);
                setDrawerTarget(target);
              }}
              onSelectedAssetsChange={(sel) => {
                setSelectedImages(sel);
                if (sel.assetIds.length === 0) setOnlySelectedAssetIssues(false);
              }}
              onUnlocatedFocusAttempt={() =>
                showToast('该问题属于跨图全局建议，未归属到单张设计图')
              }
              onImportImageFiles={handleImportCanvasImages}
              explorationSuggestion={explorationSuggestion}
              checkingExploration={checkingExploration}
              autoArrangeNonce={autoArrangeNonce}
              onRunExplorationCheck={handleRunExplorationCheck}
              onUpdateAssetMeta={handleUpdateAssetMeta}
            />
          </section>

          {/* Right Column: Conversational AI Design Assistant */}
          <div className="w-full shrink-0 lg:w-80 xl:w-[350px]">
            <CanvasChatAssistant
              project={project}
              selectedAssets={selectedCanvasAssets}
              criteria={criteria}
              feedbacks={tierFeedbacks}
            />
          </div>
        </div>
      )}

      {/* ============================================================
          VIEW 02: 判断标准 (Standalone Structured Panel — NO Canvas)
          Project Brief & Materials + Criteria Table + Client/Team Feedbacks
         ============================================================ */}
      {primaryView === 'criteria' && (
        <div className="mx-auto max-w-5xl space-y-5">
          {/* Brief & Materials Card */}
          <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
            <form onSubmit={handleSaveInlineBrief} className="space-y-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">
                    02｜项目需求与基础资料（Brief）
                  </h2>
                  <p className="mt-0.5 text-[11px] text-slate-500">
                    记录项目需求、目标用户、材料工艺与尺寸约束；AI 将基于此处资料与真实评审反馈提炼评价维度。
                  </p>
                </div>
                <button
                  type="submit"
                  disabled={savingBrief}
                  className="rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50"
                >
                  {savingBrief ? '保存中...' : '保存项目资料'}
                </button>
              </div>

              <textarea
                rows={3}
                value={briefDraft}
                onChange={(e) => setBriefDraft(e.target.value)}
                placeholder="输入目标用户、产品定位、核心使用场景与设计要求..."
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs focus:border-slate-900 focus:outline-none"
              />

              <div className="grid gap-3 sm:grid-cols-3">
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-slate-600">
                    设计目标
                  </label>
                  <input
                    type="text"
                    value={goalsDraft}
                    onChange={(e) => setGoalsDraft(e.target.value)}
                    placeholder="如：轻量化、高识别度商务通勤"
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-slate-600">
                    材料工艺说明
                  </label>
                  <input
                    type="text"
                    value={materialDraft}
                    onChange={(e) => setMaterialDraft(e.target.value)}
                    placeholder="如：900D 尼龙 + 防水压胶拉链"
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-slate-600">
                    尺寸与容量约束
                  </label>
                  <input
                    type="text"
                    value={dimensionDraft}
                    onChange={(e) => setDimensionDraft(e.target.value)}
                    placeholder="如：42×29×14cm，适配16寸笔记本"
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                  />
                </div>
              </div>
            </form>
          </section>

          {/* Client & Team Requirements Update -> Promote to Criteria (Input Layer on Top) */}
          <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
            <div className="mb-3">
              <h3 className="text-sm font-semibold text-slate-900">
                客户与团队真实要求（可一键沉淀为评价标准）
              </h3>
              <p className="mt-0.5 text-[11px] text-slate-500">
                录入个人、小团队、客户或专业人员的最新要求，点击「沉淀为判断标准」即可纳入下方评价维度表。
              </p>
            </div>
            <TierFeedbackPanel
              assets={assets}
              feedbacks={tierFeedbacks}
              onAddFeedback={handleAddTierFeedback}
              onPromoteToCriterion={handlePromoteFeedbackToCriterion}
              onDeleteFeedback={handleDeleteTierFeedback}
            />
          </section>

          {/* Dynamic Criteria Table (All Consolidated Project Criteria at Bottom) */}
          <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
            <div className="mb-3">
              <h3 className="text-sm font-semibold text-slate-900">
                全部项目判断标准（动态评价维度表）
              </h3>
              <p className="mt-0.5 text-[11px] text-slate-500">
                汇总上方项目 Brief 与客户/团队真实要求提炼出的全部判断维度，支持直接点击编辑、调整优先级与勾选启用。
              </p>
            </div>
            <CriteriaPanel
              projectId={project.project_id}
              criteria={criteria}
              extracting={extractingCriteria}
              onExtractWithAI={handleExtractCriteriaWithAI}
              onAddCriterion={handleAddCriterion}
              onUpdateCriterion={handleUpdateCriterion}
              onDeleteCriterion={handleDeleteCriterion}
            />
          </section>
        </div>
      )}

      {/* ============================================================
          VIEW 03: 协同评审 (Canvas-Centric Multi-Expert + Cross-Tier Review)
          Workflow Action Bar + 4-Agent Status Strip + Annotated Canvas + 3 Sub-Tabs
         ============================================================ */}
      {primaryView === 'review' && (
        <div className="space-y-3">
          {/* Workflow Action Bar + 4-Agent Status Strip */}
          <section className="rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-xs">
            <div className="flex flex-col justify-between gap-2.5 lg:flex-row lg:items-center">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={starting || isRound1Running}
                  onClick={handleStartReview}
                  className="rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50"
                >
                  {starting
                    ? '准备图片中...'
                    : isRound1Running
                      ? '并行分析中...'
                      : selectedAssetIds.length > 0
                        ? `1. 评审选中图片 (${selectedAssetIds.length}张)`
                        : `1. 评审全部图片 (${assets.length}张)`}
                </button>

                {crossExamLocked ? (
                  <span className="rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs font-medium text-emerald-800">
                    ✓ Round 1 已锁定
                  </span>
                ) : (
                  <button
                    type="button"
                    disabled={!round1Settled || issues.length === 0 || runningCrossExam}
                    onClick={handleRunCrossExamination}
                    className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-700 disabled:opacity-40"
                  >
                    {runningCrossExam ? '交叉质疑中...' : '2. 一轮交叉质疑'}
                  </button>
                )}

                <button
                  type="button"
                  disabled={!round1Settled || issues.length === 0 || runningConsolidate}
                  onClick={handleRunConsolidation}
                  className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-40"
                >
                  {runningConsolidate ? '整合中...' : '3. 主协调整合'}
                </button>
              </div>

              <div className="text-[11px] text-slate-400">
                结构 <span className="font-mono text-slate-600">deepseek-flash</span> · 制造/市场{' '}
                <span className="font-mono text-slate-600">qwen3.8-max</span> · 体验{' '}
                <span className="font-mono text-slate-600">qwen4-max</span>
              </div>
            </div>

            {/* 4-Agent Status & Role Toggle Strip */}
            <div className="mt-2.5 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-2.5">
              <span className="text-[11px] font-semibold text-slate-400">四专业状态</span>
              {AGENT_ROLES.map((role) => {
                const meta = SPECIALIST_AGENTS[role];
                const record = agents.find((a) => a.agentRole === role) ?? {
                  agentRole: role,
                  status: 'queued' as const,
                  issues: [],
                };
                const dot = STATUS_DOT[record.status];
                const canRetry =
                  Boolean(reviewId) && (record.status === 'failed' || record.status === 'timeout');
                const isActiveFilter = roleFilter === role && reviewSubTab === 'issues';

                return (
                  <div
                    key={role}
                    className={`flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs transition ${
                      !enabledRoles[role]
                        ? 'border-dashed border-slate-200 bg-slate-50/50 text-slate-400 opacity-65'
                        : isActiveFilter
                          ? 'border-slate-900 bg-slate-900 text-white'
                          : 'border-slate-200 bg-slate-50 text-slate-700'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={enabledRoles[role]}
                      onChange={(e) =>
                        setEnabledRoles((prev) => ({ ...prev, [role]: e.target.checked }))
                      }
                      title={`勾选参与本次评审：${meta.name}`}
                      className="h-3 w-3 rounded accent-slate-900"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        setReviewSubTab('issues');
                        setRoleFilter((prev) => (prev === role ? 'all' : role));
                      }}
                      className="flex items-center gap-1.5"
                      title={
                        record.error?.message ||
                        record.analysisNote ||
                        `${meta.name} (${meta.modelId})`
                      }
                    >
                      <span
                        className="h-2 w-2 rounded-full"
                        style={{ backgroundColor: meta.badgeColor }}
                      />
                      <span className="font-medium">{meta.shortLabel}</span>
                      <span
                        className={`text-[11px] ${isActiveFilter ? 'text-slate-200' : dot.className}`}
                      >
                        {dot.text}
                      </span>
                      {record.issues.length > 0 && (
                        <span
                          className={`rounded-full px-1.5 text-[10px] font-semibold ${
                            isActiveFilter
                              ? 'bg-white/20 text-white'
                              : 'bg-slate-200/80 text-slate-700'
                          }`}
                        >
                          {record.issues.length}
                        </span>
                      )}
                    </button>
                    {canRetry && (
                      <button
                        type="button"
                        disabled={retryingRole === role}
                        onClick={() => handleRetrySingleAgent(role)}
                        className="ml-0.5 rounded bg-amber-600 px-1.5 py-0.5 text-[10px] font-medium text-white hover:bg-amber-700 disabled:opacity-50"
                      >
                        {retryingRole === role ? '…' : '重试'}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </section>

          {/* Annotated Collaborative Review Canvas */}
          <section ref={canvasSectionRef}>
            <DesignReviewCanvas
              projectId={project.project_id}
              assets={assets}
              issues={issues}
              consolidatedIssues={consolidatedIssues}
              comparisonAnchors={comparisonAnchors}
              decisionsMap={decisionsMap}
              viewMode={canvasViewMode}
              onViewModeChange={setCanvasViewMode}
              activeSpotlightIssue={activeSpotlightIssue}
              focusRequest={focusRequest}
              selectedAssetIds={selectedAssetIds}
              onSelectTarget={(target) => {
                setFocusRequest(null);
                setDrawerTarget(target);
              }}
              onSelectedAssetsChange={(sel) => {
                setSelectedImages(sel);
                if (sel.assetIds.length === 0) setOnlySelectedAssetIssues(false);
              }}
              onUnlocatedFocusAttempt={() =>
                showToast('该问题属于跨图全局建议，未归属到单张设计图')
              }
              onImportImageFiles={handleImportCanvasImages}
              explorationSuggestion={explorationSuggestion}
              checkingExploration={checkingExploration}
              autoArrangeNonce={autoArrangeNonce}
              onRunExplorationCheck={handleRunExplorationCheck}
              onUpdateAssetMeta={handleUpdateAssetMeta}
            />
          </section>

          {/* Collaborative Review Detail Panel with 3 Sub-Tabs */}
          <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
            <div className="flex flex-col justify-between gap-2.5 border-b border-slate-200 pb-3 sm:flex-row sm:items-center">
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setReviewSubTab('issues');
                    setCanvasViewMode('role_group');
                  }}
                  className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                    reviewSubTab === 'issues'
                      ? 'bg-slate-900 text-white'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  多专家意见 ({hideInsufficientData ? issues.length - insufficientCount : issues.length})
                </button>
                <button
                  type="button"
                  onClick={() => setReviewSubTab('cross_exam')}
                  className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                    reviewSubTab === 'cross_exam'
                      ? 'bg-indigo-600 text-white'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  交叉质疑 · R1 ({crossExaminations.length})
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setReviewSubTab('consolidated');
                    if (consolidatedIssues.length > 0) setCanvasViewMode('consolidated');
                  }}
                  className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                    reviewSubTab === 'consolidated'
                      ? 'bg-emerald-700 text-white'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  跨层级反馈 & 主协调整合 ({tierFeedbacks.length}反馈 · {consolidatedIssues.length}整合)
                </button>
              </div>

              {reviewSubTab === 'issues' && (
                <div className="flex flex-wrap items-center gap-1.5">
                  {insufficientCount > 0 && (
                    <button
                      type="button"
                      onClick={() => setHideInsufficientData((prev) => !prev)}
                      className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-[11px] text-slate-500 hover:bg-slate-100"
                    >
                      {hideInsufficientData
                        ? `已隐藏 ${insufficientCount} 条资料不足 · 点此查看`
                        : `隐藏资料不足 (${insufficientCount})`}
                    </button>
                  )}
                  {selectedAssetIds.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setOnlySelectedAssetIssues((prev) => !prev)}
                      className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                        onlySelectedAssetIssues
                          ? 'bg-blue-600 text-white'
                          : 'border border-blue-200 bg-blue-50 text-blue-700 hover:bg-blue-100'
                      }`}
                    >
                      {onlySelectedAssetIssues
                        ? `仅看选中图 (${selectedAssetIds.length})`
                        : `筛选选中图 (${selectedAssetIds.length})`}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setRoleFilter('all')}
                    className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                      roleFilter === 'all'
                        ? 'bg-slate-900 text-white'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                    }`}
                  >
                    全部
                  </button>
                  {AGENT_ROLES.map((role) => (
                    <button
                      key={role}
                      type="button"
                      onClick={() => setRoleFilter(role)}
                      className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                        roleFilter === role
                          ? 'bg-slate-900 text-white'
                          : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                      }`}
                    >
                      {SPECIALIST_AGENTS[role].shortLabel}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="mt-3">
              {reviewSubTab === 'issues' && (
                <>
                  {filteredIssues.length === 0 ? (
                    <div className="py-10 text-center text-xs text-slate-500">
                      {isRound1Running
                        ? '四专业 Agent 正在并行分析中，请稍候...'
                        : '暂无评审意见。请点击上方「1. 评审图片」启动多专家分析。'}
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {filteredIssues.map((issue) => {
                        const meta = SPECIALIST_AGENTS[issue.agent_role];
                        const certainty = getCertaintyBadge(issue.certainty_label);
                        const isWholeBag = !isValidNormalizedBBox(issue.location);
                        const effectiveAssetId = issue.asset_id || singleAssetFallbackId;
                        const canFocusOnCanvas = Boolean(effectiveAssetId);
                        const expanded = Boolean(expandedIssueIds[issue.issue_id]);
                        const isHighlighted =
                          drawerTarget?.kind === 'single' &&
                          drawerTarget.issueId === issue.issue_id;

                        return (
                          <article
                            key={issue.issue_id}
                            className={`rounded-lg border px-3.5 py-2.5 transition ${
                              isHighlighted
                                ? 'border-blue-400 bg-blue-50/30'
                                : 'border-slate-200 bg-slate-50/40 hover:border-slate-300'
                            }`}
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                                <span
                                  className="shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold text-white"
                                  style={{ backgroundColor: meta.badgeColor }}
                                >
                                  {meta.shortLabel}
                                </span>
                                {issue.finding_kind === 'value' && (
                                  <span className="shrink-0 rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800">
                                    ✨ 价值
                                  </span>
                                )}
                                <span className="shrink-0 text-xs font-semibold text-slate-900">
                                  {issue.design_object}
                                </span>
                                <span className="truncate text-xs text-slate-600">
                                  — {summarizeOneLine(issue.description, 52)}
                                </span>
                              </div>

                              <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                                {issue.is_mock && (
                                  <span className="rounded bg-purple-100 px-1.5 py-0.5 text-[10px] font-medium text-purple-800">
                                    演示数据
                                  </span>
                                )}
                                <span
                                  className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${certainty.className}`}
                                >
                                  {certainty.text}
                                </span>
                                <span className="rounded bg-white px-1.5 py-0.5 text-[10px] font-medium text-slate-600 ring-1 ring-slate-200">
                                  {
                                    DECISION_STATUS_LABELS[
                                      decisionsMap[issue.issue_id]?.decision_status ?? 'pending'
                                    ]
                                  }
                                </span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setExpandedIssueIds((prev) => ({
                                      ...prev,
                                      [issue.issue_id]: !prev[issue.issue_id],
                                    }))
                                  }
                                  className="rounded border border-slate-200 bg-white px-2 py-0.5 text-[11px] text-slate-600 hover:bg-slate-100"
                                >
                                  {expanded ? '收起' : '展开详解'}
                                </button>
                                {isWholeBag && (
                                  <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-800">
                                    整图/缺口
                                  </span>
                                )}
                                {canFocusOnCanvas ? (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const nextTarget: CanvasDrawerTarget = effectiveAssetId
                                        ? {
                                            kind: 'role_group',
                                            assetId: effectiveAssetId,
                                            role: issue.agent_role,
                                            activeIssueId: issue.issue_id,
                                          }
                                        : { kind: 'single', issueId: issue.issue_id };
                                      setDrawerTarget(nextTarget);
                                      handleLocateTargetOnCanvas(nextTarget);
                                    }}
                                    className="rounded bg-blue-50 px-2 py-0.5 text-[11px] font-medium text-blue-700 ring-1 ring-blue-200 hover:bg-blue-100"
                                  >
                                    定位卡片
                                  </button>
                                ) : (
                                  <span className="rounded bg-slate-200/70 px-1.5 py-0.5 text-[10px] text-slate-500">
                                    跨图全局
                                  </span>
                                )}
                                <button
                                  type="button"
                                  onClick={() =>
                                    setDrawerTarget({ kind: 'single', issueId: issue.issue_id })
                                  }
                                  className="rounded bg-slate-900 px-2 py-0.5 text-[11px] font-medium text-white hover:bg-slate-800"
                                >
                                  详情/确认
                                </button>
                              </div>
                            </div>

                            {expanded && (
                              <div className="mt-2.5 space-y-2 border-t border-slate-200/70 pt-2.5 text-xs text-slate-700">
                                <p className="leading-relaxed">{issue.description}</p>
                                <div className="grid gap-2 sm:grid-cols-2">
                                  {issue.potential_impact && (
                                    <div className="rounded bg-white p-2 ring-1 ring-slate-200/70">
                                      <span className="font-semibold text-slate-800">潜在影响：</span>
                                      {issue.potential_impact}
                                    </div>
                                  )}
                                  {issue.suggestion && (
                                    <div className="rounded bg-white p-2 ring-1 ring-slate-200/70">
                                      <span className="font-semibold text-slate-800">建议方案：</span>
                                      {issue.suggestion}
                                    </div>
                                  )}
                                </div>
                                {(issue.evidence.length > 0 || issue.required_validation.length > 0) && (
                                  <div className="flex flex-wrap gap-4 text-[11px] text-slate-500">
                                    {issue.evidence.length > 0 && (
                                      <div>依据：{issue.evidence.join('；')}</div>
                                    )}
                                    {issue.required_validation.length > 0 && (
                                      <div className="text-amber-800">
                                        需补充验证：{issue.required_validation.join('；')}
                                      </div>
                                    )}
                                  </div>
                                )}
                              </div>
                            )}
                          </article>
                        );
                      })}
                    </div>
                  )}
                </>
              )}

              {reviewSubTab === 'cross_exam' && (
                <CrossExamPanel
                  items={crossExaminations}
                  crossExamLocked={crossExamLocked}
                  running={runningCrossExam}
                />
              )}

              {reviewSubTab === 'consolidated' && (
                <div className="space-y-6">
                  <div>
                    <h3 className="mb-2 text-xs font-semibold text-slate-700">
                      跨层级真实评审反馈（个人 / 团队 / 客户 / 专业人员）
                    </h3>
                    <TierFeedbackPanel
                      assets={assets}
                      feedbacks={tierFeedbacks}
                      onAddFeedback={handleAddTierFeedback}
                      onPromoteToCriterion={handlePromoteFeedbackToCriterion}
                      onDeleteFeedback={handleDeleteTierFeedback}
                    />
                  </div>
                  <div className="border-t border-slate-200 pt-4">
                    <h3 className="mb-2 text-xs font-semibold text-slate-700">
                      主协调 Agent 整合（综合 AI 专家意见与真实层级反馈的共识与分歧）
                    </h3>
                    <ConsolidationPanel
                      projectId={project.project_id}
                      items={consolidatedIssues}
                      decisionsMap={decisionsMap}
                      running={runningConsolidate}
                      onSaveDecision={handleSaveDecision}
                    />
                  </div>
                </div>
              )}
            </div>
          </section>
        </div>
      )}

      {/* ============================================================
          VIEW 04: 迭代记录 (Standalone Timeline + Compare + Task Panel — NO Canvas)
         ============================================================ */}
      {primaryView === 'iterations' && (
        <div className="mx-auto max-w-6xl space-y-5">
          <VersionCompareTimeline
            assets={assets}
            tasks={iterationTasks}
            selectedBaseAssetId={selectedIterationBaseId}
            onSelectBaseAsset={setSelectedIterationBaseId}
            onUploadRevisedVersion={(parentId, file, opts) =>
              handleUploadRevisedVersion(parentId, file, opts)
            }
          />

          <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
            <IterationTrackerPanel
              assets={assets}
              tasks={iterationTasks}
              selectedBaseAssetId={selectedIterationBaseId}
              verifyingTaskId={verifyingTaskId}
              onCreateTask={handleCreateManualIterationTask}
              onUploadRevisedForTask={(task, file) =>
                handleUploadRevisedVersion(
                  task.source_asset_id || selectedIterationBaseId || assets[0]?.asset_id || '',
                  file,
                  { linkTask: task }
                )
              }
              onUpdateTask={handleUpdateIterationTask}
              onDeleteTask={handleDeleteIterationTask}
              onVerifyWithAI={handleVerifyTaskWithAI}
              onPromoteExperience={handlePromoteTaskExperience}
            />
          </section>
        </div>
      )}

      {/* Right-Side Issue Detail Drawer (Works across Canvas & Review views) */}
      <IssueDetailDrawer
        target={drawerTarget}
        projectId={project.project_id}
        allIssues={issues}
        consolidatedIssues={consolidatedIssues}
        crossExaminations={crossExaminations}
        decisionsMap={decisionsMap}
        singleAssetFallbackId={singleAssetFallbackId}
        onClose={() => {
          setDrawerTarget(null);
          setActiveSpotlightIssue(null);
        }}
        onLocateTarget={handleLocateTargetOnCanvas}
        onSaveDecision={handleSaveDecision}
        onActiveIssueChange={setActiveSpotlightIssue}
      />
    </main>
  );
}
