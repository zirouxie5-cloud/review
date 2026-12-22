'use client';

import { useState } from 'react';
import { HumanDecisionForm } from '@/app/_components/HumanDecisionForm';
import { SPECIALIST_AGENTS } from '@/lib/ai/agent-configs';
import {
  DECISION_STATUS_LABELS,
  type ConsolidatedIssue,
  type HumanDecision,
} from '@/lib/types/review';

interface ConsolidationPanelProps {
  projectId: string;
  items: ConsolidatedIssue[];
  decisionsMap?: Record<string, HumanDecision>;
  running: boolean;
  onSaveDecision?: (
    decision: HumanDecision,
    options?: { createTask?: boolean; targetLocation?: string; rationale?: string }
  ) => Promise<void>;
}

export function ConsolidationPanel({
  projectId,
  items,
  decisionsMap = {},
  running,
  onSaveDecision,
}: ConsolidationPanelProps) {
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});

  function toggleExpand(id: string) {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  }

  if (running) {
    return (
      <div className="py-10 text-center text-sm text-slate-500">
        主协调 Agent 正在整合重复项、关联跨专业问题并保留专业分歧，请稍候...
      </div>
    );
  }

  if (items.length === 0) {
    return (
      <div className="py-10 text-center text-sm text-slate-500">
        尚未生成主协调整合清单。点击上方「3. 主协调整合」汇总全部意见与分歧。
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {items.map((item) => {
        const decision = decisionsMap[item.consolidated_id];
        const status = decision?.decision_status ?? item.decision_status;
        const expanded = Boolean(expandedIds[item.consolidated_id]);

        return (
          <article
            key={item.consolidated_id}
            className="rounded-lg border border-slate-200 bg-white px-4 py-3 shadow-xs"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="font-mono text-[11px] font-semibold text-slate-400">
                  {item.consolidated_id}
                </span>
                {item.related_agents.map((role) => {
                  const meta = SPECIALIST_AGENTS[role];
                  return (
                    <span
                      key={role}
                      className="rounded px-1.5 py-0.5 text-[10px] font-medium text-white"
                      style={{ backgroundColor: meta.badgeColor }}
                    >
                      {meta.shortLabel}
                    </span>
                  );
                })}
                {item.disagreements.length > 0 && (
                  <span className="rounded bg-rose-100 px-1.5 py-0.5 text-[10px] font-medium text-rose-800">
                    含分歧 ({item.disagreements.length})
                  </span>
                )}
              </div>

              <div className="flex items-center gap-1.5">
                <span className="rounded bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-800 ring-1 ring-amber-200">
                  {item.priority_recommendation}
                </span>
                <span className="rounded bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700">
                  {DECISION_STATUS_LABELS[status]}
                </span>
                <button
                  type="button"
                  onClick={() => toggleExpand(item.consolidated_id)}
                  className="rounded border border-slate-200 px-2 py-0.5 text-[11px] text-slate-600 hover:bg-slate-50"
                >
                  {expanded ? '收起' : '展开详解与确认'}
                </button>
              </div>
            </div>

            <p className="mt-2 text-sm font-medium leading-relaxed text-slate-900">
              {item.summary}
            </p>

            {expanded && (
              <div className="mt-3 space-y-3 border-t border-slate-100 pt-3">
                {/* Side-by-side agreements vs disagreements */}
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="rounded-lg border border-emerald-100 bg-emerald-50/50 p-3 text-xs">
                    <div className="font-semibold text-emerald-900">
                      专业共识 ({item.agreements.length})
                    </div>
                    {item.agreements.length === 0 ? (
                      <p className="mt-1 text-slate-500">暂无显式共识要点</p>
                    ) : (
                      <ul className="mt-1.5 list-disc space-y-1 pl-4 text-emerald-950">
                        {item.agreements.map((a, i) => (
                          <li key={i}>{a}</li>
                        ))}
                      </ul>
                    )}
                  </div>

                  <div className="rounded-lg border border-rose-100 bg-rose-50/50 p-3 text-xs">
                    <div className="font-semibold text-rose-900">
                      专业分歧与冲突 ({item.disagreements.length})
                    </div>
                    {item.disagreements.length === 0 ? (
                      <p className="mt-1 text-slate-500">各方判断无显著冲突</p>
                    ) : (
                      <ul className="mt-1.5 list-disc space-y-1 pl-4 text-rose-950">
                        {item.disagreements.map((d, i) => (
                          <li key={i}>{d}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
                  <div>
                    来源问题：
                    {item.source_issue_ids.map((id) => (
                      <span
                        key={id}
                        className="ml-1 inline-block rounded bg-slate-100 px-1.5 py-0.5 font-mono text-slate-700"
                      >
                        {id}
                      </span>
                    ))}
                  </div>
                  {item.evidence.length > 0 && (
                    <div>依据：{item.evidence.join('；')}</div>
                  )}
                </div>

                {onSaveDecision && (
                  <HumanDecisionForm
                    targetId={item.consolidated_id}
                    projectId={projectId}
                    targetType="consolidated_issue"
                    originalDescription={item.summary}
                    existingDecision={decision}
                    onSave={(d, opts) =>
                      onSaveDecision(d, {
                        createTask: opts?.createTask,
                        targetLocation: item.consolidated_id,
                        rationale: item.summary,
                      })
                    }
                  />
                )}
              </div>
            )}
          </article>
        );
      })}
    </div>
  );
}
