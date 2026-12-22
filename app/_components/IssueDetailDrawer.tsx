'use client';

import { useEffect, useMemo, useState } from 'react';
import type { CanvasDrawerTarget } from '@/app/_components/DesignReviewCanvas';
import { HumanDecisionForm } from '@/app/_components/HumanDecisionForm';
import { SPECIALIST_AGENTS } from '@/lib/ai/agent-configs';
import { isValidNormalizedBBox } from '@/lib/canvas/coordinate-mapper';
import {
  AGENT_ROLES,
  DECISION_STATUS_LABELS,
  type AgentIssue,
  type AgentRole,
  type CertaintyLabel,
  type ConsolidatedIssue,
  type CrossExamination,
  type CrossExamStance,
  type HumanDecision,
} from '@/lib/types/review';

const STANCE_LABELS: Record<CrossExamStance, { text: string; className: string }> = {
  agree: { text: '认同', className: 'bg-emerald-100 text-emerald-800' },
  partially_agree: { text: '部分认同', className: 'bg-sky-100 text-sky-800' },
  disagree: { text: '不认同', className: 'bg-rose-100 text-rose-800' },
  insufficient_data: { text: '资料不足', className: 'bg-amber-100 text-amber-800' },
};

function getCertaintyMeta(label: CertaintyLabel): { text: string; className: string } {
  switch (label) {
    case 'confirmed_visible':
      return { text: '画面可见依据', className: 'bg-sky-50 text-sky-700 ring-1 ring-sky-200' };
    case 'insufficient_data':
      return { text: '资料不足', className: 'bg-slate-100 text-slate-700 ring-1 ring-slate-200' };
    case 'needs_verification':
    default:
      return { text: '待验证', className: 'bg-amber-50 text-amber-800 ring-1 ring-amber-200' };
  }
}

function summarizeSentence(text: string, maxLen = 68): string {
  const firstSentence = text.split(/[。！？\n]/)[0]?.trim() || text.trim();
  if (firstSentence.length <= maxLen) return firstSentence;
  return `${firstSentence.slice(0, maxLen)}…`;
}

interface IssueDetailDrawerProps {
  target: CanvasDrawerTarget | null;
  projectId: string;
  allIssues: AgentIssue[];
  consolidatedIssues: ConsolidatedIssue[];
  crossExaminations: CrossExamination[];
  decisionsMap: Record<string, HumanDecision>;
  singleAssetFallbackId?: string;
  onClose: () => void;
  onLocateTarget: (target: CanvasDrawerTarget) => void;
  onSaveDecision: (
    decision: HumanDecision,
    options?: {
      createTask?: boolean;
      targetLocation?: string;
      sourceAssetId?: string;
      rationale?: string;
    }
  ) => Promise<void>;
  onActiveIssueChange?: (issue: AgentIssue | null) => void;
}

export function IssueDetailDrawer({
  target,
  projectId,
  allIssues,
  consolidatedIssues,
  crossExaminations,
  decisionsMap,
  singleAssetFallbackId,
  onClose,
  onLocateTarget,
  onSaveDecision,
  onActiveIssueChange,
}: IssueDetailDrawerProps) {
  const [selectedIssueIdInGroup, setSelectedIssueIdInGroup] = useState<string | null>(null);
  const [frameRoleFilter, setFrameRoleFilter] = useState<AgentRole | 'all'>('all');
  const [showDeepDetail, setShowDeepDetail] = useState(false);

  // Resolve all issues in the comparison frame (before role filter) for role count badges
  const allFrameIssues = useMemo(() => {
    if (!target || target.kind !== 'comparison_frame') return [];
    return allIssues.filter((i) => i.review_id === target.reviewId);
  }, [target, allIssues]);

  // Resolve group issues when target is role_group, comparison_group, OR comparison_frame
  const groupIssues = useMemo(() => {
    if (!target) return [];
    if (target.kind === 'role_group') {
      return allIssues.filter((i) => {
        if (i.agent_role !== target.role) return false;
        const effectiveAssetId = i.asset_id || singleAssetFallbackId;
        return effectiveAssetId === target.assetId;
      });
    }
    if (target.kind === 'comparison_group') {
      return allIssues.filter(
        (i) => i.review_id === target.reviewId && i.agent_role === target.role
      );
    }
    if (target.kind === 'comparison_frame') {
      return frameRoleFilter === 'all'
        ? allFrameIssues
        : allFrameIssues.filter((i) => i.agent_role === frameRoleFilter);
    }
    return [];
  }, [target, allIssues, singleAssetFallbackId, allFrameIssues, frameRoleFilter]);

  // Resolve active single issue
  const activeIssue = useMemo(() => {
    if (!target) return null;
    if (target.kind === 'single') {
      return allIssues.find((i) => i.issue_id === target.issueId) ?? null;
    }
    if (
      target.kind === 'role_group' ||
      target.kind === 'comparison_group' ||
      target.kind === 'comparison_frame'
    ) {
      const chosen =
        groupIssues.find((i) => i.issue_id === selectedIssueIdInGroup) ??
        groupIssues.find((i) => i.issue_id === target.activeIssueId) ??
        groupIssues[0] ??
        null;
      return chosen;
    }
    return null;
  }, [target, allIssues, groupIssues, selectedIssueIdInGroup]);

  // Resolve consolidated topic when target is consolidated
  const activeTopic = useMemo(() => {
    if (!target || target.kind !== 'consolidated') return null;
    return consolidatedIssues.find((c) => c.consolidated_id === target.consolidatedId) ?? null;
  }, [target, consolidatedIssues]);

  const topicSourceIssues = useMemo(() => {
    if (!activeTopic) return [];
    const idSet = new Set(activeTopic.source_issue_ids);
    return allIssues.filter((i) => idSet.has(i.issue_id));
  }, [activeTopic, allIssues]);

  useEffect(() => {
    setShowDeepDetail(false);
    setFrameRoleFilter('all');
    if (
      target?.kind === 'role_group' ||
      target?.kind === 'comparison_group' ||
      target?.kind === 'comparison_frame'
    ) {
      setSelectedIssueIdInGroup(target.activeIssueId ?? null);
    } else {
      setSelectedIssueIdInGroup(null);
    }
  }, [target]);

  useEffect(() => {
    if (!onActiveIssueChange) return;
    if (!target) {
      onActiveIssueChange(null);
      return;
    }
    if (target.kind === 'consolidated') {
      const firstLocated =
        topicSourceIssues.find((i) => isValidNormalizedBBox(i.location)) ?? null;
      onActiveIssueChange(firstLocated);
      return;
    }
    onActiveIssueChange(activeIssue);
  }, [target, activeIssue, topicSourceIssues, onActiveIssueChange]);

  if (!target) return null;

  // ============================================================
  // Mode 2 Drawer: Consolidated Core Topic
  // ============================================================
  if (target.kind === 'consolidated' && activeTopic) {
    const decision = decisionsMap[activeTopic.consolidated_id];
    const decisionStatus = decision?.decision_status ?? activeTopic.decision_status;

    return (
      <aside className="fixed inset-y-0 right-0 z-[1000] flex w-full max-w-md flex-col border-l border-slate-200 bg-white shadow-2xl">
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-3.5">
          <div>
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="rounded bg-emerald-700 px-2 py-0.5 text-[11px] font-semibold text-white">
                主协调整合议题
              </span>
              {activeTopic.related_agents.map((role) => (
                <span
                  key={role}
                  className="rounded px-1.5 py-0.5 text-[10px] font-semibold text-white"
                  style={{ backgroundColor: SPECIALIST_AGENTS[role].badgeColor }}
                >
                  {SPECIALIST_AGENTS[role].shortLabel}
                </span>
              ))}
            </div>
            <h3 className="mt-1.5 text-sm font-semibold text-slate-900">
              {summarizeSentence(activeTopic.summary, 42)}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md px-2 py-1 text-xs text-slate-500 hover:bg-slate-100"
          >
            关闭
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 px-3 py-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="rounded bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-800 ring-1 ring-amber-200">
                {activeTopic.priority_recommendation}
              </span>
              <span className="rounded bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700 ring-1 ring-slate-200">
                {DECISION_STATUS_LABELS[decisionStatus]}
              </span>
            </div>
            <button
              type="button"
              onClick={() => onLocateTarget(target)}
              className="rounded-md bg-blue-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-blue-700"
            >
              聚焦卡片
            </button>
          </div>

          <div className="rounded-lg border border-slate-200 p-3.5">
            <div className="text-[11px] font-semibold text-slate-400">核心整合结论</div>
            <p className="mt-1 text-sm font-medium leading-relaxed text-slate-900">
              {activeTopic.summary}
            </p>
            <button
              type="button"
              onClick={() => setShowDeepDetail((prev) => !prev)}
              className="mt-2.5 inline-flex items-center gap-1 text-[11px] font-medium text-blue-600 hover:text-blue-700"
            >
              {showDeepDetail
                ? '▲ 收起共识、分歧与各专业原文'
                : `▼ 展开共识、分歧与 ${topicSourceIssues.length} 条来源原文`}
            </button>
          </div>

          {showDeepDetail && (
            <div className="space-y-3">
              <div className="rounded-lg border border-emerald-100 bg-emerald-50/50 p-3">
                <div className="font-semibold text-emerald-900">
                  专业共识 ({activeTopic.agreements.length})
                </div>
                {activeTopic.agreements.length === 0 ? (
                  <p className="mt-1 text-slate-500">暂无显式共识要点</p>
                ) : (
                  <ul className="mt-1 list-disc space-y-1 pl-4 text-emerald-950">
                    {activeTopic.agreements.map((a, i) => (
                      <li key={i}>{a}</li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="rounded-lg border border-rose-100 bg-rose-50/50 p-3">
                <div className="font-semibold text-rose-900">
                  专业分歧与冲突 ({activeTopic.disagreements.length})
                </div>
                {activeTopic.disagreements.length === 0 ? (
                  <p className="mt-1 text-slate-500">各方判断无显著冲突</p>
                ) : (
                  <ul className="mt-1 list-disc space-y-1 pl-4 text-rose-950">
                    {activeTopic.disagreements.map((d, i) => (
                      <li key={i}>{d}</li>
                    ))}
                  </ul>
                )}
              </div>

              {topicSourceIssues.length > 0 && (
                <div className="space-y-2">
                  <div className="font-semibold text-slate-800">
                    关联专业原始意见 ({topicSourceIssues.length})
                  </div>
                  {topicSourceIssues.map((src) => {
                    const m = SPECIALIST_AGENTS[src.agent_role];
                    return (
                      <div
                        key={src.issue_id}
                        className="rounded-md border border-slate-200 bg-slate-50 p-2.5"
                      >
                        <div className="flex items-center gap-1.5">
                          <span
                            className="rounded px-1.5 py-0.5 text-[10px] font-semibold text-white"
                            style={{ backgroundColor: m.badgeColor }}
                          >
                            {m.shortLabel}
                          </span>
                          <span className="font-semibold text-slate-800">{src.design_object}</span>
                        </div>
                        <p className="mt-1 leading-relaxed text-slate-700">{src.description}</p>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          <HumanDecisionForm
            targetId={activeTopic.consolidated_id}
            projectId={projectId}
            targetType="consolidated_issue"
            originalDescription={activeTopic.summary}
            existingDecision={decision}
            onSave={(d, opts) =>
              onSaveDecision(d, {
                createTask: opts?.createTask,
                targetLocation: activeTopic.consolidated_id,
                rationale: activeTopic.summary,
              })
            }
          />
        </div>
      </aside>
    );
  }

  // ============================================================
  // Mode 1 Drawer: Specialist Group Card OR Single Issue
  // ============================================================
  if (!activeIssue) return null;

  const meta = SPECIALIST_AGENTS[activeIssue.agent_role];
  const certainty = getCertaintyMeta(activeIssue.certainty_label);
  const isWholeBagOrGap = !isValidNormalizedBBox(activeIssue.location);
  const decision = decisionsMap[activeIssue.issue_id];
  const decisionStatus = decision?.decision_status ?? 'pending';
  const relatedCrossExams = crossExaminations.filter((ce) =>
    ce.related_issue_ids.includes(activeIssue.issue_id)
  );

  return (
    <aside className="fixed inset-y-0 right-0 z-[1000] flex w-full max-w-md flex-col border-l border-slate-200 bg-white shadow-2xl">
      {/* Header */}
      <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-3.5">
        <div>
          <div className="flex flex-wrap items-center gap-1.5">
            <span
              className="rounded px-2 py-0.5 text-[11px] font-semibold text-white"
              style={{ backgroundColor: meta.badgeColor }}
            >
              {meta.name}
            </span>
            {(target.kind === 'role_group' ||
              target.kind === 'comparison_group' ||
              target.kind === 'comparison_frame') && (
              <span className="rounded bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700">
                {target.kind === 'comparison_frame'
                  ? `多图协同组 (${target.assetIds.length}图) · 共 ${allFrameIssues.length} 条`
                  : target.kind === 'comparison_group'
                    ? `多图对比 共 ${groupIssues.length} 条`
                    : `本图 共 ${groupIssues.length} 条`}
              </span>
            )}
            <span className="font-mono text-[11px] text-slate-400">{activeIssue.issue_id}</span>
          </div>
          <h3 className="mt-1 text-base font-semibold text-slate-900">
            {activeIssue.design_object}
          </h3>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="rounded-md px-2 py-1 text-xs text-slate-500 hover:bg-slate-100 hover:text-slate-800"
        >
          关闭
        </button>
      </div>

      {/* Scrollable Body */}
      <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4 text-xs">
        {/* If opened from an enclosing multi-image review frame, provide 4-role filter tabs */}
        {target.kind === 'comparison_frame' && (
          <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50/60 p-2">
            <button
              type="button"
              onClick={() => setFrameRoleFilter('all')}
              className={`rounded-md px-2 py-1 text-[11px] font-semibold transition ${
                frameRoleFilter === 'all'
                  ? 'bg-emerald-700 text-white'
                  : 'bg-white text-slate-600 hover:bg-slate-100'
              }`}
            >
              全部 ({allFrameIssues.length})
            </button>
            {AGENT_ROLES.map((role) => {
              const count = allFrameIssues.filter((i) => i.agent_role === role).length;
              if (count === 0) return null;
              const rm = SPECIALIST_AGENTS[role];
              return (
                <button
                  key={role}
                  type="button"
                  onClick={() => setFrameRoleFilter(role)}
                  className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition ${
                    frameRoleFilter === role
                      ? 'bg-slate-900 text-white'
                      : 'bg-white text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  <span
                    className="h-2 w-2 rounded-full"
                    style={{ backgroundColor: rm.badgeColor }}
                  />
                  <span>
                    {rm.shortLabel} ({count})
                  </span>
                </button>
              );
            })}
          </div>
        )}

        {/* If opened from a 4-role summary card, comparison card, or comparison frame, show compact selector list */}
        {(target.kind === 'role_group' ||
          target.kind === 'comparison_group' ||
          target.kind === 'comparison_frame') &&
          groupIssues.length > 1 && (
          <div className="space-y-1.5 rounded-lg border border-slate-200 bg-slate-50 p-2.5">
            <div className="text-[11px] font-semibold text-slate-500">
              {target.kind === 'comparison_frame'
                ? `点击任意一条即可在画布同步定位目标图片（共 ${groupIssues.length} 条）：`
                : `切换查看 ${meta.name} 对本图的全部意见：`}
            </div>
            <div className="space-y-1">
              {groupIssues.map((item, idx) => {
                const isSelected = item.issue_id === activeIssue.issue_id;
                const itemWholeBag = !isValidNormalizedBBox(item.location);
                const itemStatus = decisionsMap[item.issue_id]?.decision_status ?? 'pending';
                return (
                  <button
                    key={item.issue_id}
                    type="button"
                    onClick={() => {
                      setSelectedIssueIdInGroup(item.issue_id);
                      setShowDeepDetail(false);
                    }}
                    className={`flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left transition ${
                      isSelected
                        ? 'bg-slate-900 text-white'
                        : 'bg-white text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    <span className="truncate font-medium">
                      {idx + 1}. {item.design_object}
                    </span>
                    <span className="flex shrink-0 items-center gap-1">
                      {itemWholeBag && (
                        <span
                          className={`rounded px-1 py-0.5 text-[9px] ${
                            isSelected
                              ? 'bg-white/20 text-white'
                              : 'bg-amber-100 text-amber-800'
                          }`}
                        >
                          整图/缺口
                        </span>
                      )}
                      <span
                        className={`rounded px-1.5 py-0.5 text-[9px] ${
                          isSelected
                            ? 'bg-white/20 text-white'
                            : 'bg-slate-100 text-slate-500'
                        }`}
                      >
                        {DECISION_STATUS_LABELS[itemStatus]}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Status & Locate Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 px-3 py-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {activeIssue.finding_kind === 'value' ? (
              <span className="rounded bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-800">
                ✨ 设计价值亮点
              </span>
            ) : (
              <span className="rounded bg-slate-200/80 px-2 py-0.5 text-[11px] text-slate-700">
                {activeIssue.issue_type}
              </span>
            )}
            <span className={`rounded px-2 py-0.5 text-[11px] font-medium ${certainty.className}`}>
              {certainty.text}
            </span>
            {activeIssue.related_criteria &&
              activeIssue.related_criteria.map((c) => (
                <span
                  key={c}
                  className="rounded bg-indigo-50 px-2 py-0.5 text-[10px] font-medium text-indigo-700 ring-1 ring-indigo-200"
                >
                  标准：{c}
                </span>
              ))}
            {isWholeBagOrGap && (
              <span className="rounded bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-800">
                整图 / 资料缺口
              </span>
            )}
            <span className="rounded bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700 ring-1 ring-slate-200">
              {DECISION_STATUS_LABELS[decisionStatus]}
            </span>
          </div>

          <button
            type="button"
            onClick={() => onLocateTarget(target)}
            className="rounded-md bg-blue-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-blue-700"
          >
            聚焦卡片
          </button>
        </div>

        {/* Concise Core Takeaway */}
        <div className="rounded-lg border border-slate-200 bg-white p-3.5">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
            核心提炼
          </div>
          <p className="mt-1 text-sm font-medium leading-relaxed text-slate-900">
            {summarizeSentence(activeIssue.description, 80)}
          </p>
          {activeIssue.suggestion && (
            <p className="mt-2 rounded bg-slate-50 px-2.5 py-1.5 text-xs text-slate-700">
              <span className="font-semibold text-slate-800">建议：</span>
              {summarizeSentence(activeIssue.suggestion, 70)}
            </p>
          )}

          <button
            type="button"
            onClick={() => setShowDeepDetail((prev) => !prev)}
            className="mt-2.5 inline-flex items-center gap-1 text-[11px] font-medium text-blue-600 hover:text-blue-700"
          >
            {showDeepDetail ? '▲ 收起深度解释与依据' : '▼ 展开深度解释、依据与交叉质疑'}
          </button>
        </div>

        {/* Progressive Disclosure: Deep Explanation */}
        {showDeepDetail && (
          <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50/50 p-3.5">
            <div>
              <div className="font-semibold text-slate-800">完整原始描述</div>
              <p className="mt-1 leading-relaxed text-slate-700">{activeIssue.description}</p>
            </div>

            {activeIssue.potential_impact && (
              <div>
                <div className="font-semibold text-slate-800">潜在影响</div>
                <p className="mt-1 leading-relaxed text-slate-600">{activeIssue.potential_impact}</p>
              </div>
            )}

            {activeIssue.suggestion && (
              <div>
                <div className="font-semibold text-slate-800">完整建议方案</div>
                <p className="mt-1 leading-relaxed text-slate-600">{activeIssue.suggestion}</p>
              </div>
            )}

            {activeIssue.evidence.length > 0 && (
              <div>
                <div className="font-semibold text-slate-800">依据来源</div>
                <ul className="mt-1 list-disc space-y-1 pl-4 text-slate-600">
                  {activeIssue.evidence.map((ev, i) => (
                    <li key={i}>{ev}</li>
                  ))}
                </ul>
              </div>
            )}

            {activeIssue.required_validation.length > 0 && (
              <div className="rounded-md border border-amber-200 bg-amber-50/70 p-2.5">
                <div className="font-semibold text-amber-900">需补充资料 / 验证项</div>
                <ul className="mt-1 list-disc space-y-1 pl-4 text-amber-900">
                  {activeIssue.required_validation.map((req, i) => (
                    <li key={i}>{req}</li>
                  ))}
                </ul>
              </div>
            )}

            {relatedCrossExams.length > 0 && (
              <div className="border-t border-slate-200 pt-2.5">
                <div className="font-semibold text-slate-900">
                  关联交叉质疑 · Round 1 ({relatedCrossExams.length})
                </div>
                <div className="mt-2 space-y-2">
                  {relatedCrossExams.map((ce) => {
                    const responder = SPECIALIST_AGENTS[ce.responding_agent];
                    const stance = STANCE_LABELS[ce.stance];
                    return (
                      <div
                        key={ce.cross_id}
                        className="rounded-md border border-slate-200 bg-white p-2.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className="rounded px-1.5 py-0.5 text-[10px] font-semibold text-white"
                            style={{ backgroundColor: responder.badgeColor }}
                          >
                            {responder.name}
                          </span>
                          <span
                            className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${stance.className}`}
                          >
                            {stance.text}
                          </span>
                        </div>
                        <div className="mt-1 text-[11px] text-slate-500">问：{ce.question}</div>
                        <p className="mt-1 leading-relaxed text-slate-800">{ce.response}</p>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Human Confirmation Form (A-12 + 05 Task Conversion) */}
        <HumanDecisionForm
          targetId={activeIssue.issue_id}
          projectId={projectId}
          targetType="agent_issue"
          originalDescription={activeIssue.description}
          originalSuggestion={activeIssue.suggestion}
          existingDecision={decision}
          onSave={(d, opts) =>
            onSaveDecision(d, {
              createTask: opts?.createTask,
              targetLocation: activeIssue.design_object,
              sourceAssetId: activeIssue.asset_id,
              rationale: activeIssue.description,
            })
          }
        />

        {/* Metadata footer */}
        <div className="border-t border-slate-100 pt-2.5 text-[11px] text-slate-400">
          模型：{activeIssue.model_provider} / {activeIssue.model_id} · Prompt：
          {activeIssue.system_prompt_version}
          {activeIssue.asset_id && ` · 关联图片：${activeIssue.asset_id}`}
        </div>
      </div>
    </aside>
  );
}
