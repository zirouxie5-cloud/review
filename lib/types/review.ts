import { z } from 'zod';

// ============================================================
// Core Enums & Literal Types
// ============================================================

export const AGENT_ROLES = [
  'structure',
  'manufacturing',
  'market',
  'experience',
] as const;

export type AgentRole = (typeof AGENT_ROLES)[number];

export const AgentRoleSchema = z.enum(AGENT_ROLES);

export const AGENT_STATUSES = [
  'queued',
  'running',
  'completed',
  'failed',
  'timeout',
] as const;

export type AgentStatus = (typeof AGENT_STATUSES)[number];

export const ASSET_VIEW_TYPES = [
  'front',
  'side',
  'back',
  'detail',
  'other',
] as const;

export type AssetViewType = (typeof ASSET_VIEW_TYPES)[number];

export const ASSET_VIEW_LABELS: Record<AssetViewType, string> = {
  front: '正面图',
  side: '侧面图',
  back: '背面图',
  detail: '局部细节图',
  other: '其他资料',
};

export const CERTAINTY_LABELS = [
  'confirmed_visible',
  'needs_verification',
  'insufficient_data',
] as const;

export type CertaintyLabel = (typeof CERTAINTY_LABELS)[number];

export const CROSS_EXAM_STANCES = [
  'agree',
  'partially_agree',
  'disagree',
  'insufficient_data',
] as const;

export type CrossExamStance = (typeof CROSS_EXAM_STANCES)[number];

export const DECISION_STATUSES = [
  'pending',
  'accepted',
  'modified',
  'rejected',
  'deferred',
] as const;

export type DecisionStatus = (typeof DECISION_STATUSES)[number];

export const DECISION_STATUS_LABELS: Record<DecisionStatus, string> = {
  pending: '待确认',
  accepted: '已采纳',
  modified: '修改后采纳',
  rejected: '已驳回',
  deferred: '暂缓',
};

// ============================================================
// Project & Asset Models (PRD §4, §6.1)
// ============================================================

export interface CropRegion {
  /** Normalized 0~1 coordinates relative to source image */
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Project {
  project_id: string;
  name: string;
  brief: string;
  design_goals: string;
  review_focus: string[];
  material_notes?: string;
  dimension_notes?: string;
  is_sample_case?: boolean;
  created_at: string;
  updated_at: string;
}

export interface ProjectAsset {
  asset_id: string;
  project_id: string;
  filename: string;
  view_type: AssetViewType;
  mime_type: string;
  byte_length: number;
  width: number;
  height: number;
  version: number;
  uploaded_at: string;
  /** Binary image stored directly in IndexedDB (never in localStorage) */
  blob: Blob;
  /** If cropped from another asset for detail inspection */
  source_asset_id?: string;
  crop_region?: CropRegion;
  detail_note?: string;
  /** 01 Visual Canvas: direction classification, multi-dimensional tags, screening status & version lineage */
  direction_tag?: string;
  multi_tags?: string[];
  direction_reason?: string;
  screening_status?: 'exploring' | 'kept' | 'eliminated';
  screening_reason?: string;
  design_version?: string;
  parent_asset_id?: string;
}

export const SCREENING_STATUS_LABELS: Record<'exploring' | 'kept' | 'eliminated', string> = {
  exploring: '探索中',
  kept: '保留',
  eliminated: '淘汰',
};

// ============================================================
// 02 Dynamic Project Judgment Criteria
// ============================================================

export const CRITERION_SOURCE_TYPES = [
  'requirement',
  'client_feedback',
  'domain_knowledge',
] as const;

export type CriterionSourceType = (typeof CRITERION_SOURCE_TYPES)[number];

export const CRITERION_SOURCE_LABELS: Record<CriterionSourceType, string> = {
  requirement: '项目需求',
  client_feedback: '客户/团队反馈',
  domain_knowledge: '专业知识',
};

export const CRITERION_PRIORITIES = ['core', 'important', 'general'] as const;
export type CriterionPriority = (typeof CRITERION_PRIORITIES)[number];

export const CRITERION_PRIORITY_LABELS: Record<CriterionPriority, string> = {
  core: '核心',
  important: '重要',
  general: '一般',
};

export interface ProjectCriterion {
  criterion_id: string;
  project_id: string;
  dimension: string;
  description: string;
  source_type: CriterionSourceType;
  source_detail: string;
  priority: CriterionPriority;
  confirmed: boolean;
  created_at: string;
  updated_at: string;
}

// ============================================================
// 04 Cross-Tier Collaborative Feedback
// ============================================================

export const FEEDBACK_TIERS = ['personal', 'team', 'client', 'professional'] as const;
export type FeedbackTier = (typeof FEEDBACK_TIERS)[number];

export const FEEDBACK_TIER_META: Record<
  FeedbackTier,
  { label: string; color: string; bgClass: string; textClass: string }
> = {
  personal: {
    label: '个人自检',
    color: '#64748b',
    bgClass: 'bg-slate-100',
    textClass: 'text-slate-700',
  },
  team: {
    label: '团队内审',
    color: '#0284c7',
    bgClass: 'bg-sky-100',
    textClass: 'text-sky-800',
  },
  client: {
    label: '客户反馈',
    color: '#e11d48',
    bgClass: 'bg-rose-100',
    textClass: 'text-rose-800',
  },
  professional: {
    label: '专业评审',
    color: '#059669',
    bgClass: 'bg-emerald-100',
    textClass: 'text-emerald-800',
  },
};

export interface TierFeedback {
  feedback_id: string;
  project_id: string;
  tier: FeedbackTier;
  author: string;
  asset_id?: string;
  related_issue_id?: string;
  content: string;
  promoted_to_criterion_id?: string;
  created_at: string;
}

// ============================================================
// 05 Continuous Judgment & Iteration Tracking
// ============================================================

export const ITERATION_TASK_STATUSES = [
  'todo',
  'revised',
  'pending_verify',
  'confirmed',
] as const;

export type IterationTaskStatus = (typeof ITERATION_TASK_STATUSES)[number];

export const ITERATION_TASK_STATUS_LABELS: Record<IterationTaskStatus, string> = {
  todo: '待处理',
  revised: '已修改',
  pending_verify: '待验证',
  confirmed: '已确认',
};

export const ITERATION_JUDGMENT_OPTIONS = [
  'approved',
  'partially_resolved',
  'continue_revising',
  'needs_pro_verify',
] as const;

export type IterationFinalJudgment = (typeof ITERATION_JUDGMENT_OPTIONS)[number];

export const ITERATION_JUDGMENT_LABELS: Record<IterationFinalJudgment, string> = {
  approved: '确认通过',
  partially_resolved: '部分解决',
  continue_revising: '继续修改',
  needs_pro_verify: '提交专业验证',
};

export type VerificationCheckStatus =
  | 'visible_improved'
  | 'preliminary_preserved'
  | 'needs_physical_verify'
  | 'needs_pro_confirm'
  | 'insufficient_data'
  | 'risk_detected';

export const VERIFICATION_CHECK_STATUS_META: Record<
  VerificationCheckStatus,
  { label: string; className: string }
> = {
  visible_improved: { label: '可见改善', className: 'bg-emerald-100 text-emerald-800' },
  preliminary_preserved: { label: '初步保留', className: 'bg-teal-100 text-teal-800' },
  needs_physical_verify: { label: '需实物验证', className: 'bg-amber-100 text-amber-800' },
  needs_pro_confirm: { label: '需专业确认', className: 'bg-orange-100 text-orange-800' },
  insufficient_data: { label: '依据不足', className: 'bg-slate-200 text-slate-700' },
  risk_detected: { label: '存在新风险', className: 'bg-rose-100 text-rose-800' },
};

export interface VerificationDimensionCheck {
  dimension: string;
  status: VerificationCheckStatus;
  note?: string;
}

export interface IterationVerificationResult {
  resolved: boolean;
  summary: string;
  dimension_checks?: VerificationDimensionCheck[];
  new_risks: string[];
  missing_validations: string[];
  checked_at: string;
}

export interface IterationTask {
  task_id: string;
  project_id: string;
  source_target_id: string;
  source_asset_id?: string;
  target_location: string;
  /** Original design problem & its source (AI specialist / client / team) */
  original_problem?: string;
  problem_source?: string;
  goal: string;
  /** Design values that MUST be preserved while revising */
  preserved_values?: string[];
  /** Constraints to respect while revising (e.g. manufacturing complexity) */
  constraints?: string[];
  rationale: string;
  status: IterationTaskStatus;
  final_judgment?: IterationFinalJudgment;
  revised_asset_id?: string;
  verification_result?: IterationVerificationResult;
  promoted_to_criterion_id?: string;
  created_at: string;
  updated_at: string;
}

export interface CanvasExplorationSuggestion {
  coverage_summary: string;
  similar_groups?: Array<{ asset_ids: string[]; summary: string }>;
  suggested_directions: Array<{ title: string; reason: string }>;
  checked_at: string;
}

// ============================================================
// Review & Agent Output Models (PRD §8)
// ============================================================

export const NormalizedBBoxSchema = z.object({
  type: z.literal('normalized_bbox'),
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
  width: z.number().gt(0).max(1),
  height: z.number().gt(0).max(1),
});

export type NormalizedBBox = z.infer<typeof NormalizedBBoxSchema>;

export const AgentIssueSchema = z.object({
  issue_id: z.string().min(1),
  project_id: z.string().min(1),
  review_id: z.string().min(1).optional(),
  agent_role: AgentRoleSchema,
  asset_id: z.string().optional(),
  /** When an issue or commonality applies to multiple reviewed images, lists all affected asset IDs */
  related_asset_ids: z.array(z.string()).default([]).optional(),
  design_object: z.string().min(1),
  location: NormalizedBBoxSchema.nullable().optional(),
  issue_type: z.string().min(1),
  finding_kind: z.enum(['risk', 'value']).default('risk').optional(),
  related_criteria: z.array(z.string()).default([]).optional(),
  description: z.string().min(1),
  evidence: z.array(z.string()).default([]),
  potential_impact: z.string().default(''),
  suggestion: z.string().default(''),
  certainty_label: z.enum(CERTAINTY_LABELS).default('needs_verification'),
  required_validation: z.array(z.string()).default([]),
  model_provider: z.string().default('deepseek'),
  model_id: z.string().default('deepseek-flash'),
  system_prompt_version: z.string().default('v1'),
  is_mock: z.boolean().optional(),
  created_at: z.string(),
});

export type AgentIssue = z.infer<typeof AgentIssueSchema>;

/** PRD §8.2 & rules: round MUST be hard-limited to literal 1 */
export const CrossExaminationSchema = z.object({
  cross_id: z.string().min(1),
  project_id: z.string().min(1).optional(),
  review_id: z.string().min(1).optional(),
  related_issue_ids: z.array(z.string().min(1)).min(1),
  initiating_agent: AgentRoleSchema,
  responding_agent: AgentRoleSchema,
  question: z.string().min(1),
  response: z.string().min(1),
  stance: z.enum(CROSS_EXAM_STANCES),
  evidence: z.array(z.string()).default([]),
  round: z.literal(1),
  is_mock: z.boolean().optional(),
});

export type CrossExamination = z.infer<typeof CrossExaminationSchema>;

export const ConsolidatedIssueSchema = z.object({
  consolidated_id: z.string().min(1),
  project_id: z.string().min(1).optional(),
  review_id: z.string().min(1).optional(),
  source_issue_ids: z.array(z.string().min(1)).min(1),
  related_agents: z.array(AgentRoleSchema).min(1),
  summary: z.string().min(1),
  agreements: z.array(z.string()).default([]),
  disagreements: z.array(z.string()).default([]),
  evidence: z.array(z.string()).default([]),
  priority_recommendation: z.string().default('待人工确认'),
  decision_status: z.enum(DECISION_STATUSES).default('pending'),
  is_mock: z.boolean().optional(),
});

export type ConsolidatedIssue = z.infer<typeof ConsolidatedIssueSchema>;

export interface HumanDecision {
  /** Keyed by issue_id or consolidated_id */
  target_id: string;
  project_id: string;
  target_type: 'agent_issue' | 'consolidated_issue';
  decision_status: DecisionStatus;
  reviewer: string;
  decision_note: string;
  modified_description?: string;
  modified_suggestion?: string;
  decided_at: string;
}

export interface AgentRunRecord {
  agentRole: AgentRole;
  status: AgentStatus;
  startedAt?: string;
  completedAt?: string;
  durationMs?: number;
  analysisNote?: string;
  issues: AgentIssue[];
  error?: {
    code: string;
    message: string;
    retryable: boolean;
  };
}

export type ReviewPhase =
  | 'round1_running'
  | 'round1_completed'
  | 'cross_exam_running'
  | 'cross_exam_completed'
  | 'consolidating'
  | 'consolidated';

export interface ReviewRecord {
  review_id: string;
  project_id: string;
  phase: ReviewPhase;
  cross_exam_locked: boolean;
  agents: AgentRunRecord[];
  created_at: string;
  updated_at: string;
}

export interface CanvasSnapshotRecord {
  project_id: string;
  snapshot: unknown;
  updated_at: string;
}
