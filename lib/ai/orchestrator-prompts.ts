import 'server-only';

import { z } from 'zod';
import { ORCHESTRATOR_META, SPECIALIST_AGENTS } from '@/lib/ai/agent-configs';
import { extractJsonObject } from '@/lib/ai/prompts';
import {
  AgentRoleSchema,
  ConsolidatedIssueSchema,
  CROSS_EXAM_STANCES,
  CrossExaminationSchema,
  type AgentIssue,
  type AgentRole,
  type ConsolidatedIssue,
  type CrossExamination,
} from '@/lib/types/review';

// ============================================================
// Cross-Examination Prompts & Schemas (PRD §6.3, §8.2)
// ============================================================

export const CrossExamAssignmentSchema = z.object({
  related_issue_ids: z.array(z.string().min(1)).min(1),
  initiating_agent: AgentRoleSchema,
  responding_agent: AgentRoleSchema,
  question: z.string().min(1),
});

export const CrossExamPlanResponseSchema = z.object({
  assignments: z.array(CrossExamAssignmentSchema).default([]),
});

export const CrossExamReplySchema = z.object({
  stance: z.enum(CROSS_EXAM_STANCES).default('insufficient_data'),
  response: z.string().min(1),
  evidence: z.array(z.string()).default([]),
});

export function buildCrossExamPlanSystemPrompt(): string {
  return [
    `你是「${ORCHESTRATOR_META.name}」。`,
    `你的边界约束：${ORCHESTRATOR_META.boundaries}`,
    '',
    '当前任务：基于第一轮四个专业 Agent（structure / manufacturing / market / experience）的原始问题列表，挑选需要跨专业交叉质疑的问题组，并为每条问题指定回应方 Agent。',
    '',
    '触发条件（满足任一即可发起）：',
    '1. 问题涉及两个或以上专业领域；',
    '2. 某专业的改进建议可能对其他专业产生影响（如结构加固影响缝制工艺或增加重量影响体验）；',
    '3. 不同 Agent 对同一设计部位提出了关联或冲突判断。',
    '',
    '硬性规则：',
    '- initiating_agent 与 responding_agent 必须是不同的专业角色；',
    '- 同一问题允许邀请一个或多个相关 Agent 回应，但同一 Agent 对同一问题最多回应一次；',
    '- 本轮为唯一一轮交叉质疑（round=1），请精选最有价值的 2~6 条跨专业质疑；若无跨专业关联，可返回空数组。',
    '',
    '请返回严格 JSON：',
    '{',
    '  "assignments": [',
    '    {',
    '      "related_issue_ids": ["ISSUE-STR-XXXX-01"],',
    '      "initiating_agent": "structure",',
    '      "responding_agent": "manufacturing",',
    '      "question": "针对该问题的具体跨专业质疑或影响确认问题"',
    '    }',
    '  ]',
    '}',
  ].join('\n');
}

export function buildCrossExamPlanUserPrompt(brief: string, issues: AgentIssue[]): string {
  const compactIssues = issues.map((i) => ({
    issue_id: i.issue_id,
    agent_role: i.agent_role,
    design_object: i.design_object,
    issue_type: i.issue_type,
    description: i.description,
    potential_impact: i.potential_impact,
    suggestion: i.suggestion,
    certainty_label: i.certainty_label,
  }));

  return [
    `项目 Brief：${brief}`,
    '',
    '第一轮四专业原始问题清单（JSON）：',
    JSON.stringify(compactIssues, null, 2),
    '',
    '请输出跨专业交叉质疑任务清单 JSON。',
  ].join('\n');
}

export function buildCrossExamRespondSystemPrompt(role: AgentRole): string {
  const meta = SPECIALIST_AGENTS[role];
  return [
    `你是箱包设计评审团队中的「${meta.name}」（角色代码：${role}）。`,
    `你的分析范围：${meta.focusAreas.join('、')}。`,
    `你的专业边界：${meta.boundaries}`,
    '',
    '当前任务：回应来自其他专业 Agent 的跨专业交叉质疑（仅此一轮，round=1）。',
    '硬性规则：',
    '1. 立场 stance 必须且只能是以下四选一：',
    '   - "agree"（认同）',
    '   - "partially_agree"（部分认同）',
    '   - "disagree"（不认同）',
    '   - "insufficient_data"（资料不足）',
    '2. 必须给出清晰理由与依据；缺少资料时不得编造，请如实选择 "insufficient_data" 并说明缺失项。',
    '',
    '请返回严格 JSON：',
    '{',
    '  "stance": "agree | partially_agree | disagree | insufficient_data",',
    '  "response": "你的专业回应与理由",',
    '  "evidence": ["回应所依据的画面观察、Brief 内容或行业工艺常识"]',
    '}',
  ].join('\n');
}

export function buildCrossExamRespondUserPrompt(params: {
  brief: string;
  initiatingAgent: AgentRole;
  question: string;
  relatedIssues: AgentIssue[];
}): string {
  const initiatorName = SPECIALIST_AGENTS[params.initiatingAgent].name;
  const issueText = params.relatedIssues
    .map(
      (i) =>
        `- [${i.issue_id}] 部位：${i.design_object}；描述：${i.description}；建议：${i.suggestion}；依据：${i.evidence.join('；') || '无'}`
    )
    .join('\n');

  return [
    `项目 Brief：${params.brief}`,
    `发起质疑方：${initiatorName} (${params.initiatingAgent})`,
    '关联原始问题：',
    issueText,
    '',
    `质疑问题：${params.question}`,
    '',
    '请站在你的专业立场给出严格 JSON 回应。',
  ].join('\n');
}

// ============================================================
// Orchestrator Consolidation Prompts & Schemas (PRD §6.4, §6.5, §8.3)
// ============================================================

const RawConsolidatedItemSchema = z.object({
  source_issue_ids: z.array(z.string().min(1)).min(1),
  related_agents: z.array(AgentRoleSchema).min(1),
  summary: z.string().min(1),
  agreements: z.array(z.string()).default([]),
  disagreements: z.array(z.string()).default([]),
  evidence: z.array(z.string()).default([]),
  priority_recommendation: z.string().default('待人工确认'),
});

const RawConsolidationResponseSchema = z.object({
  consolidated_issues: z.array(RawConsolidatedItemSchema).default([]),
});

export function buildConsolidationSystemPrompt(): string {
  return [
    `你是「${ORCHESTRATOR_META.name}」。`,
    `你的边界约束：${ORCHESTRATOR_META.boundaries}`,
    '',
    '当前任务：整合第一轮四专业原始问题与一轮交叉质疑结果，生成统一的问题整合清单。',
    '',
    '硬性规则：',
    '1. 合并重复问题、关联跨专业问题，并在每条记录中完整保留 source_issue_ids 与 related_agents。',
    '2. 严禁抹去专业冲突！若交叉质疑或不同专业之间存在不同判断，必须在 disagreements 数组中并列写明各方观点。',
    '3. 不得把推断写成事实，不得虚构证据。',
    '4. priority_recommendation 只能使用定性优先级建议（例如："高优先级关注（待人工确认）"、"中优先级验证（待人工确认）"、"低优先级优化（待人工确认）"），严禁输出任何貌似精确的数字风险分数（如 87.5 分、0.82 等）。',
    '5. 你无权自动确认最终结论，所有条目均等待人工确认。',
    '',
    '请返回严格 JSON：',
    '{',
    '  "consolidated_issues": [',
    '    {',
    '      "source_issue_ids": ["ISSUE-STR-XXXX-01"],',
    '      "related_agents": ["structure", "manufacturing"],',
    '      "summary": "整合后的核心问题摘要",',
    '      "agreements": ["各专业达成一致的要点"],',
    '      "disagreements": ["存在冲突或不同侧重的专业观点（如有）"],',
    '      "evidence": ["汇总的可见依据或资料缺口"],',
    '      "priority_recommendation": "高优先级关注（待人工确认）"',
    '    }',
    '  ]',
    '}',
  ].join('\n');
}

export function buildConsolidationUserPrompt(
  brief: string,
  issues: AgentIssue[],
  crossExaminations: CrossExamination[],
  tierFeedbacks: Array<{ tier: string; author: string; content: string; asset_id?: string }> = []
): string {
  const feedbackSection =
    tierFeedbacks.length > 0
      ? [
          '',
          '跨层级真实评审反馈（个人/团队/客户/专业人员，请在共识与分歧中与 AI 专业意见一并权衡关联）：',
          JSON.stringify(tierFeedbacks, null, 2),
        ]
      : [];

  return [
    `项目 Brief：${brief}`,
    '',
    '第一轮全部专业问题（JSON）：',
    JSON.stringify(
      issues.map((i) => ({
        issue_id: i.issue_id,
        agent_role: i.agent_role,
        design_object: i.design_object,
        finding_kind: i.finding_kind ?? 'risk',
        issue_type: i.issue_type,
        description: i.description,
        evidence: i.evidence,
        potential_impact: i.potential_impact,
        suggestion: i.suggestion,
        certainty_label: i.certainty_label,
      })),
      null,
      2
    ),
    '',
    '一轮交叉质疑记录（JSON）：',
    JSON.stringify(crossExaminations, null, 2),
    ...feedbackSection,
    '',
    '请输出整合后的严格 JSON。',
  ].join('\n');
}

export function parseCrossExamPlan(rawContent: string, validIssueIds: Set<string>) {
  const json = extractJsonObject(rawContent);
  const parsed = CrossExamPlanResponseSchema.parse(json);

  // Deduplicate so each responding_agent responds at most once per issue group,
  // and filter out self-questioning or unknown issue IDs.
  const seenKeys = new Set<string>();
  const clean: Array<z.infer<typeof CrossExamAssignmentSchema>> = [];

  for (const item of parsed.assignments) {
    if (item.initiating_agent === item.responding_agent) continue;
    const validIds = item.related_issue_ids.filter((id) => validIssueIds.has(id));
    if (validIds.length === 0) continue;

    const dedupeKey = `${[...validIds].sort().join(',')}::${item.responding_agent}`;
    if (seenKeys.has(dedupeKey)) continue;
    seenKeys.add(dedupeKey);

    clean.push({
      ...item,
      related_issue_ids: validIds,
    });
  }

  return clean.slice(0, 6);
}

export function parseCrossExamReply(
  rawContent: string,
  meta: {
    crossId: string;
    projectId: string;
    reviewId: string;
    relatedIssueIds: string[];
    initiatingAgent: AgentRole;
    respondingAgent: AgentRole;
    question: string;
  }
): CrossExamination {
  const json = extractJsonObject(rawContent);
  const parsed = CrossExamReplySchema.parse(json);

  // Hard-enforce round = 1 via CrossExaminationSchema (z.literal(1))
  return CrossExaminationSchema.parse({
    cross_id: meta.crossId,
    project_id: meta.projectId,
    review_id: meta.reviewId,
    related_issue_ids: meta.relatedIssueIds,
    initiating_agent: meta.initiatingAgent,
    responding_agent: meta.respondingAgent,
    question: meta.question,
    response: parsed.response,
    stance: parsed.stance,
    evidence: parsed.evidence,
    round: 1 as const,
  });
}

export function parseConsolidatedIssues(params: {
  rawContent: string;
  projectId: string;
  reviewId: string;
  validIssueIds: Set<string>;
}): ConsolidatedIssue[] {
  const json = extractJsonObject(params.rawContent);
  const parsed = RawConsolidationResponseSchema.parse(json);

  return parsed.consolidated_issues
    .map((item, idx) => {
      const validIds = item.source_issue_ids.filter((id) => params.validIssueIds.has(id));
      if (validIds.length === 0) return null;

      return ConsolidatedIssueSchema.parse({
        consolidated_id: `FINAL-${params.reviewId.slice(-4)}-${String(idx + 1).padStart(2, '0')}`,
        project_id: params.projectId,
        review_id: params.reviewId,
        source_issue_ids: validIds,
        related_agents: Array.from(new Set(item.related_agents)),
        summary: item.summary,
        agreements: item.agreements,
        disagreements: item.disagreements,
        evidence: item.evidence,
        priority_recommendation: item.priority_recommendation || '待人工确认',
        decision_status: 'pending',
      });
    })
    .filter((item): item is ConsolidatedIssue => item !== null);
}
