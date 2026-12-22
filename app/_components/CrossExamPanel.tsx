'use client';

import { useState } from 'react';
import { SPECIALIST_AGENTS } from '@/lib/ai/agent-configs';
import type { CrossExamination, CrossExamStance } from '@/lib/types/review';

const STANCE_META: Record<CrossExamStance, { label: string; className: string }> = {
  agree: { label: '认同', className: 'bg-emerald-100 text-emerald-800' },
  partially_agree: { label: '部分认同', className: 'bg-sky-100 text-sky-800' },
  disagree: { label: '不认同（冲突）', className: 'bg-rose-100 text-rose-800' },
  insufficient_data: { label: '资料不足', className: 'bg-amber-100 text-amber-800' },
};

function firstSentence(text: string, maxLen = 64): string {
  const s = text.split(/[。！？\n]/)[0]?.trim() || text.trim();
  return s.length <= maxLen ? s : `${s.slice(0, maxLen)}…`;
}

interface CrossExamPanelProps {
  items: CrossExamination[];
  crossExamLocked: boolean;
  running: boolean;
}

export function CrossExamPanel({ items, crossExamLocked, running }: CrossExamPanelProps) {
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});

  function toggleExpand(id: string) {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  }

  if (running) {
    return (
      <div className="py-10 text-center text-sm text-slate-500">
        主协调 Agent 正在组织一轮跨专业交叉质疑（Round 1），请稍候...
      </div>
    );
  }

  if (items.length === 0) {
    return (
      <div className="py-10 text-center text-sm text-slate-500">
        {crossExamLocked
          ? '本轮交叉质疑已完成（Round 1），当前无需要跨专业质疑的冲突或关联问题。'
          : '尚未发起交叉质疑。第一轮分析完成后，点击上方「2. 一轮交叉质疑」触发。'}
      </div>
    );
  }

  return (
    <div className="space-y-2.5">
      {items.map((item) => {
        const initiator = SPECIALIST_AGENTS[item.initiating_agent];
        const responder = SPECIALIST_AGENTS[item.responding_agent];
        const stance = STANCE_META[item.stance];
        const expanded = Boolean(expandedIds[item.cross_id]);

        return (
          <article
            key={item.cross_id}
            className="rounded-lg border border-slate-200 bg-white px-4 py-3 shadow-xs"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                <span
                  className="rounded px-1.5 py-0.5 text-[11px] font-semibold text-white"
                  style={{ backgroundColor: initiator.badgeColor }}
                >
                  {initiator.shortLabel}
                </span>
                <span className="text-slate-400">→</span>
                <span
                  className="rounded px-1.5 py-0.5 text-[11px] font-semibold text-white"
                  style={{ backgroundColor: responder.badgeColor }}
                >
                  {responder.shortLabel}
                </span>
                <span className="ml-1 font-medium text-slate-900">
                  {firstSentence(item.question, 42)}
                </span>
              </div>

              <div className="flex items-center gap-1.5">
                <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-500">
                  R{item.round}
                </span>
                <span className={`rounded px-2 py-0.5 text-[11px] font-medium ${stance.className}`}>
                  {stance.label}
                </span>
                <button
                  type="button"
                  onClick={() => toggleExpand(item.cross_id)}
                  className="rounded border border-slate-200 px-2 py-0.5 text-[11px] text-slate-600 hover:bg-slate-50"
                >
                  {expanded ? '收起' : '展开详解'}
                </button>
              </div>
            </div>

            <p className="mt-1.5 text-xs text-slate-600">
              <span className="font-medium text-slate-800">核心回应：</span>
              {firstSentence(item.response, 78)}
            </p>

            {expanded && (
              <div className="mt-2.5 space-y-2 border-t border-slate-100 pt-2.5 text-xs">
                <div className="rounded bg-slate-50 p-2.5 text-slate-700">
                  <span className="font-semibold text-slate-900">完整质疑：</span>
                  {item.question}
                </div>
                <div className="leading-relaxed text-slate-800">
                  <span className="font-semibold text-slate-900">完整回应：</span>
                  {item.response}
                </div>
                {item.evidence.length > 0 && (
                  <div className="text-[11px] text-slate-500">
                    依据：{item.evidence.join('；')}
                  </div>
                )}
              </div>
            )}
          </article>
        );
      })}
    </div>
  );
}
