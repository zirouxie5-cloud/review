'use client';

import { use, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { SPECIALIST_AGENTS } from '@/lib/ai/agent-configs';
import {
  evaluateDataCompleteness,
  getProject,
  listProjectAgentIssues,
  listProjectAssets,
  listProjectConsolidatedIssues,
  listProjectCriteria,
  listProjectCrossExaminations,
  listProjectHumanDecisions,
  listProjectIterationTasks,
  listProjectTierFeedbacks,
} from '@/lib/storage/repositories';
import {
  CRITERION_PRIORITY_LABELS,
  CRITERION_SOURCE_LABELS,
  DECISION_STATUS_LABELS,
  FEEDBACK_TIER_META,
  ITERATION_TASK_STATUS_LABELS,
  type AgentIssue,
  type ConsolidatedIssue,
  type CrossExamination,
  type DecisionStatus,
  type HumanDecision,
  type IterationTask,
  type Project,
  type ProjectAsset,
  type ProjectCriterion,
  type TierFeedback,
} from '@/lib/types/review';

function getDecisionBadgeStyle(status: DecisionStatus): string {
  switch (status) {
    case 'accepted':
      return 'bg-emerald-100 text-emerald-800';
    case 'modified':
      return 'bg-blue-100 text-blue-800';
    case 'rejected':
      return 'bg-rose-100 text-rose-800';
    case 'deferred':
      return 'bg-amber-100 text-amber-800';
    default:
      return 'bg-slate-100 text-slate-600';
  }
}

export default function ProjectReportPage({
  params,
}: {
  params: Promise<{ projectId: string }>;
}) {
  const { projectId } = use(params);

  const [project, setProject] = useState<Project | null>(null);
  const [assets, setAssets] = useState<ProjectAsset[]>([]);
  const [issues, setIssues] = useState<AgentIssue[]>([]);
  const [crossExams, setCrossExams] = useState<CrossExamination[]>([]);
  const [consolidated, setConsolidated] = useState<ConsolidatedIssue[]>([]);
  const [decisionsMap, setDecisionsMap] = useState<Record<string, HumanDecision>>({});
  const [criteria, setCriteria] = useState<ProjectCriterion[]>([]);
  const [tierFeedbacks, setTierFeedbacks] = useState<TierFeedback[]>([]);
  const [iterationTasks, setIterationTasks] = useState<IterationTask[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    void (async () => {
      setLoading(true);
      try {
        const [
          proj,
          assetList,
          issueList,
          crossList,
          consolidatedList,
          decisionList,
          criteriaList,
          feedbackList,
          taskList,
        ] = await Promise.all([
          getProject(projectId),
          listProjectAssets(projectId),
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
        setIssues(issueList);
        setCrossExams(crossList);
        setConsolidated(consolidatedList);
        setCriteria(criteriaList);
        setTierFeedbacks(feedbackList);
        setIterationTasks(taskList);

        const map: Record<string, HumanDecision> = {};
        for (const d of decisionList) {
          map[d.target_id] = d;
        }
        setDecisionsMap(map);
      } finally {
        setLoading(false);
      }
    })();
  }, [projectId]);

  const completeness = useMemo(
    () => (project ? evaluateDataCompleteness(project, assets) : null),
    [project, assets]
  );

  const stats = useMemo(() => {
    const counts: Record<DecisionStatus, number> = {
      accepted: 0,
      modified: 0,
      rejected: 0,
      deferred: 0,
      pending: 0,
    };

    const items = consolidated.length > 0 ? consolidated.map((c) => c.consolidated_id) : issues.map((i) => i.issue_id);
    for (const id of items) {
      const status = decisionsMap[id]?.decision_status ?? 'pending';
      counts[status] += 1;
    }
    return { total: items.length, counts };
  }, [consolidated, issues, decisionsMap]);

  if (loading) {
    return (
      <main className="mx-auto max-w-5xl px-4 py-12 text-center text-sm text-slate-500">
        正在从本地 IndexedDB 生成评审报告...
      </main>
    );
  }

  if (!project || !completeness) {
    return (
      <main className="mx-auto max-w-4xl px-4 py-12 text-center">
        <p className="text-base font-medium text-slate-800">未找到该项目</p>
        <Link href="/" className="mt-4 inline-block rounded-lg bg-slate-900 px-4 py-2 text-sm text-white">
          返回项目列表
        </Link>
      </main>
    );
  }

  return (
    <main className="mx-auto max-w-5xl px-4 py-8 sm:px-6">
      {/* Action bar (hidden when printing) */}
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3 print:hidden">
        <div className="flex items-center gap-2 text-xs text-slate-500">
          <Link href="/" className="hover:text-slate-800">
            项目列表
          </Link>
          <span>/</span>
          <Link href={`/projects/${project.project_id}/review`} className="hover:text-slate-800">
            协同评审工作台
          </Link>
          <span>/</span>
          <span className="font-medium text-slate-700">评审结果报告</span>
        </div>

        <div className="flex items-center gap-2">
          <Link
            href={`/projects/${project.project_id}/review`}
            className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            ← 返回评审工作台
          </Link>
          <button
            type="button"
            onClick={() => window.print()}
            className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800"
          >
            打印 / 导出 PDF
          </button>
        </div>
      </div>

      {/* Report Document */}
      <div className="space-y-6 rounded-xl border border-slate-200 bg-white p-8 shadow-sm print:border-0 print:p-0 print:shadow-none">
        {/* Header */}
        <header className="border-b border-slate-200 pb-5">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <span className="text-xs font-medium uppercase tracking-wide text-slate-400">
                AI 多专家协同设计评审报告 · A-13
              </span>
              <h1 className="mt-1 text-2xl font-bold text-slate-900">{project.name}</h1>
              <p className="mt-2 text-sm text-slate-600">{project.brief}</p>
            </div>
            <div className="text-right text-xs text-slate-500">
              <div className="font-mono">{project.project_id}</div>
              <div className="mt-1">生成时间：{new Date().toLocaleString('zh-CN')}</div>
              <div className="mt-1">设计图资料：{assets.length} 张</div>
            </div>
          </div>

          <div className="mt-4 rounded-lg bg-slate-50 px-4 py-2.5 text-xs text-slate-700">
            <strong>资料完整性声明：</strong>
            {completeness.limitationSummary}
          </div>
        </header>

        {/* Decision KPI Summary */}
        <section className="grid grid-cols-2 gap-3 sm:grid-cols-5">
          {(
            [
              ['accepted', '已采纳', 'text-emerald-700 bg-emerald-50'],
              ['modified', '修改后采纳', 'text-blue-700 bg-blue-50'],
              ['rejected', '已驳回', 'text-rose-700 bg-rose-50'],
              ['deferred', '暂缓', 'text-amber-700 bg-amber-50'],
              ['pending', '待确认', 'text-slate-700 bg-slate-100'],
            ] as const
          ).map(([key, label, style]) => (
            <div key={key} className={`rounded-lg p-3 text-center ${style}`}>
              <div className="text-xl font-bold">{stats.counts[key]}</div>
              <div className="mt-0.5 text-xs font-medium">{label}</div>
            </div>
          ))}
        </section>

        {/* Consolidated Issues & Human Decisions */}
        {consolidated.length > 0 && (
          <section className="space-y-3">
            <h2 className="text-base font-semibold text-slate-900">
              一、主协调整合评审结论（{consolidated.length} 条）
            </h2>
            {consolidated.map((item) => {
              const decision = decisionsMap[item.consolidated_id];
              const status = decision?.decision_status ?? item.decision_status;

              return (
                <article
                  key={item.consolidated_id}
                  className="rounded-lg border border-slate-200 p-4 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono font-semibold text-slate-500">
                        {item.consolidated_id}
                      </span>
                      {item.related_agents.map((role) => (
                        <span
                          key={role}
                          className="rounded px-1.5 py-0.5 text-[10px] font-semibold text-white"
                          style={{ backgroundColor: SPECIALIST_AGENTS[role].badgeColor }}
                        >
                          {SPECIALIST_AGENTS[role].shortLabel}
                        </span>
                      ))}
                      <span className="rounded bg-amber-50 px-2 py-0.5 text-[10px] text-amber-800">
                        {item.priority_recommendation}
                      </span>
                    </div>
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${getDecisionBadgeStyle(status)}`}
                    >
                      {DECISION_STATUS_LABELS[status]}
                    </span>
                  </div>

                  <p className="mt-2.5 text-sm font-medium text-slate-900">
                    AI 整合原文：{item.summary}
                  </p>

                  {decision?.decision_status === 'modified' && decision.modified_description && (
                    <div className="mt-2 rounded bg-blue-50 p-2.5 text-blue-950">
                      <strong>人工修订版本：</strong>
                      {decision.modified_description}
                    </div>
                  )}

                  {item.disagreements.length > 0 && (
                    <div className="mt-2 rounded bg-rose-50/70 p-2.5 text-rose-900">
                      <strong>保留的专业分歧：</strong>
                      {item.disagreements.join('；')}
                    </div>
                  )}

                  {decision && (
                    <div className="mt-2 flex flex-wrap gap-4 border-t border-slate-100 pt-2 text-[11px] text-slate-500">
                      <span>评审人：{decision.reviewer}</span>
                      <span>确认时间：{new Date(decision.decided_at).toLocaleString('zh-CN')}</span>
                      {decision.decision_note && <span>决策备注：{decision.decision_note}</span>}
                    </div>
                  )}
                </article>
              );
            })}
          </section>
        )}

        {/* Specialist Issues & Human Decisions */}
        <section className="space-y-3">
          <h2 className="text-base font-semibold text-slate-900">
            {consolidated.length > 0 ? '二、' : '一、'}各专业原始意见与人工确认明细（{issues.length} 条）
          </h2>
          {issues.length === 0 ? (
            <p className="text-xs text-slate-500">暂无专业评审意见记录。</p>
          ) : (
            issues.map((issue) => {
              const meta = SPECIALIST_AGENTS[issue.agent_role];
              const decision = decisionsMap[issue.issue_id];
              const status = decision?.decision_status ?? 'pending';

              return (
                <article
                  key={issue.issue_id}
                  className="rounded-lg border border-slate-200 p-4 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className="rounded px-2 py-0.5 text-[10px] font-semibold text-white"
                        style={{ backgroundColor: meta.badgeColor }}
                      >
                        {meta.name}
                      </span>
                      <span className="font-mono text-slate-400">{issue.issue_id}</span>
                      <span className="text-sm font-semibold text-slate-900">
                        {issue.design_object}
                      </span>
                    </div>
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${getDecisionBadgeStyle(status)}`}
                    >
                      {DECISION_STATUS_LABELS[status]}
                    </span>
                  </div>

                  <p className="mt-2 text-slate-800">
                    <strong>AI 原始意见：</strong>
                    {issue.description}
                  </p>
                  {issue.suggestion && (
                    <p className="mt-1 text-slate-600">
                      <strong>AI 原始建议：</strong>
                      {issue.suggestion}
                    </p>
                  )}

                  {decision?.decision_status === 'modified' && (
                    <div className="mt-2 space-y-1 rounded bg-blue-50 p-2.5 text-blue-950">
                      {decision.modified_description && (
                        <div>
                          <strong>人工修订描述：</strong>
                          {decision.modified_description}
                        </div>
                      )}
                      {decision.modified_suggestion && (
                        <div>
                          <strong>人工修订建议：</strong>
                          {decision.modified_suggestion}
                        </div>
                      )}
                    </div>
                  )}

                  {decision && (
                    <div className="mt-2 flex flex-wrap gap-4 border-t border-slate-100 pt-2 text-[11px] text-slate-500">
                      <span>评审人：{decision.reviewer}</span>
                      <span>确认时间：{new Date(decision.decided_at).toLocaleString('zh-CN')}</span>
                      {decision.decision_note && <span>备注：{decision.decision_note}</span>}
                    </div>
                  )}
                </article>
              );
            })
          )}
        </section>

        {/* Dynamic Project Criteria & Cross-Tier Feedback */}
        {criteria.length > 0 && (
          <section className="space-y-2 border-t border-slate-200 pt-5">
            <h2 className="text-base font-semibold text-slate-900">
              动态项目判断标准（已启用 {criteria.filter((c) => c.confirmed).length} / {criteria.length} 条）
            </h2>
            <div className="space-y-1.5">
              {criteria.map((c) => (
                <div
                  key={c.criterion_id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-100 bg-slate-50 px-3 py-2 text-xs"
                >
                  <div>
                    <strong className="text-slate-900">{c.dimension}：</strong>
                    <span className="text-slate-700">{c.description}</span>
                  </div>
                  <div className="flex items-center gap-1.5 text-[10px]">
                    <span className="rounded bg-white px-2 py-0.5 text-slate-600 ring-1 ring-slate-200">
                      {CRITERION_SOURCE_LABELS[c.source_type]} · {c.source_detail}
                    </span>
                    <span className="rounded bg-amber-100 px-2 py-0.5 font-semibold text-amber-800">
                      {CRITERION_PRIORITY_LABELS[c.priority]}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}

        {tierFeedbacks.length > 0 && (
          <section className="space-y-2 border-t border-slate-200 pt-5">
            <h2 className="text-base font-semibold text-slate-900">
              跨层级真实评审反馈（{tierFeedbacks.length} 条）
            </h2>
            <div className="space-y-1.5">
              {tierFeedbacks.map((fb) => {
                const meta = FEEDBACK_TIER_META[fb.tier];
                return (
                  <div
                    key={fb.feedback_id}
                    className="rounded-lg border border-slate-100 bg-slate-50 p-3 text-xs"
                  >
                    <span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${meta.bgClass} ${meta.textClass}`}>
                      {meta.label}
                    </span>
                    <span className="ml-2 font-medium text-slate-700">{fb.author}</span>
                    <p className="mt-1 text-slate-800">{fb.content}</p>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {iterationTasks.length > 0 && (
          <section className="space-y-2 border-t border-slate-200 pt-5">
            <h2 className="text-base font-semibold text-slate-900">
              持续迭代任务与版本验证记录（{iterationTasks.length} 条）
            </h2>
            <div className="space-y-2">
              {iterationTasks.map((task) => (
                <div
                  key={task.task_id}
                  className="rounded-lg border border-slate-200 p-3 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-900">{task.target_location}</span>
                    <span className="rounded bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-700">
                      {ITERATION_TASK_STATUS_LABELS[task.status]}
                    </span>
                  </div>
                  <div className="mt-1 text-slate-700">修改目标：{task.goal}</div>
                  {task.verification_result && (
                    <div className="mt-1.5 rounded bg-emerald-50 p-2 text-emerald-900">
                      复查结果（{task.verification_result.resolved ? '已改善' : '需继续调整'}）：
                      {task.verification_result.summary}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Cross-Examination Traceability */}
        {crossExams.length > 0 && (
          <section className="space-y-2 border-t border-slate-200 pt-5">
            <h2 className="text-base font-semibold text-slate-900">
              跨专业交叉质疑溯源 · Round 1（{crossExams.length} 条）
            </h2>
            <div className="space-y-2">
              {crossExams.map((ce) => (
                <div
                  key={ce.cross_id}
                  className="rounded-lg border border-slate-100 bg-slate-50 p-3 text-xs"
                >
                  <div className="font-medium text-slate-800">
                    {SPECIALIST_AGENTS[ce.initiating_agent].name} →{' '}
                    {SPECIALIST_AGENTS[ce.responding_agent].name}（Round {ce.round}）
                  </div>
                  <div className="mt-1 text-slate-600">问：{ce.question}</div>
                  <div className="mt-1 text-slate-800">答：{ce.response}</div>
                </div>
              ))}
            </div>
          </section>
        )}
      </div>
    </main>
  );
}
