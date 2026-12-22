'use client';

import { useEffect, useState } from 'react';
import {
  DECISION_STATUS_LABELS,
  type DecisionStatus,
  type HumanDecision,
} from '@/lib/types/review';

const ACTIONABLE_STATUSES: DecisionStatus[] = [
  'accepted',
  'modified',
  'rejected',
  'deferred',
];

interface HumanDecisionFormProps {
  targetId: string;
  projectId: string;
  targetType: 'agent_issue' | 'consolidated_issue';
  originalDescription: string;
  originalSuggestion?: string;
  existingDecision?: HumanDecision;
  onSave: (decision: HumanDecision, options?: { createTask?: boolean }) => Promise<void>;
}

export function HumanDecisionForm({
  targetId,
  projectId,
  targetType,
  originalDescription,
  originalSuggestion = '',
  existingDecision,
  onSave,
}: HumanDecisionFormProps) {
  const [status, setStatus] = useState<DecisionStatus>(
    existingDecision?.decision_status ?? 'pending'
  );
  const [reviewer, setReviewer] = useState(existingDecision?.reviewer ?? '评审负责人');
  const [note, setNote] = useState(existingDecision?.decision_note ?? '');
  const [modifiedDescription, setModifiedDescription] = useState(
    existingDecision?.modified_description ?? originalDescription
  );
  const [modifiedSuggestion, setModifiedSuggestion] = useState(
    existingDecision?.modified_suggestion ?? originalSuggestion
  );
  const [createTask, setCreateTask] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setStatus(existingDecision?.decision_status ?? 'pending');
    setReviewer(existingDecision?.reviewer ?? '评审负责人');
    setNote(existingDecision?.decision_note ?? '');
    setModifiedDescription(existingDecision?.modified_description ?? originalDescription);
    setModifiedSuggestion(existingDecision?.modified_suggestion ?? originalSuggestion);
    setCreateTask(false);
  }, [targetId, existingDecision, originalDescription, originalSuggestion]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const decision: HumanDecision = {
        target_id: targetId,
        project_id: projectId,
        target_type: targetType,
        decision_status: status,
        reviewer: reviewer.trim() || '评审负责人',
        decision_note: note.trim(),
        modified_description: status === 'modified' ? modifiedDescription.trim() : undefined,
        modified_suggestion: status === 'modified' ? modifiedSuggestion.trim() : undefined,
        decided_at: new Date().toISOString(),
      };
      await onSave(decision, { createTask });
    } finally {
      setSaving(false);
    }
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="space-y-3 rounded-lg border border-slate-200 bg-slate-50/80 p-3 text-xs"
    >
      <div className="flex items-center justify-between">
        <span className="font-semibold text-slate-900">人工确认决策 (A-12)</span>
        {existingDecision && (
          <span className="text-[10px] text-slate-400">
            上次确认：{new Date(existingDecision.decided_at).toLocaleString('zh-CN')}
          </span>
        )}
      </div>

      {/* Status buttons */}
      <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
        {ACTIONABLE_STATUSES.map((s) => {
          const active = status === s;
          return (
            <button
              key={s}
              type="button"
              onClick={() => setStatus(s)}
              className={`rounded-md px-2 py-1.5 text-[11px] font-medium transition ${
                active
                  ? s === 'rejected'
                    ? 'bg-rose-600 text-white'
                    : s === 'accepted'
                      ? 'bg-emerald-600 text-white'
                      : s === 'modified'
                        ? 'bg-blue-600 text-white'
                        : 'bg-amber-600 text-white'
                  : 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-100'
              }`}
            >
              {DECISION_STATUS_LABELS[s]}
            </button>
          );
        })}
      </div>

      {status === 'modified' && (
        <div className="space-y-2 rounded-md border border-blue-200 bg-blue-50/40 p-2.5">
          <div className="text-[11px] font-medium text-blue-900">
            人工修订内容（AI 原始意见将只读保留，不被覆盖）
          </div>
          <div>
            <label className="block text-[11px] text-slate-600">修订后问题描述</label>
            <textarea
              rows={2}
              value={modifiedDescription}
              onChange={(e) => setModifiedDescription(e.target.value)}
              className="mt-1 w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs focus:border-slate-900 focus:outline-none"
            />
          </div>
          {originalSuggestion !== undefined && (
            <div>
              <label className="block text-[11px] text-slate-600">修订后建议方案</label>
              <textarea
                rows={2}
                value={modifiedSuggestion}
                onChange={(e) => setModifiedSuggestion(e.target.value)}
                className="mt-1 w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs focus:border-slate-900 focus:outline-none"
              />
            </div>
          )}
        </div>
      )}

      <div className="grid gap-2 sm:grid-cols-3">
        <div>
          <label className="block text-[11px] text-slate-600">评审人</label>
          <input
            type="text"
            value={reviewer}
            onChange={(e) => setReviewer(e.target.value)}
            className="mt-1 w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs focus:border-slate-900 focus:outline-none"
          />
        </div>
        <div className="sm:col-span-2">
          <label className="block text-[11px] text-slate-600">决策说明 / 备注</label>
          <input
            type="text"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="记录采纳依据、驳回原因或后续跟进说明..."
            className="mt-1 w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs focus:border-slate-900 focus:outline-none"
          />
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-slate-600">
          <input
            type="checkbox"
            checked={createTask}
            onChange={(e) => setCreateTask(e.target.checked)}
            className="h-3.5 w-3.5 rounded accent-blue-600"
          />
          <span>同时转为「迭代修改任务」跟踪 V1→V2 验证</span>
        </label>
        <button
          type="submit"
          disabled={saving || status === 'pending'}
          className="rounded-md bg-slate-900 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-40"
        >
          {saving ? '保存中...' : '保存人工确认'}
        </button>
      </div>
    </form>
  );
}
