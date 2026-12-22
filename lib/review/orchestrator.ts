import 'server-only';

import { ORCHESTRATOR_META, SPECIALIST_AGENTS } from '@/lib/ai/agent-configs';
import {
  callDeepSeekChat,
  DeepSeekApiError,
  shouldUseFilesApi,
  uploadDeepSeekFile,
  type DeepSeekImageInput,
} from '@/lib/ai/deepseek-client';
import {
  buildConsolidationSystemPrompt,
  buildConsolidationUserPrompt,
  buildCrossExamPlanSystemPrompt,
  buildCrossExamPlanUserPrompt,
  buildCrossExamRespondSystemPrompt,
  buildCrossExamRespondUserPrompt,
  parseConsolidatedIssues,
  parseCrossExamPlan,
  parseCrossExamReply,
} from '@/lib/ai/orchestrator-prompts';
import {
  buildSpecialistSystemPrompt,
  buildSpecialistUserPrompt,
  parseSpecialistIssues,
} from '@/lib/ai/prompts';
import {
  maybeThrowInjectedFault,
  type FaultInjectionSpec,
} from '@/lib/review/fault-injection';
import {
  createReviewId,
  getReviewTask,
  saveReviewTask,
  type ReviewInputContext,
  type ServerReviewTask,
} from '@/lib/review/task-store';
import {
  AGENT_ROLES,
  type AgentIssue,
  type AgentRole,
  type AgentRunRecord,
  type ConsolidatedIssue,
  type CrossExamination,
} from '@/lib/types/review';

function createInitialAgentRecords(): Record<AgentRole, AgentRunRecord> {
  return {
    structure: { agentRole: 'structure', status: 'queued', issues: [] },
    manufacturing: { agentRole: 'manufacturing', status: 'queued', issues: [] },
    market: { agentRole: 'market', status: 'queued', issues: [] },
    experience: { agentRole: 'experience', status: 'queued', issues: [] },
  };
}

function isTerminalStatus(status: AgentRunRecord['status']): boolean {
  return status === 'completed' || status === 'failed' || status === 'timeout';
}

export function getOrderedAgents(task: ServerReviewTask): AgentRunRecord[] {
  return AGENT_ROLES.map((role) => task.agents[role]);
}

export function buildSummaryNotice(agents: AgentRunRecord[]): string | null {
  const completed = agents.filter((a) => a.status === 'completed');
  const timedOut = agents.filter((a) => a.status === 'timeout');
  const failed = agents.filter((a) => a.status === 'failed');

  if (timedOut.length === 1 && completed.length === 3 && failed.length === 0) {
    const roleMeta = SPECIALIST_AGENTS[timedOut[0].agentRole];
    return `${roleMeta.name} 超时，其余 3 个结果正常`;
  }

  const abnormal = [...timedOut, ...failed];
  if (abnormal.length > 0 && completed.length > 0) {
    const names = abnormal.map((a) => SPECIALIST_AGENTS[a.agentRole].name).join('、');
    return `${names} 执行异常，其余 ${completed.length} 个结果正常`;
  }

  if (abnormal.length === agents.length && abnormal.length > 0) {
    return '全部 4 个 Agent 执行失败或超时，请检查 DeepSeek API 配置后重试';
  }

  return null;
}

async function prepareImagesForModel(task: ServerReviewTask): Promise<DeepSeekImageInput[]> {
  if (task.resolvedImages) {
    return task.resolvedImages;
  }

  const rawImages: DeepSeekImageInput[] = [];
  for (const item of task.input.assetsPayload) {
    if (!item.base64 && !item.fileId) continue;
    const byteLength =
      item.byteLength ??
      (item.base64 ? Math.floor((item.base64.length * 3) / 4) : 0);

    rawImages.push({
      assetId: item.assetId,
      mimeType: item.mimeType || 'image/png',
      base64: item.base64,
      fileId: item.fileId,
      byteLength,
      filename: item.filename || `${item.assetId}.png`,
    });
  }

  if (rawImages.length > 0 && shouldUseFilesApi(rawImages)) {
    const uploaded: DeepSeekImageInput[] = [];
    for (const img of rawImages) {
      if (img.fileId) {
        uploaded.push(img);
        continue;
      }
      if (img.base64) {
        const bytes = Uint8Array.from(Buffer.from(img.base64, 'base64'));
        const res = await uploadDeepSeekFile(
          bytes,
          img.filename || `${img.assetId}.png`,
          img.mimeType
        );
        uploaded.push({
          ...img,
          fileId: res.fileId,
          base64: undefined,
        });
      }
    }
    task.resolvedImages = uploaded;
    return uploaded;
  }

  task.resolvedImages = rawImages;
  return rawImages;
}

function refreshTaskPhase(task: ServerReviewTask): void {
  const allSettled = AGENT_ROLES.every((role) => isTerminalStatus(task.agents[role].status));
  if (allSettled && task.phase === 'round1_running') {
    task.phase = 'round1_completed';
  }
  saveReviewTask(task);
}

/**
 * Runs a single specialist agent with full isolation:
 * never mutates, clears, or overwrites any other agent's record.
 */
async function executeSingleSpecialist(
  task: ServerReviewTask,
  role: AgentRole,
  faultSpec?: FaultInjectionSpec | null
): Promise<void> {
  const meta = SPECIALIST_AGENTS[role];
  const startedAt = new Date().toISOString();
  const startMs = Date.now();

  task.agents[role] = {
    agentRole: role,
    status: 'running',
    startedAt,
    issues: [],
  };
  saveReviewTask(task);

  try {
    maybeThrowInjectedFault(role, faultSpec);

    const images = await prepareImagesForModel(task);
    const payloadMap = new Map(task.input.assetsPayload.map((a) => [a.assetId, a]));
    const allAssetIds = Array.from(
      new Set([...task.input.assetIds, ...task.input.assetsPayload.map((a) => a.assetId)])
    );

    const assetSummaries = allAssetIds.map((assetId) => {
      const detail = payloadMap.get(assetId);
      return {
        assetId,
        viewType: detail?.viewType,
        filename: detail?.filename,
        detailNote: detail?.detailNote,
        hasImageBinary: Boolean(detail?.base64 || detail?.fileId),
      };
    });

    const systemPrompt = buildSpecialistSystemPrompt(role);
    const userText = buildSpecialistUserPrompt({
      projectId: task.projectId,
      brief: task.input.brief,
      designGoals: task.input.designGoals,
      reviewFocus: task.input.reviewFocus,
      materialNotes: task.input.materialNotes,
      dimensionNotes: task.input.dimensionNotes,
      assetSummaries,
    });

    let lastError: unknown;
    let chatRes = null;
    const maxAttempts = 1 + meta.maxRetries;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        chatRes = await callDeepSeekChat({
          provider: meta.provider,
          model: meta.modelId,
          systemPrompt,
          userText,
          images,
          temperature: meta.temperature,
          timeoutMs: meta.timeoutMs,
          jsonMode: true,
        });
        break;
      } catch (err) {
        lastError = err;
        const isRetryable =
          err instanceof DeepSeekApiError && err.retryable && !err.isTimeout;
        const elapsed = Date.now() - startMs;
        // Keep well within 30s acceptance budget
        if (!isRetryable || attempt >= maxAttempts || elapsed > 18000) {
          throw err;
        }
        await new Promise((r) => setTimeout(r, 600 * attempt));
      }
    }

    if (!chatRes) {
      throw lastError ?? new Error('模型调用未返回结果');
    }

    const parsed = parseSpecialistIssues({
      rawContent: chatRes.content,
      projectId: task.projectId,
      reviewId: task.reviewId,
      role,
      modelId: chatRes.model,
      validAssetIds: new Set(allAssetIds),
    });

    task.agents[role] = {
      agentRole: role,
      status: 'completed',
      startedAt,
      completedAt: new Date().toISOString(),
      durationMs: Date.now() - startMs,
      analysisNote: parsed.analysisNote,
      issues: parsed.issues,
    };
  } catch (error) {
    const isTimeout =
      error instanceof DeepSeekApiError &&
      (error.isTimeout || error.statusCode === 504);

    const statusCode =
      error instanceof DeepSeekApiError && error.statusCode
        ? `HTTP_${error.statusCode}`
        : 'AGENT_ERROR';

    task.agents[role] = {
      agentRole: role,
      status: isTimeout ? 'timeout' : 'failed',
      startedAt,
      completedAt: new Date().toISOString(),
      durationMs: Date.now() - startMs,
      issues: [],
      error: {
        code: isTimeout ? 'TIMEOUT_504' : statusCode,
        message: error instanceof Error ? error.message : 'Agent 执行失败',
        retryable: true,
      },
    };
  } finally {
    refreshTaskPhase(task);
  }
}

export function startParallelReview(
  input: ReviewInputContext,
  faultSpec?: FaultInjectionSpec | null
): {
  reviewId: string;
  status: 'running';
  agents: Array<{ agentRole: AgentRole; status: AgentRunRecord['status'] }>;
  pollingUrl: string;
} {
  const reviewId = createReviewId();
  const now = new Date().toISOString();

  const task: ServerReviewTask = {
    reviewId,
    projectId: input.projectId,
    phase: 'round1_running',
    crossExamLocked: false,
    input,
    agents: createInitialAgentRecords(),
    crossExaminations: [],
    consolidatedIssues: [],
    createdAt: now,
    updatedAt: now,
  };

  saveReviewTask(task);

  // Fire-and-forget parallel dispatch via Promise.allSettled
  void Promise.allSettled(
    AGENT_ROLES.map((role) => executeSingleSpecialist(task, role, faultSpec))
  );

  return {
    reviewId,
    status: 'running',
    agents: AGENT_ROLES.map((role) => ({
      agentRole: role,
      status: 'queued',
    })),
    pollingUrl: `/api/review/${reviewId}/status`,
  };
}

export function retrySingleAgent(
  reviewId: string,
  role: AgentRole,
  faultSpec?: FaultInjectionSpec | null
): { ok: true; reviewId: string; agentRole: AgentRole; status: 'running' } | { ok: false; message: string; statusCode: number } {
  const task = getReviewTask(reviewId);
  if (!task) {
    return { ok: false, message: `未找到评审任务 ${reviewId}`, statusCode: 404 };
  }

  task.phase = 'round1_running';
  saveReviewTask(task);

  // Re-run ONLY the requested agent; the other 3 agents' results stay untouched
  void executeSingleSpecialist(task, role, faultSpec);

  return {
    ok: true,
    reviewId,
    agentRole: role,
    status: 'running',
  };
}

// ============================================================
// Round 1 Cross-Examination (Hard-limited to round = 1)
// ============================================================

export type CrossExamResult =
  | {
      ok: true;
      reviewId: string;
      round: 1;
      crossExaminations: CrossExamination[];
      failedCount: number;
    }
  | {
      ok: false;
      statusCode: number;
      message: string;
    };

export async function runCrossExaminationRoundOne(params: {
  reviewId: string;
  projectId?: string;
  brief?: string;
  issues?: AgentIssue[];
}): Promise<CrossExamResult> {
  const task = getReviewTask(params.reviewId);

  if (task) {
    const allSettled = AGENT_ROLES.every((role) =>
      isTerminalStatus(task.agents[role].status)
    );
    if (!allSettled) {
      return {
        ok: false,
        statusCode: 409,
        message: '第一轮四专业 Agent 并行分析尚未全部完成，暂不允许进入交叉质疑阶段。',
      };
    }

    if (task.crossExamLocked) {
      return {
        ok: false,
        statusCode: 409,
        message: '交叉质疑已执行并锁定在 round=1，按规则不允许发起第二轮追问。',
      };
    }
  }

  const issues =
    task && getOrderedAgents(task).flatMap((a) => a.issues).length > 0
      ? getOrderedAgents(task).flatMap((a) => a.issues)
      : (params.issues ?? []);

  const projectId = task?.projectId ?? params.projectId ?? 'UNKNOWN';
  const brief = task?.input.brief ?? params.brief ?? '';

  if (issues.length === 0) {
    if (task) {
      task.crossExamLocked = true;
      task.phase = 'cross_exam_completed';
      saveReviewTask(task);
    }
    return {
      ok: true,
      reviewId: params.reviewId,
      round: 1,
      crossExaminations: [],
      failedCount: 0,
    };
  }

  if (task) {
    task.phase = 'cross_exam_running';
    saveReviewTask(task);
  }

  try {
    // Step 1: Orchestrator builds cross-disciplinary question groups
    const planRes = await callDeepSeekChat({
      model: ORCHESTRATOR_META.modelId,
      systemPrompt: buildCrossExamPlanSystemPrompt(),
      userText: buildCrossExamPlanUserPrompt(brief, issues),
      temperature: ORCHESTRATOR_META.temperature,
      timeoutMs: ORCHESTRATOR_META.timeoutMs,
      jsonMode: true,
    });

    const validIssueIds = new Set(issues.map((i) => i.issue_id));
    const issueMap = new Map(issues.map((i) => [i.issue_id, i]));
    const assignments = parseCrossExamPlan(planRes.content, validIssueIds);

    // Step 2: Parallel single-round responses from invited specialist Agents
    const settled = await Promise.allSettled(
      assignments.map(async (assignment, idx) => {
        const responderMeta = SPECIALIST_AGENTS[assignment.responding_agent];
        const relatedIssues = assignment.related_issue_ids
          .map((id) => issueMap.get(id))
          .filter((item): item is AgentIssue => Boolean(item));

        const replyRes = await callDeepSeekChat({
          provider: responderMeta.provider,
          model: responderMeta.modelId,
          systemPrompt: buildCrossExamRespondSystemPrompt(assignment.responding_agent),
          userText: buildCrossExamRespondUserPrompt({
            brief,
            initiatingAgent: assignment.initiating_agent,
            question: assignment.question,
            relatedIssues,
          }),
          temperature: responderMeta.temperature,
          timeoutMs: responderMeta.timeoutMs,
          jsonMode: true,
        });

        return parseCrossExamReply(replyRes.content, {
          crossId: `CROSS-${params.reviewId.slice(-4)}-${String(idx + 1).padStart(2, '0')}`,
          projectId,
          reviewId: params.reviewId,
          relatedIssueIds: assignment.related_issue_ids,
          initiatingAgent: assignment.initiating_agent,
          respondingAgent: assignment.responding_agent,
          question: assignment.question,
        });
      })
    );

    const crossExaminations: CrossExamination[] = [];
    let failedCount = 0;

    for (const outcome of settled) {
      if (outcome.status === 'fulfilled') {
        crossExaminations.push(outcome.value);
      } else {
        failedCount += 1;
      }
    }

    if (task) {
      task.crossExaminations = crossExaminations;
      task.crossExamLocked = true; // Hard lock: no round 2 allowed
      task.phase = 'cross_exam_completed';
      saveReviewTask(task);
    }

    return {
      ok: true,
      reviewId: params.reviewId,
      round: 1,
      crossExaminations,
      failedCount,
    };
  } catch (error) {
    if (task) {
      task.phase = 'round1_completed';
      saveReviewTask(task);
    }
    const statusCode =
      error instanceof DeepSeekApiError && error.statusCode ? error.statusCode : 502;
    return {
      ok: false,
      statusCode,
      message: error instanceof Error ? error.message : '执行交叉质疑失败',
    };
  }
}

// ============================================================
// Orchestrator Consolidation (PRD §6.4, §6.5, §8.3)
// ============================================================

export type ConsolidationResult =
  | {
      ok: true;
      reviewId: string;
      consolidatedIssues: ConsolidatedIssue[];
    }
  | {
      ok: false;
      statusCode: number;
      message: string;
    };

export async function runOrchestratorConsolidation(params: {
  reviewId: string;
  projectId?: string;
  brief?: string;
  issues?: AgentIssue[];
  crossExaminations?: CrossExamination[];
  tierFeedbacks?: Array<{ tier: string; author: string; content: string; asset_id?: string }>;
}): Promise<ConsolidationResult> {
  const task = getReviewTask(params.reviewId);

  const issues =
    task && getOrderedAgents(task).flatMap((a) => a.issues).length > 0
      ? getOrderedAgents(task).flatMap((a) => a.issues)
      : (params.issues ?? []);

  const crossExaminations =
    task && task.crossExaminations.length > 0
      ? task.crossExaminations
      : (params.crossExaminations ?? []);

  const projectId = task?.projectId ?? params.projectId ?? 'UNKNOWN';
  const brief = task?.input.brief ?? params.brief ?? '';

  if (issues.length === 0) {
    return {
      ok: false,
      statusCode: 400,
      message: '当前没有可供整合的第一轮专业问题。',
    };
  }

  if (task) {
    task.phase = 'consolidating';
    saveReviewTask(task);
  }

  try {
    const res = await callDeepSeekChat({
      model: ORCHESTRATOR_META.modelId,
      systemPrompt: buildConsolidationSystemPrompt(),
      userText: buildConsolidationUserPrompt(
        brief,
        issues,
        crossExaminations,
        params.tierFeedbacks ?? []
      ),
      temperature: ORCHESTRATOR_META.temperature,
      timeoutMs: ORCHESTRATOR_META.timeoutMs,
      jsonMode: true,
    });

    const validIssueIds = new Set(issues.map((i) => i.issue_id));
    const consolidatedIssues = parseConsolidatedIssues({
      rawContent: res.content,
      projectId,
      reviewId: params.reviewId,
      validIssueIds,
    });

    if (task) {
      task.consolidatedIssues = consolidatedIssues;
      task.phase = 'consolidated';
      saveReviewTask(task);
    }

    return {
      ok: true,
      reviewId: params.reviewId,
      consolidatedIssues,
    };
  } catch (error) {
    if (task) {
      task.phase = task.crossExamLocked ? 'cross_exam_completed' : 'round1_completed';
      saveReviewTask(task);
    }
    const statusCode =
      error instanceof DeepSeekApiError && error.statusCode ? error.statusCode : 502;
    return {
      ok: false,
      statusCode,
      message: error instanceof Error ? error.message : '主协调 Agent 整合失败',
    };
  }
}
