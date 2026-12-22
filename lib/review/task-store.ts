import 'server-only';

import type { DeepSeekImageInput } from '@/lib/ai/deepseek-client';
import type {
  AgentRole,
  AgentRunRecord,
  ConsolidatedIssue,
  CrossExamination,
  ReviewPhase,
} from '@/lib/types/review';

export interface ReviewAssetInput {
  assetId: string;
  viewType?: string;
  filename?: string;
  mimeType?: string;
  byteLength?: number;
  base64?: string;
  fileId?: string;
  detailNote?: string;
}

export interface ReviewInputContext {
  projectId: string;
  assetIds: string[];
  assetsPayload: ReviewAssetInput[];
  brief: string;
  designGoals?: string;
  reviewFocus: string[];
  materialNotes?: string;
  dimensionNotes?: string;
}

export interface ServerReviewTask {
  reviewId: string;
  projectId: string;
  phase: ReviewPhase;
  crossExamLocked: boolean;
  input: ReviewInputContext;
  agents: Record<AgentRole, AgentRunRecord>;
  crossExaminations: CrossExamination[];
  consolidatedIssues: ConsolidatedIssue[];
  /** Cached DeepSeek image inputs (including resolved file_ids) */
  resolvedImages?: DeepSeekImageInput[];
  createdAt: string;
  updatedAt: string;
}

const globalForTasks = globalThis as unknown as {
  __aiDesignReviewTasks?: Map<string, ServerReviewTask>;
};

function getTaskMap(): Map<string, ServerReviewTask> {
  if (!globalForTasks.__aiDesignReviewTasks) {
    globalForTasks.__aiDesignReviewTasks = new Map<string, ServerReviewTask>();
  }
  return globalForTasks.__aiDesignReviewTasks;
}

export function createReviewId(): string {
  const ts = Date.now().toString(36).toUpperCase().slice(-5);
  const rand = Math.random().toString(36).slice(2, 6).toUpperCase();
  return `REVIEW-${ts}${rand}`;
}

export function saveReviewTask(task: ServerReviewTask): void {
  task.updatedAt = new Date().toISOString();
  getTaskMap().set(task.reviewId, task);
}

export function getReviewTask(reviewId: string): ServerReviewTask | undefined {
  return getTaskMap().get(reviewId);
}
