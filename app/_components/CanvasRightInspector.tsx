'use client';

import { useEffect, useMemo, useState } from 'react';
import { SPECIALIST_AGENTS } from '@/lib/ai/agent-configs';
import {
  DECISION_STATUS_LABELS,
  FEEDBACK_TIER_META,
  SCREENING_STATUS_LABELS,
  type AgentIssue,
  type AgentRole,
  type AgentRunRecord,
  type DecisionStatus,
  type FeedbackTier,
  type HumanDecision,
  type ProjectAsset,
  type TierFeedback,
} from '@/lib/types/review';

interface CanvasRightInspectorProps {
  projectId: string;
  selectedAsset: ProjectAsset | null;
  allAssetsCount: number;
  selectedAssetsCount: number;
  agents: AgentRunRecord[];
  enabledRoles: Record<AgentRole, boolean>;
  onToggleRole: (role: AgentRole) => void;
  issues: AgentIssue[];
  feedbacks: TierFeedback[];
  decisionsMap: Record<string, HumanDecision>;
  isRunning: boolean;
  onStartReview: () => void;
  onSelectIssueSpotlight: (issue: AgentIssue | null) => void;
  onOpenFullDrawer: (issueId: string) => void;
  onUpdateAssetMeta: (
    assetId: string,
    patch: Partial<
      Pick<ProjectAsset, 'direction_tag' | 'screening_status' | 'screening_reason' | 'design_version'>
    >
  ) => Promise<void>;
  onAddQuickFeedback: (input: {
    tier: FeedbackTier;
    author: string;
    asset_id?: string;
    content: string;
  }) => Promise<void>;
  onSaveDecision: (
    decision: HumanDecision,
    options?: {
      createTask?: boolean;
      targetLocation?: string;
      sourceAssetId?: string;
      rationale?: string;
    }
  ) => Promise<void>;
}

const ROLE_ORDER: AgentRole[] = ['market', 'structure', 'manufacturing', 'experience'];

export function CanvasRightInspector({
  projectId,
  selectedAsset,
  allAssetsCount,
  selectedAssetsCount,
  agents,
  enabledRoles,
  onToggleRole,
  issues,
  feedbacks,
  decisionsMap,
  isRunning,
  onStartReview,
  onSelectIssueSpotlight,
  onOpenFullDrawer,
  onUpdateAssetMeta,
  onAddQuickFeedback,
  onSaveDecision,
}: CanvasRightInspectorProps) {
  const [activeRoleFilter, setActiveRoleFilter] = useState<AgentRole | 'all'>('all');
  const [activeIssueId, setActiveIssueId] = useState<string | null>(null);
  const [decisionStatus, setDecisionStatus] = useState<DecisionStatus>('accepted');
  const [decisionNote, setDecisionNote] = useState('');
  const [createTask, setCreateTask] = useState(true);
  const [savingDecision, setSavingDecision] = useState(false);

  // Quick feedback state
  const [showFeedbackInput, setShowFeedbackInput] = useState(false);
  const [fbTier, setFbTier] = useState<FeedbackTier>('client');
  const [fbContent, setFbContent] = useState('');

  // Issues scoped to the currently selected asset (or all if none selected)
  const scopedIssues = useMemo(() => {
    let list = issues.filter((i) => i.certainty_label !== 'insufficient_data');
    if (selectedAsset) {
      const matched = list.filter((i) => i.asset_id === selectedAsset.asset_id);
      if (matched.length > 0) list = matched;
    }
    if (activeRoleFilter !== 'all') {
      list = list.filter((i) => i.agent_role === activeRoleFilter);
    }
    return list;
  }, [issues, selectedAsset, activeRoleFilter]);

  const activeIssue = useMemo(
    () => scopedIssues.find((i) => i.issue_id === activeIssueId) ?? scopedIssues[0] ?? null,
    [scopedIssues, activeIssueId]
  );

  // Feedbacks scoped to selected asset (or project-wide)
  const scopedFeedbacks = useMemo(() => {
    if (!selectedAsset) return feedbacks.slice(0, 3);
    const specific = feedbacks.filter(
      (f) => f.asset_id === selectedAsset.asset_id || !f.asset_id
    );
    return specific.slice(0, 3);
  }, [feedbacks, selectedAsset]);

  useEffect(() => {
    if (activeIssue) {
      const existing = decisionsMap[activeIssue.issue_id];
      setDecisionStatus(
        existing?.decision_status && existing.decision_status !== 'pending'
          ? existing.decision_status
          : 'accepted'
      );
      setDecisionNote(existing?.decision_note ?? '');
    }
  }, [activeIssue, decisionsMap]);

  async function handleQuickDecisionSubmit() {
    if (!activeIssue) return;
    setSavingDecision(true);
    try {
      await onSaveDecision(
        {
          target_id: activeIssue.issue_id,
          project_id: projectId,
          target_type: 'agent_issue',
          decision_status: decisionStatus,
          reviewer: '设计师',
          decision_note: decisionNote.trim(),
          decided_at: new Date().toISOString(),
        },
        {
          createTask,
          targetLocation: activeIssue.design_object,
          sourceAssetId: activeIssue.asset_id || selectedAsset?.asset_id,
          rationale: activeIssue.description,
        }
      );
      setDecisionNote('');
    } finally {
      setSavingDecision(false);
    }
  }

  async function handleSubmitFeedback(e: React.FormEvent) {
    e.preventDefault();
    if (!fbContent.trim()) return;
    await onAddQuickFeedback({
      tier: fbTier,
      author: FEEDBACK_TIER_META[fbTier].label,
      asset_id: selectedAsset?.asset_id,
      content: fbContent.trim(),
    });
    setFbContent('');
    setShowFeedbackInput(false);
  }

  return (
    <aside className="flex h-full flex-col rounded-xl border border-slate-200 bg-white p-3.5 shadow-sm">
      {/* Header + 4 specialist pills matching wireframe */}
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-emerald-900">AI 多专家分析</h2>
        <button
          type="button"
          disabled={isRunning || allAssetsCount === 0}
          onClick={onStartReview}
          className="rounded-md bg-emerald-700 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-emerald-800 disabled:opacity-40"
        >
          {isRunning
            ? '分析中...'
            : selectedAssetsCount > 0
              ? `分析选中 (${selectedAssetsCount})`
              : '启动分析'}
        </button>
      </div>

      {/* 4 Role chips: 市场 / 结构 / 制造 / 体验 */}
      <div className="mt-2.5 grid grid-cols-4 gap-1.5">
        {ROLE_ORDER.map((role) => {
          const meta = SPECIALIST_AGENTS[role];
          const record = agents.find((a) => a.agentRole === role);
          const isFilter = activeRoleFilter === role;
          const isEnabled = enabledRoles[role];
          const statusRunning = record?.status === 'running';

          return (
            <button
              key={role}
              type="button"
              onClick={() =>
                setActiveRoleFilter((prev) => (prev === role ? 'all' : role))
              }
              onDoubleClick={() => onToggleRole(role)}
              title={`单击筛选 ${meta.name}；双击开关是否参与评审`}
              className={`flex items-center justify-center gap-1 rounded-md px-1.5 py-1.5 text-[11px] font-medium transition ${
                !isEnabled
                  ? 'border border-dashed border-slate-200 bg-slate-50 text-slate-400'
                  : isFilter
                    ? 'bg-emerald-700 text-white shadow-xs'
                    : 'bg-emerald-50/90 text-emerald-900 hover:bg-emerald-100'
              }`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${statusRunning ? 'animate-ping' : ''}`}
                style={{ backgroundColor: isFilter ? '#ffffff' : meta.badgeColor }}
              />
              <span>{meta.shortLabel}</span>
            </button>
          );
        })}
      </div>

      {/* Scrollable 4-Card Wireframe Stack */}
      <div className="mt-3 flex-1 space-y-2.5 overflow-y-auto pr-0.5 text-xs">
        {/* Card 1 (Green tint): 当前选中对象 */}
        <div className="rounded-lg border border-emerald-200/80 bg-emerald-50/70 p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-emerald-950">当前选中对象</span>
            {selectedAsset && (
              <span className="rounded bg-white/80 px-1.5 py-0.5 font-mono text-[10px] text-emerald-800">
                {selectedAsset.design_version || 'V1'}
              </span>
            )}
          </div>
          {selectedAsset ? (
            <div className="mt-1.5 space-y-2">
              <div className="truncate font-medium text-slate-800">{selectedAsset.filename}</div>
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="rounded bg-white px-2 py-0.5 text-[10px] text-slate-600 ring-1 ring-emerald-200/70">
                  方向：{selectedAsset.direction_tag || '未分类'}
                </span>
                <select
                  value={selectedAsset.screening_status ?? 'exploring'}
                  onChange={(e) =>
                    void onUpdateAssetMeta(selectedAsset.asset_id, {
                      screening_status: e.target.value as 'exploring' | 'kept' | 'eliminated',
                    })
                  }
                  className="rounded bg-white px-1.5 py-0.5 text-[10px] font-medium text-slate-700 ring-1 ring-emerald-200/70"
                >
                  {(['exploring', 'kept', 'eliminated'] as const).map((st) => (
                    <option key={st} value={st}>
                      {SCREENING_STATUS_LABELS[st]}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          ) : (
            <p className="mt-1 text-[11px] text-slate-500">
              {selectedAssetsCount > 1
                ? `已框选 ${selectedAssetsCount} 个方案进行横向对比`
                : '在画布中点击任意方案图即可聚焦查看对应分析'}
            </p>
          )}
        </div>

        {/* Card 2 (Rose tint): 专业问题分析 */}
        <div className="rounded-lg border border-rose-200/80 bg-rose-50/60 p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-rose-950">
              专业问题分析 ({scopedIssues.length})
            </span>
            {activeIssue && (
              <button
                type="button"
                onClick={() => onOpenFullDrawer(activeIssue.issue_id)}
                className="text-[10px] font-medium text-rose-700 underline hover:text-rose-900"
              >
                展开详情
              </button>
            )}
          </div>

          {scopedIssues.length === 0 ? (
            <p className="mt-1.5 text-[11px] text-slate-500">
              暂无分析结果，点击上方「启动分析」运行四专业协同视觉评审。
            </p>
          ) : (
            <div className="mt-2 space-y-1.5">
              {scopedIssues.slice(0, 4).map((issue) => {
                const isSelected = activeIssue?.issue_id === issue.issue_id;
                const roleMeta = SPECIALIST_AGENTS[issue.agent_role];
                return (
                  <button
                    key={issue.issue_id}
                    type="button"
                    onClick={() => {
                      setActiveIssueId(issue.issue_id);
                      onSelectIssueSpotlight(issue);
                    }}
                    className={`w-full rounded-md p-2 text-left transition ${
                      isSelected
                        ? 'bg-white ring-1 ring-rose-400 shadow-xs'
                        : 'bg-white/70 hover:bg-white'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="flex items-center gap-1 font-semibold text-slate-900">
                        <span
                          className="h-2 w-2 rounded-full"
                          style={{ backgroundColor: roleMeta.badgeColor }}
                        />
                        {issue.finding_kind === 'value' ? '✨ ' : ''}
                        {issue.design_object}
                      </span>
                      <span className="text-[10px] text-slate-400">
                        {
                          DECISION_STATUS_LABELS[
                            decisionsMap[issue.issue_id]?.decision_status ?? 'pending'
                          ]
                        }
                      </span>
                    </div>
                    <p className="mt-0.5 line-clamp-2 text-[11px] text-slate-600">
                      {issue.description}
                    </p>
                  </button>
                );
              })}
              {scopedIssues.length > 4 && (
                <div className="text-center text-[10px] text-rose-700">
                  还有 {scopedIssues.length - 4} 条意见，可前往「协同评审」查看全部
                </div>
              )}
            </div>
          )}
        </div>

        {/* Card 3 (Sky tint): 相关评审反馈 */}
        <div className="rounded-lg border border-sky-200/80 bg-sky-50/60 p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-sky-950">
              相关评审反馈 ({scopedFeedbacks.length})
            </span>
            <button
              type="button"
              onClick={() => setShowFeedbackInput((prev) => !prev)}
              className="text-[10px] font-medium text-sky-700 underline hover:text-sky-900"
            >
              {showFeedbackInput ? '收起' : '+ 录入反馈'}
            </button>
          </div>

          {showFeedbackInput && (
            <form onSubmit={handleSubmitFeedback} className="mt-2 space-y-1.5">
              <div className="flex gap-1">
                {(['client', 'team', 'personal', 'professional'] as FeedbackTier[]).map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setFbTier(t)}
                    className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                      fbTier === t ? 'bg-sky-700 text-white' : 'bg-white text-slate-600'
                    }`}
                  >
                    {FEEDBACK_TIER_META[t].label.slice(0, 2)}
                  </button>
                ))}
              </div>
              <div className="flex gap-1.5">
                <input
                  type="text"
                  value={fbContent}
                  onChange={(e) => setFbContent(e.target.value)}
                  placeholder="输入客户/团队真实意见..."
                  className="flex-1 rounded border border-sky-200 bg-white px-2 py-1 text-[11px]"
                />
                <button
                  type="submit"
                  className="rounded bg-sky-700 px-2 py-1 text-[10px] font-medium text-white"
                >
                  保存
                </button>
              </div>
            </form>
          )}

          {scopedFeedbacks.length === 0 ? (
            <p className="mt-1.5 text-[11px] text-slate-500">
              暂无团队/客户反馈，可点击右上角「+ 录入反馈」。
            </p>
          ) : (
            <ul className="mt-1.5 space-y-1.5">
              {scopedFeedbacks.map((fb) => (
                <li key={fb.feedback_id} className="rounded bg-white/80 px-2 py-1.5 text-[11px]">
                  <span className="font-semibold text-sky-900">
                    [{FEEDBACK_TIER_META[fb.tier].label}]
                  </span>{' '}
                  <span className="text-slate-700">{fb.content}</span>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* Card 4 (Amber tint): 判断与设计行动 */}
        <div className="rounded-lg border border-amber-200/80 bg-amber-50/70 p-3">
          <div className="font-semibold text-amber-950">判断与设计行动</div>
          {activeIssue ? (
            <div className="mt-2 space-y-2">
              <div className="grid grid-cols-4 gap-1">
                {(['accepted', 'modified', 'deferred', 'rejected'] as DecisionStatus[]).map(
                  (st) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => setDecisionStatus(st)}
                      className={`rounded py-1 text-[10px] font-medium transition ${
                        decisionStatus === st
                          ? 'bg-amber-700 text-white'
                          : 'bg-white text-slate-700 ring-1 ring-amber-200'
                      }`}
                    >
                      {DECISION_STATUS_LABELS[st].replace('后采纳', '')}
                    </button>
                  )
                )}
              </div>
              <input
                type="text"
                value={decisionNote}
                onChange={(e) => setDecisionNote(e.target.value)}
                placeholder="记录本次取舍理由或修改方向..."
                className="w-full rounded border border-amber-200 bg-white px-2.5 py-1.5 text-[11px] focus:border-amber-600 focus:outline-none"
              />
              <label className="flex cursor-pointer items-center gap-1.5 text-[10px] text-amber-900">
                <input
                  type="checkbox"
                  checked={createTask}
                  onChange={(e) => setCreateTask(e.target.checked)}
                  className="h-3 w-3 rounded accent-emerald-700"
                />
                <span>同步转为「迭代记录」修改任务</span>
              </label>
            </div>
          ) : (
            <p className="mt-1 text-[11px] text-slate-500">
              选中上方任意专业分析条目后，即可在此确认保留/调整并记录理由。
            </p>
          )}
        </div>
      </div>

      {/* Bottom Primary Green Action Button matching wireframe */}
      <button
        type="button"
        disabled={!activeIssue || savingDecision}
        onClick={() => void handleQuickDecisionSubmit()}
        className="mt-3 w-full rounded-lg bg-emerald-700 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-emerald-800 disabled:opacity-40"
      >
        {savingDecision ? '保存判断中...' : '确认判断并记录理由'}
      </button>
    </aside>
  );
}
