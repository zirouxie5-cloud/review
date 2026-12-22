'use client';

import {
  getAllByIndex,
  getAllFromStore,
  getByKey,
  runWriteTx,
  STORE_NAMES,
  type StoreName,
} from '@/lib/storage/db';
import { SAMPLE_PROJECT_TEMPLATE } from '@/lib/ai/agent-configs';
import type {
  AgentIssue,
  AssetViewType,
  CanvasSnapshotRecord,
  ConsolidatedIssue,
  CrossExamination,
  HumanDecision,
  IterationTask,
  Project,
  ProjectAsset,
  ProjectCriterion,
  ReviewRecord,
  TierFeedback,
} from '@/lib/types/review';

function generateId(prefix: string): string {
  const random = Math.random().toString(36).slice(2, 8).toUpperCase();
  const ts = Date.now().toString(36).toUpperCase().slice(-4);
  return `${prefix}-${ts}${random}`;
}

// ============================================================
// Projects
// ============================================================

export async function listProjects(): Promise<Project[]> {
  const items = await getAllFromStore<Project>(STORE_NAMES.projects);
  return items.sort((a, b) => b.updated_at.localeCompare(a.updated_at));
}

export async function getProject(projectId: string): Promise<Project | undefined> {
  return getByKey<Project>(STORE_NAMES.projects, projectId);
}

export async function saveProject(project: Project): Promise<Project> {
  const updated: Project = {
    ...project,
    updated_at: new Date().toISOString(),
  };
  await runWriteTx(STORE_NAMES.projects, (tx) => {
    tx.objectStore(STORE_NAMES.projects).put(updated);
  });
  return updated;
}

export async function createProject(input: {
  name: string;
  brief: string;
  design_goals?: string;
  review_focus?: string[];
  material_notes?: string;
  dimension_notes?: string;
  is_sample_case?: boolean;
}): Promise<Project> {
  const now = new Date().toISOString();
  const project: Project = {
    project_id: generateId('PROJECT'),
    name: input.name.trim(),
    brief: input.brief.trim(),
    design_goals: (input.design_goals ?? '').trim(),
    review_focus:
      input.review_focus && input.review_focus.length > 0
        ? input.review_focus
        : ['结构', '制造', '市场', '体验'],
    material_notes: input.material_notes?.trim() || undefined,
    dimension_notes: input.dimension_notes?.trim() || undefined,
    is_sample_case: input.is_sample_case,
    created_at: now,
    updated_at: now,
  };
  await runWriteTx(STORE_NAMES.projects, (tx) => {
    tx.objectStore(STORE_NAMES.projects).put(project);
  });
  return project;
}

export async function createSampleProject(): Promise<Project> {
  return createProject({
    ...SAMPLE_PROJECT_TEMPLATE,
    is_sample_case: true,
  });
}

export async function deleteProjectCascade(projectId: string): Promise<void> {
  const [assets, reviews, issues, crossExams, consolidated, decisions, criteria, feedbacks, tasks] =
    await Promise.all([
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

  const allStores: StoreName[] = [
    STORE_NAMES.projects,
    STORE_NAMES.assets,
    STORE_NAMES.reviews,
    STORE_NAMES.agentIssues,
    STORE_NAMES.crossExaminations,
    STORE_NAMES.consolidatedIssues,
    STORE_NAMES.humanDecisions,
    STORE_NAMES.canvasSnapshots,
    STORE_NAMES.criteria,
    STORE_NAMES.tierFeedbacks,
    STORE_NAMES.iterationTasks,
  ];

  await runWriteTx(allStores, (tx) => {
    tx.objectStore(STORE_NAMES.projects).delete(projectId);
    tx.objectStore(STORE_NAMES.canvasSnapshots).delete(projectId);
    for (const item of assets) tx.objectStore(STORE_NAMES.assets).delete(item.asset_id);
    for (const item of reviews) tx.objectStore(STORE_NAMES.reviews).delete(item.review_id);
    for (const item of issues) tx.objectStore(STORE_NAMES.agentIssues).delete(item.issue_id);
    for (const item of crossExams) {
      tx.objectStore(STORE_NAMES.crossExaminations).delete(item.cross_id);
    }
    for (const item of consolidated) {
      tx.objectStore(STORE_NAMES.consolidatedIssues).delete(item.consolidated_id);
    }
    for (const item of decisions) {
      tx.objectStore(STORE_NAMES.humanDecisions).delete(item.target_id);
    }
    for (const item of criteria) {
      tx.objectStore(STORE_NAMES.criteria).delete(item.criterion_id);
    }
    for (const item of feedbacks) {
      tx.objectStore(STORE_NAMES.tierFeedbacks).delete(item.feedback_id);
    }
    for (const item of tasks) {
      tx.objectStore(STORE_NAMES.iterationTasks).delete(item.task_id);
    }
  });
}

// ============================================================
// Assets (Images & Detail Crops stored in IndexedDB)
// ============================================================

export async function listProjectAssets(projectId: string): Promise<ProjectAsset[]> {
  const assets = await getAllByIndex<ProjectAsset>(
    STORE_NAMES.assets,
    'by_project_id',
    projectId
  );
  return assets.sort((a, b) => a.uploaded_at.localeCompare(b.uploaded_at));
}

export async function addProjectAsset(
  input: Omit<ProjectAsset, 'asset_id' | 'version' | 'uploaded_at'>
): Promise<ProjectAsset> {
  const existing = await listProjectAssets(input.project_id);
  const sameViewCount = existing.filter((a) => a.view_type === input.view_type).length;
  const viewTag = input.view_type.toUpperCase();

  const asset: ProjectAsset = {
    ...input,
    asset_id: generateId(`ASSET-${viewTag}`),
    version: sameViewCount + 1,
    uploaded_at: new Date().toISOString(),
  };

  await runWriteTx(STORE_NAMES.assets, (tx) => {
    tx.objectStore(STORE_NAMES.assets).put(asset);
  });

  return asset;
}

export async function updateAssetViewType(
  assetId: string,
  viewType: AssetViewType
): Promise<ProjectAsset | undefined> {
  return updateAssetMetadata(assetId, { view_type: viewType });
}

export async function updateAssetMetadata(
  assetId: string,
  patch: Partial<
    Pick<
      ProjectAsset,
      | 'view_type'
      | 'direction_tag'
      | 'multi_tags'
      | 'direction_reason'
      | 'screening_status'
      | 'screening_reason'
      | 'design_version'
      | 'parent_asset_id'
    >
  >
): Promise<ProjectAsset | undefined> {
  const asset = await getByKey<ProjectAsset>(STORE_NAMES.assets, assetId);
  if (!asset) return undefined;
  const updated: ProjectAsset = { ...asset, ...patch };
  await runWriteTx(STORE_NAMES.assets, (tx) => {
    tx.objectStore(STORE_NAMES.assets).put(updated);
  });
  return updated;
}

export async function deleteProjectAsset(assetId: string): Promise<void> {
  await runWriteTx(STORE_NAMES.assets, (tx) => {
    tx.objectStore(STORE_NAMES.assets).delete(assetId);
  });
}

// ============================================================
// Reviews, Issues, Cross-Examinations, Consolidation & Decisions
// ============================================================

export async function listProjectReviews(projectId: string): Promise<ReviewRecord[]> {
  const rows = await getAllByIndex<ReviewRecord>(
    STORE_NAMES.reviews,
    'by_project_id',
    projectId
  );
  return rows.sort((a, b) => b.created_at.localeCompare(a.created_at));
}

export async function saveReviewRecord(record: ReviewRecord): Promise<void> {
  await runWriteTx(STORE_NAMES.reviews, (tx) => {
    tx.objectStore(STORE_NAMES.reviews).put({
      ...record,
      updated_at: new Date().toISOString(),
    });
  });
}

export async function listProjectAgentIssues(projectId: string): Promise<AgentIssue[]> {
  return getAllByIndex<AgentIssue>(STORE_NAMES.agentIssues, 'by_project_id', projectId);
}

export async function saveAgentIssues(issues: AgentIssue[]): Promise<void> {
  if (issues.length === 0) return;
  await runWriteTx(STORE_NAMES.agentIssues, (tx) => {
    const store = tx.objectStore(STORE_NAMES.agentIssues);
    for (const issue of issues) {
      store.put(issue);
    }
  });
}

export async function listProjectCrossExaminations(
  projectId: string
): Promise<CrossExamination[]> {
  return getAllByIndex<CrossExamination>(
    STORE_NAMES.crossExaminations,
    'by_project_id',
    projectId
  );
}

export async function saveCrossExaminations(items: CrossExamination[]): Promise<void> {
  if (items.length === 0) return;
  await runWriteTx(STORE_NAMES.crossExaminations, (tx) => {
    const store = tx.objectStore(STORE_NAMES.crossExaminations);
    for (const item of items) {
      store.put(item);
    }
  });
}

export async function listProjectConsolidatedIssues(
  projectId: string
): Promise<ConsolidatedIssue[]> {
  return getAllByIndex<ConsolidatedIssue>(
    STORE_NAMES.consolidatedIssues,
    'by_project_id',
    projectId
  );
}

export async function saveConsolidatedIssues(items: ConsolidatedIssue[]): Promise<void> {
  if (items.length === 0) return;
  await runWriteTx(STORE_NAMES.consolidatedIssues, (tx) => {
    const store = tx.objectStore(STORE_NAMES.consolidatedIssues);
    for (const item of items) {
      store.put(item);
    }
  });
}

export async function listProjectHumanDecisions(projectId: string): Promise<HumanDecision[]> {
  return getAllByIndex<HumanDecision>(
    STORE_NAMES.humanDecisions,
    'by_project_id',
    projectId
  );
}

export async function saveHumanDecision(decision: HumanDecision): Promise<void> {
  await runWriteTx(STORE_NAMES.humanDecisions, (tx) => {
    tx.objectStore(STORE_NAMES.humanDecisions).put(decision);
  });
}

export async function getCanvasSnapshot(
  projectId: string
): Promise<CanvasSnapshotRecord | undefined> {
  return getByKey<CanvasSnapshotRecord>(STORE_NAMES.canvasSnapshots, projectId);
}

export async function saveCanvasSnapshot(projectId: string, snapshot: unknown): Promise<void> {
  const record: CanvasSnapshotRecord = {
    project_id: projectId,
    snapshot,
    updated_at: new Date().toISOString(),
  };
  await runWriteTx(STORE_NAMES.canvasSnapshots, (tx) => {
    tx.objectStore(STORE_NAMES.canvasSnapshots).put(record);
  });
}

// ============================================================
// 02 Dynamic Project Criteria
// ============================================================

export async function listProjectCriteria(projectId: string): Promise<ProjectCriterion[]> {
  const rows = await getAllByIndex<ProjectCriterion>(
    STORE_NAMES.criteria,
    'by_project_id',
    projectId
  );
  return rows.sort((a, b) => a.created_at.localeCompare(b.created_at));
}

export async function saveCriterion(
  input: Omit<ProjectCriterion, 'criterion_id' | 'created_at' | 'updated_at'> & {
    criterion_id?: string;
    created_at?: string;
  }
): Promise<ProjectCriterion> {
  const now = new Date().toISOString();
  const record: ProjectCriterion = {
    ...input,
    criterion_id: input.criterion_id || generateId('CRIT'),
    created_at: input.created_at || now,
    updated_at: now,
  };
  await runWriteTx(STORE_NAMES.criteria, (tx) => {
    tx.objectStore(STORE_NAMES.criteria).put(record);
  });
  return record;
}

export async function saveCriteriaBatch(items: ProjectCriterion[]): Promise<void> {
  if (items.length === 0) return;
  await runWriteTx(STORE_NAMES.criteria, (tx) => {
    const store = tx.objectStore(STORE_NAMES.criteria);
    for (const item of items) store.put(item);
  });
}

export async function deleteCriterion(criterionId: string): Promise<void> {
  await runWriteTx(STORE_NAMES.criteria, (tx) => {
    tx.objectStore(STORE_NAMES.criteria).delete(criterionId);
  });
}

// ============================================================
// 04 Cross-Tier Collaborative Feedback
// ============================================================

export async function listProjectTierFeedbacks(projectId: string): Promise<TierFeedback[]> {
  const rows = await getAllByIndex<TierFeedback>(
    STORE_NAMES.tierFeedbacks,
    'by_project_id',
    projectId
  );
  return rows.sort((a, b) => b.created_at.localeCompare(a.created_at));
}

export async function saveTierFeedback(
  input: Omit<TierFeedback, 'feedback_id' | 'created_at'> & {
    feedback_id?: string;
    created_at?: string;
  }
): Promise<TierFeedback> {
  const record: TierFeedback = {
    ...input,
    feedback_id: input.feedback_id || generateId('FB'),
    created_at: input.created_at || new Date().toISOString(),
  };
  await runWriteTx(STORE_NAMES.tierFeedbacks, (tx) => {
    tx.objectStore(STORE_NAMES.tierFeedbacks).put(record);
  });
  return record;
}

export async function deleteTierFeedback(feedbackId: string): Promise<void> {
  await runWriteTx(STORE_NAMES.tierFeedbacks, (tx) => {
    tx.objectStore(STORE_NAMES.tierFeedbacks).delete(feedbackId);
  });
}

// ============================================================
// 05 Continuous Judgment & Iteration Tracking Tasks
// ============================================================

export async function listProjectIterationTasks(projectId: string): Promise<IterationTask[]> {
  const rows = await getAllByIndex<IterationTask>(
    STORE_NAMES.iterationTasks,
    'by_project_id',
    projectId
  );
  return rows.sort((a, b) => b.updated_at.localeCompare(a.updated_at));
}

export async function saveIterationTask(
  input: Omit<IterationTask, 'task_id' | 'created_at' | 'updated_at'> & {
    task_id?: string;
    created_at?: string;
  }
): Promise<IterationTask> {
  const now = new Date().toISOString();
  const record: IterationTask = {
    ...input,
    task_id: input.task_id || generateId('TASK'),
    created_at: input.created_at || now,
    updated_at: now,
  };
  await runWriteTx(STORE_NAMES.iterationTasks, (tx) => {
    tx.objectStore(STORE_NAMES.iterationTasks).put(record);
  });
  return record;
}

export async function deleteIterationTask(taskId: string): Promise<void> {
  await runWriteTx(STORE_NAMES.iterationTasks, (tx) => {
    tx.objectStore(STORE_NAMES.iterationTasks).delete(taskId);
  });
}

// ============================================================
// Reset All Demo Data (PRD §10)
// ============================================================

export async function clearAllDemoData(): Promise<void> {
  const allStores = Object.values(STORE_NAMES);
  await runWriteTx(allStores, (tx) => {
    for (const name of allStores) {
      tx.objectStore(name).clear();
    }
  });
}

// ============================================================
// Data Completeness Check (PRD §4, A-04)
// ============================================================

export interface CompletenessCheckItem {
  key: string;
  label: string;
  requirement: 'required' | 'recommended' | 'optional';
  present: boolean;
  hint: string;
}

export interface DataCompletenessReport {
  items: CompletenessCheckItem[];
  missingRequired: CompletenessCheckItem[];
  missingRecommended: CompletenessCheckItem[];
  canStartReview: boolean;
  limitationSummary: string;
}

export function evaluateDataCompleteness(
  project: Project,
  assets: ProjectAsset[]
): DataCompletenessReport {
  const hasView = (view: AssetViewType) => assets.some((a) => a.view_type === view);

  const items: CompletenessCheckItem[] = [
    {
      key: 'brief',
      label: '项目 Brief',
      requirement: 'required',
      present: project.brief.trim().length >= 10,
      hint: '用户群体、产品定位与核心设计目标（至少 10 字）',
    },
    {
      key: 'front',
      label: '正面图',
      requirement: 'recommended',
      present: hasView('front'),
      hint: '用于整体外观、正面口袋与比例识别',
    },
    {
      key: 'side',
      label: '侧面图',
      requirement: 'recommended',
      present: hasView('side'),
      hint: '用于厚度、侧袋与空间布局分析',
    },
    {
      key: 'back',
      label: '背面图',
      requirement: 'recommended',
      present: hasView('back'),
      hint: '用于肩带连接与背负系统分析',
    },
    {
      key: 'detail',
      label: '局部细节图',
      requirement: 'recommended',
      present: hasView('detail'),
      hint: '拉链、缝线、连接处等高清晰局部图（支持在线裁剪生成）',
    },
    {
      key: 'material_notes',
      label: '材料说明',
      requirement: 'optional',
      present: Boolean(project.material_notes && project.material_notes.trim().length > 0),
      hint: '支持制造 Agent 评估裁剪、缝制与辅料工艺',
    },
    {
      key: 'dimension_notes',
      label: '尺寸资料',
      requirement: 'optional',
      present: Boolean(project.dimension_notes && project.dimension_notes.trim().length > 0),
      hint: '支持结构与体验 Agent 评估收纳与背负比例',
    },
  ];

  const missingRequired = items.filter((i) => i.requirement === 'required' && !i.present);
  const missingRecommended = items.filter((i) => i.requirement === 'recommended' && !i.present);
  const missingOptional = items.filter((i) => i.requirement === 'optional' && !i.present);

  const missingNames = [...missingRecommended, ...missingOptional].map((i) => i.label);

  let limitationSummary = '资料完整，可执行多视角协同设计评审。';
  if (missingRequired.length > 0) {
    limitationSummary = `缺少必需项：${missingRequired.map((i) => i.label).join('、')}，请先补充后再启动评审。`;
  } else if (missingNames.length > 0) {
    limitationSummary = `当前缺少 ${missingNames.join('、')}。系统允许继续分析，但 AI 不会补写缺失事实，并将相关不可见区域标记为「资料不足/待验证」。`;
  }

  return {
    items,
    missingRequired,
    missingRecommended,
    canStartReview: missingRequired.length === 0,
    limitationSummary,
  };
}

// ============================================================
// Built-in Sample Case Export (Dev) & Auto-Seed (All Visitors)
// ============================================================

async function blobToRawBase64(blob: Blob): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      if (typeof reader.result === 'string') {
        const idx = reader.result.indexOf(',');
        resolve(idx >= 0 ? reader.result.slice(idx + 1) : reader.result);
      } else {
        reject(new Error('无法读取图片 Base64'));
      }
    };
    reader.onerror = () => reject(new Error('读取图片 Base64 失败'));
    reader.readAsDataURL(blob);
  });
}

/**
 * Exports a complete project (images + reviews + criteria + feedbacks + tasks + canvas layout)
 * so the dev-only API can freeze it into `public/sample-crazy-horse/`.
 */
export async function exportProjectBundle(projectId: string) {
  const project = await getProject(projectId);
  if (!project) throw new Error('未找到该项目');

  const [assets, reviews, issues, crossExaminations, consolidatedIssues, decisions, criteria, tierFeedbacks, iterationTasks] =
    await Promise.all([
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

  const serializedAssets = [];
  for (const a of assets) {
    const { blob, ...meta } = a;
    const base64 = await blobToRawBase64(blob);
    serializedAssets.push({ ...meta, base64 });
  }

  let canvasLayout: Record<string, unknown> = {};
  if (typeof window !== 'undefined') {
    try {
      const raw = window.localStorage.getItem(`design-canvas-layout:${projectId}`);
      if (raw) canvasLayout = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      // ignore
    }
  }

  return {
    project,
    assets: serializedAssets,
    reviews,
    issues,
    crossExaminations,
    consolidatedIssues,
    decisions,
    criteria,
    tierFeedbacks,
    iterationTasks,
    canvasLayout,
  };
}

/**
 * Loads the static built-in Crazy Horse backpack sample from `/sample-crazy-horse/seed.json`
 * and seeds it into the visitor's IndexedDB (including all images and canvas layout).
 * Returns the seeded Project if `/sample-crazy-horse/seed.json` exists, or null otherwise.
 */
export async function seedBuiltinSampleIfAvailable(): Promise<Project | null> {
  if (typeof window === 'undefined') return null;

  try {
    const res = await fetch('/sample-crazy-horse/seed.json', { cache: 'no-store' });
    if (!res.ok) return null;
    const seed = (await res.json()) as {
      project: Project;
      assets: Array<Omit<ProjectAsset, 'blob'> & { public_url: string }>;
      reviews: ReviewRecord[];
      issues: AgentIssue[];
      crossExaminations: CrossExamination[];
      consolidatedIssues: ConsolidatedIssue[];
      decisions: HumanDecision[];
      criteria: ProjectCriterion[];
      tierFeedbacks: TierFeedback[];
      iterationTasks: IterationTask[];
      canvasLayout?: Record<string, unknown>;
    };

    if (!seed?.project?.project_id) return null;

    // If this exact built-in sample already exists in IndexedDB, return it directly
    const existing = await getProject(seed.project.project_id);
    if (existing) return existing;

    // Fetch all bundled bag images as Blobs
    const hydratedAssets: ProjectAsset[] = [];
    for (const item of seed.assets ?? []) {
      const { public_url, ...meta } = item;
      const imgRes = await fetch(public_url);
      if (!imgRes.ok) continue;
      const blob = await imgRes.blob();
      hydratedAssets.push({ ...meta, blob });
    }

    const allStores: StoreName[] = [
      STORE_NAMES.projects,
      STORE_NAMES.assets,
      STORE_NAMES.reviews,
      STORE_NAMES.agentIssues,
      STORE_NAMES.crossExaminations,
      STORE_NAMES.consolidatedIssues,
      STORE_NAMES.humanDecisions,
      STORE_NAMES.criteria,
      STORE_NAMES.tierFeedbacks,
      STORE_NAMES.iterationTasks,
    ];

    await runWriteTx(allStores, (tx) => {
      tx.objectStore(STORE_NAMES.projects).put({
        ...seed.project,
        is_sample_case: true,
      });
      for (const a of hydratedAssets) tx.objectStore(STORE_NAMES.assets).put(a);
      for (const r of seed.reviews ?? []) tx.objectStore(STORE_NAMES.reviews).put(r);
      for (const i of seed.issues ?? []) tx.objectStore(STORE_NAMES.agentIssues).put(i);
      for (const c of seed.crossExaminations ?? []) {
        tx.objectStore(STORE_NAMES.crossExaminations).put(c);
      }
      for (const ci of seed.consolidatedIssues ?? []) {
        tx.objectStore(STORE_NAMES.consolidatedIssues).put(ci);
      }
      for (const d of seed.decisions ?? []) tx.objectStore(STORE_NAMES.humanDecisions).put(d);
      for (const cr of seed.criteria ?? []) tx.objectStore(STORE_NAMES.criteria).put(cr);
      for (const fb of seed.tierFeedbacks ?? []) tx.objectStore(STORE_NAMES.tierFeedbacks).put(fb);
      for (const t of seed.iterationTasks ?? []) tx.objectStore(STORE_NAMES.iterationTasks).put(t);
    });

    if (seed.canvasLayout && Object.keys(seed.canvasLayout).length > 0) {
      try {
        window.localStorage.setItem(
          `design-canvas-layout:${seed.project.project_id}`,
          JSON.stringify(seed.canvasLayout)
        );
      } catch {
        // ignore
      }
    }

    return seed.project;
  } catch {
    return null;
  }
}
