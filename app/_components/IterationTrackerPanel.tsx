'use client';

import { useEffect, useState } from 'react';
import {
  ITERATION_JUDGMENT_LABELS,
  ITERATION_JUDGMENT_OPTIONS,
  VERIFICATION_CHECK_STATUS_META,
  type IterationFinalJudgment,
  type IterationTask,
  type IterationTaskStatus,
  type ProjectAsset,
} from '@/lib/types/review';

const JUDGMENT_PILL_STYLE: Record<
  IterationFinalJudgment,
  { active: string; idle: string; mappedStatus: IterationTaskStatus }
> = {
  approved: {
    active: 'border-emerald-600 bg-emerald-700 text-white shadow-xs',
    idle: 'border-emerald-300 bg-emerald-50/70 text-emerald-800 hover:bg-emerald-100',
    mappedStatus: 'confirmed',
  },
  partially_resolved: {
    active: 'border-amber-600 bg-amber-600 text-white shadow-xs',
    idle: 'border-amber-300 bg-amber-50/70 text-amber-800 hover:bg-amber-100',
    mappedStatus: 'pending_verify',
  },
  continue_revising: {
    active: 'border-rose-600 bg-rose-600 text-white shadow-xs',
    idle: 'border-rose-300 bg-rose-50/70 text-rose-800 hover:bg-rose-100',
    mappedStatus: 'todo',
  },
  needs_pro_verify: {
    active: 'border-slate-800 bg-slate-800 text-white shadow-xs',
    idle: 'border-slate-300 bg-slate-100 text-slate-700 hover:bg-slate-200',
    mappedStatus: 'pending_verify',
  },
};

interface IterationTrackerPanelProps {
  assets: ProjectAsset[];
  tasks: IterationTask[];
  selectedBaseAssetId?: string;
  verifyingTaskId: string | null;
  onCreateTask?: (input: {
    source_asset_id?: string;
    target_location: string;
    original_problem?: string;
    problem_source?: string;
    goal: string;
    preserved_values?: string[];
    constraints?: string[];
    rationale: string;
  }) => Promise<void>;
  onUploadRevisedForTask?: (task: IterationTask, file: File) => Promise<void>;
  onUpdateTask: (task: IterationTask) => Promise<void>;
  onDeleteTask: (taskId: string) => Promise<void>;
  onVerifyWithAI: (task: IterationTask) => Promise<void>;
  onPromoteExperience: (task: IterationTask) => Promise<void>;
}

function splitLines(raw: string): string[] {
  return raw
    .split(/[；;\n]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function IterationTrackerPanel({
  assets,
  tasks,
  selectedBaseAssetId,
  verifyingTaskId,
  onCreateTask,
  onUploadRevisedForTask,
  onUpdateTask,
  onDeleteTask,
  onVerifyWithAI,
  onPromoteExperience,
}: IterationTrackerPanelProps) {
  const [filterJudgment, setFilterJudgment] = useState<IterationFinalJudgment | 'all' | 'undecided'>(
    'all'
  );
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [uploadingTaskId, setUploadingTaskId] = useState<string | null>(null);

  // Manual create iteration judgment state
  const [showAddForm, setShowAddForm] = useState(false);
  const [newLocation, setNewLocation] = useState('');
  const [newProblem, setNewProblem] = useState('');
  const [newSource, setNewSource] = useState('AI 专业分析意见（待验证）');
  const [newGoal, setNewGoal] = useState('');
  const [newPreserved, setNewPreserved] = useState('');
  const [newConstraints, setNewConstraints] = useState('');
  const [addingTask, setAddingTask] = useState(false);

  // Inline editing state
  const [editingTaskId, setEditingTaskId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState<{
    target_location: string;
    original_problem: string;
    problem_source: string;
    goal: string;
    preserved_text: string;
    constraints_text: string;
  } | null>(null);

  useEffect(() => {
    const map: Record<string, string> = {};
    for (const a of assets) {
      map[a.asset_id] = URL.createObjectURL(a.blob);
    }
    setUrls(map);
    return () => {
      for (const u of Object.values(map)) URL.revokeObjectURL(u);
    };
  }, [assets]);

  const visibleTasks = tasks.filter((t) => {
    if (filterJudgment === 'all') return true;
    if (filterJudgment === 'undecided') return !t.final_judgment;
    return t.final_judgment === filterJudgment;
  });

  async function handleAddTask(e: React.FormEvent) {
    e.preventDefault();
    if (!onCreateTask || !newLocation.trim() || !newGoal.trim()) return;
    setAddingTask(true);
    try {
      await onCreateTask({
        source_asset_id: selectedBaseAssetId || assets[0]?.asset_id,
        target_location: newLocation.trim(),
        original_problem: newProblem.trim() || undefined,
        problem_source: newSource.trim() || '设计师人工发起',
        goal: newGoal.trim(),
        preserved_values: splitLines(newPreserved),
        constraints: splitLines(newConstraints),
        rationale: newProblem.trim(),
      });
      setNewLocation('');
      setNewProblem('');
      setNewGoal('');
      setNewPreserved('');
      setNewConstraints('');
      setShowAddForm(false);
    } finally {
      setAddingTask(false);
    }
  }

  async function handleTaskFileUpload(task: IterationTask, file: File) {
    if (!onUploadRevisedForTask) return;
    setUploadingTaskId(task.task_id);
    try {
      await onUploadRevisedForTask(task, file);
    } finally {
      setUploadingTaskId(null);
    }
  }

  async function handleSaveEdit(task: IterationTask) {
    if (!editDraft || !editDraft.target_location.trim() || !editDraft.goal.trim()) return;
    await onUpdateTask({
      ...task,
      target_location: editDraft.target_location.trim(),
      original_problem: editDraft.original_problem.trim() || undefined,
      problem_source: editDraft.problem_source.trim() || undefined,
      goal: editDraft.goal.trim(),
      preserved_values: splitLines(editDraft.preserved_text),
      constraints: splitLines(editDraft.constraints_text),
    });
    setEditingTaskId(null);
    setEditDraft(null);
  }

  return (
    <div className="space-y-4">
      {/* Header + Judgment Filter Strip + Add Button */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="mr-1 text-sm font-semibold text-slate-900">
            持续迭代判断对照（问题 → 修改目标 → AI 针对性复查 → 人工最终判断）
          </span>
          <button
            type="button"
            onClick={() => setFilterJudgment('all')}
            className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
              filterJudgment === 'all' ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-600'
            }`}
          >
            全部 ({tasks.length})
          </button>
          <button
            type="button"
            onClick={() => setFilterJudgment('undecided')}
            className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
              filterJudgment === 'undecided'
                ? 'bg-slate-900 text-white'
                : 'bg-slate-100 text-slate-600'
            }`}
          >
            待判断 ({tasks.filter((t) => !t.final_judgment).length})
          </button>
          {ITERATION_JUDGMENT_OPTIONS.map((j) => {
            const count = tasks.filter((t) => t.final_judgment === j).length;
            if (count === 0) return null;
            return (
              <button
                key={j}
                type="button"
                onClick={() => setFilterJudgment(j)}
                className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                  filterJudgment === j ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-600'
                }`}
              >
                {ITERATION_JUDGMENT_LABELS[j]} ({count})
              </button>
            );
          })}
        </div>

        {onCreateTask && (
          <button
            type="button"
            onClick={() => setShowAddForm((prev) => !prev)}
            className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800"
          >
            {showAddForm ? '收起新建' : '+ 发起新的迭代判断'}
          </button>
        )}
      </div>

      {/* Inline Create Iteration Judgment Form */}
      {showAddForm && onCreateTask && (
        <form
          onSubmit={handleAddTask}
          className="space-y-2.5 rounded-xl border border-emerald-200 bg-emerald-50/40 p-4 text-xs"
        >
          <div className="font-semibold text-slate-900">
            发起新的迭代判断（将关联上方已选中的 V1 原方案）
          </div>
          <div className="grid gap-2.5 sm:grid-cols-3">
            <input
              type="text"
              value={newLocation}
              onChange={(e) => setNewLocation(e.target.value)}
              placeholder="修改部位（如：顶部提手）"
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
              required
            />
            <input
              type="text"
              value={newProblem}
              onChange={(e) => setNewProblem(e.target.value)}
              placeholder="原有设计问题（如：顶部提手较窄，满载时影响握持舒适度）"
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs sm:col-span-2"
            />
          </div>
          <div className="grid gap-2.5 sm:grid-cols-3">
            <input
              type="text"
              value={newGoal}
              onChange={(e) => setNewGoal(e.target.value)}
              placeholder="已确认的修改目标（如：加宽提手并改善握持接触面）"
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
              required
            />
            <input
              type="text"
              value={newPreserved}
              onChange={(e) => setNewPreserved(e.target.value)}
              placeholder="需保留的设计价值（分号分隔，如：保留原有复古皮革风格）"
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
            />
            <input
              type="text"
              value={newConstraints}
              onChange={(e) => setNewConstraints(e.target.value)}
              placeholder="限制条件（分号分隔，如：不明显增加制造复杂度）"
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <input
              type="text"
              value={newSource}
              onChange={(e) => setNewSource(e.target.value)}
              placeholder="问题来源（如：AI 体验分析意见（待验证））"
              className="w-64 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px]"
            />
            <button
              type="submit"
              disabled={addingTask || !newLocation.trim() || !newGoal.trim()}
              className="rounded-lg bg-emerald-700 px-4 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-40"
            >
              {addingTask ? '创建中...' : '创建迭代判断卡'}
            </button>
          </div>
        </form>
      )}

      {/* Empty State */}
      {visibleTasks.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 py-10 text-center text-xs text-slate-500">
          暂无迭代判断记录。你可以在「协同评审」采纳意见时勾选「同时转为修改任务」，或点击右上角「+ 发起新的迭代判断」。
        </div>
      ) : (
        <div className="space-y-5">
          {visibleTasks.map((task) => {
            const sourceAsset = assets.find((a) => a.asset_id === task.source_asset_id);
            const revisedAsset = assets.find((a) => a.asset_id === task.revised_asset_id);
            const isVerifying = verifyingTaskId === task.task_id;
            const isUploading = uploadingTaskId === task.task_id;
            const isEditing = editingTaskId === task.task_id && editDraft !== null;
            const checks = task.verification_result?.dimension_checks ?? [];

            return (
              <article
                key={task.task_id}
                className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs"
              >
                {/* Card Header */}
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 bg-slate-50/70 px-5 py-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded bg-emerald-700 px-2 py-0.5 text-[10px] font-semibold text-white">
                      迭代判断
                    </span>
                    <h4 className="text-sm font-semibold text-slate-900">{task.target_location}</h4>
                    <span className="font-mono text-[10px] text-slate-400">{task.task_id}</span>
                  </div>

                  <div className="flex items-center gap-2.5 text-xs">
                    {!isEditing && (
                      <button
                        type="button"
                        onClick={() => {
                          setEditingTaskId(task.task_id);
                          setEditDraft({
                            target_location: task.target_location,
                            original_problem: task.original_problem || task.rationale || '',
                            problem_source: task.problem_source || '协同评审意见（待验证）',
                            goal: task.goal,
                            preserved_text: (task.preserved_values ?? []).join('；'),
                            constraints_text: (task.constraints ?? []).join('；'),
                          });
                        }}
                        className="text-[11px] font-medium text-emerald-700 hover:text-emerald-900"
                      >
                        编辑目标与保留价值
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void onDeleteTask(task.task_id)}
                      className="text-[11px] text-slate-400 hover:text-rose-600"
                    >
                      删除
                    </button>
                  </div>
                </div>

                <div className="space-y-4 p-5 text-xs">
                  {/* 1. V1 Original vs V2 Revised Side-by-Side Visual Comparison */}
                  <div className="grid gap-4 sm:grid-cols-2">
                    {/* Left: V1 Original */}
                    <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3">
                      <div className="mb-2 flex items-center justify-between">
                        <span className="font-semibold text-slate-900">
                          {sourceAsset?.design_version || 'V1'} 原始方案
                        </span>
                        <span className="text-[11px] text-slate-500">
                          {sourceAsset?.direction_tag || '原方案'}
                        </span>
                      </div>
                      <div className="flex h-48 items-center justify-center overflow-hidden rounded-lg bg-white p-2">
                        {sourceAsset && urls[sourceAsset.asset_id] ? (
                          /* eslint-disable-next-line @next/next/no-img-element */
                          <img
                            src={urls[sourceAsset.asset_id]}
                            alt="V1 原始方案"
                            className="max-h-full max-w-full object-contain"
                          />
                        ) : (
                          <span className="text-[11px] text-slate-400">未关联原始方案图</span>
                        )}
                      </div>
                    </div>

                    {/* Right: V2 Revised (or direct upload dropzone) */}
                    <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3">
                      <div className="mb-2 flex items-center justify-between">
                        <span className="font-semibold text-emerald-900">
                          {revisedAsset?.design_version || 'V2'} 修改版本
                        </span>
                        {onUploadRevisedForTask && revisedAsset && (
                          <label className="cursor-pointer text-[11px] font-medium text-emerald-700 hover:underline">
                            {isUploading ? '上传中...' : '更换改稿图'}
                            <input
                              type="file"
                              accept="image/png,image/jpeg,image/webp"
                              disabled={isUploading}
                              onChange={(e) => {
                                const f = e.target.files?.[0];
                                e.target.value = '';
                                if (f) void handleTaskFileUpload(task, f);
                              }}
                              className="hidden"
                            />
                          </label>
                        )}
                      </div>

                      {revisedAsset && urls[revisedAsset.asset_id] ? (
                        <div className="flex h-48 items-center justify-center overflow-hidden rounded-lg bg-white p-2">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={urls[revisedAsset.asset_id]}
                            alt="V2 修改版本"
                            className="max-h-full max-w-full object-contain"
                          />
                        </div>
                      ) : (
                        <label className="flex h-48 cursor-pointer flex-col items-center justify-center rounded-lg border-2 border-dashed border-emerald-300 bg-white/80 p-4 text-center transition hover:border-emerald-500 hover:bg-emerald-50/30">
                          <span className="rounded-lg bg-emerald-700 px-3.5 py-1.5 text-xs font-semibold text-white">
                            {isUploading ? '上传中...' : '+ 上传 V2 修改版方案图'}
                          </span>
                          <span className="mt-2 text-[11px] text-slate-500">
                            上传后将自动与左侧 V1 并排对照，并可发起 AI 针对性复查
                          </span>
                          <input
                            type="file"
                            accept="image/png,image/jpeg,image/webp"
                            disabled={isUploading || !onUploadRevisedForTask}
                            onChange={(e) => {
                              const f = e.target.files?.[0];
                              e.target.value = '';
                              if (f) void handleTaskFileUpload(task, f);
                            }}
                            className="hidden"
                          />
                        </label>
                      )}
                    </div>
                  </div>

                  {/* Inline Editor when editing goal / preserved values */}
                  {isEditing && editDraft ? (
                    <div className="space-y-2.5 rounded-xl border border-emerald-300 bg-emerald-50/30 p-4">
                      <div className="grid gap-2.5 sm:grid-cols-2">
                        <div>
                          <label className="mb-1 block text-[11px] font-medium text-slate-600">
                            修改部位
                          </label>
                          <input
                            type="text"
                            value={editDraft.target_location}
                            onChange={(e) =>
                              setEditDraft((prev) =>
                                prev ? { ...prev, target_location: e.target.value } : prev
                              )
                            }
                            className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-[11px] font-medium text-slate-600">
                            问题来源
                          </label>
                          <input
                            type="text"
                            value={editDraft.problem_source}
                            onChange={(e) =>
                              setEditDraft((prev) =>
                                prev ? { ...prev, problem_source: e.target.value } : prev
                              )
                            }
                            className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                          />
                        </div>
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] font-medium text-slate-600">
                          原有设计问题
                        </label>
                        <input
                          type="text"
                          value={editDraft.original_problem}
                          onChange={(e) =>
                            setEditDraft((prev) =>
                              prev ? { ...prev, original_problem: e.target.value } : prev
                            )
                          }
                          className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] font-medium text-slate-600">
                          已确认的修改目标
                        </label>
                        <input
                          type="text"
                          value={editDraft.goal}
                          onChange={(e) =>
                            setEditDraft((prev) =>
                              prev ? { ...prev, goal: e.target.value } : prev
                            )
                          }
                          className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                        />
                      </div>
                      <div className="grid gap-2.5 sm:grid-cols-2">
                        <div>
                          <label className="mb-1 block text-[11px] font-medium text-slate-600">
                            需保留的原设计价值（分号分隔）
                          </label>
                          <input
                            type="text"
                            value={editDraft.preserved_text}
                            onChange={(e) =>
                              setEditDraft((prev) =>
                                prev ? { ...prev, preserved_text: e.target.value } : prev
                              )
                            }
                            placeholder="如：保留原有复古皮革风格"
                            className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-[11px] font-medium text-slate-600">
                            限制条件（分号分隔）
                          </label>
                          <input
                            type="text"
                            value={editDraft.constraints_text}
                            onChange={(e) =>
                              setEditDraft((prev) =>
                                prev ? { ...prev, constraints_text: e.target.value } : prev
                              )
                            }
                            placeholder="如：不明显增加制造复杂度"
                            className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                          />
                        </div>
                      </div>
                      <div className="flex justify-end gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingTaskId(null);
                            setEditDraft(null);
                          }}
                          className="rounded border border-slate-200 bg-white px-3 py-1 text-xs text-slate-600"
                        >
                          取消
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleSaveEdit(task)}
                          className="rounded bg-emerald-700 px-3.5 py-1 text-xs font-semibold text-white"
                        >
                          保存修改
                        </button>
                      </div>
                    </div>
                  ) : (
                    /* 2. Two Structured Context Cards: 原有设计问题 (Rose) + 已确认的修改目标 (Sky) */
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="rounded-xl border border-rose-200/80 bg-rose-50/70 p-3.5">
                        <div className="text-[11px] font-semibold text-rose-800">原有设计问题</div>
                        <p className="mt-1 leading-relaxed text-slate-800">
                          {task.original_problem || task.rationale || '围绕当前部位的评审优化需求'}
                        </p>
                        <div className="mt-2 text-[11px] text-rose-700/80">
                          来源：{task.problem_source || '协同评审判断意见（待验证）'}
                        </div>
                      </div>

                      <div className="rounded-xl border border-sky-200/80 bg-sky-50/70 p-3.5">
                        <div className="text-[11px] font-semibold text-sky-900">
                          已确认的修改目标与保留价值
                        </div>
                        <ul className="mt-1.5 list-disc space-y-1 pl-4 text-slate-800">
                          <li>{task.goal}</li>
                          {(task.preserved_values ?? []).map((val, i) => (
                            <li key={`p-${i}`} className="text-emerald-900">
                              保留：{val}
                            </li>
                          ))}
                          {(task.constraints ?? []).map((con, i) => (
                            <li key={`c-${i}`} className="text-slate-600">
                              约束：{con}
                            </li>
                          ))}
                        </ul>
                      </div>
                    </div>
                  )}

                  {/* 3. AI Targeted Verification Matrix + New Risk Alert */}
                  <div className="rounded-xl border border-slate-200 bg-slate-50/40 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h5 className="text-xs font-semibold text-slate-900">AI 修改结果复查</h5>
                        <p className="mt-0.5 text-[11px] text-slate-500">
                          对照原有问题、修改目标与需保留价值，逐项核查画面可见变化与待验证边界
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={!task.revised_asset_id || isVerifying}
                        onClick={() => void onVerifyWithAI(task)}
                        className="rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-white transition hover:bg-slate-800 disabled:opacity-40"
                      >
                        {isVerifying
                          ? 'AI 针对性复查中...'
                          : task.verification_result
                            ? '重新发起 AI 针对性复查'
                            : '✨ 发起 AI 针对性复查'}
                      </button>
                    </div>

                    {task.verification_result ? (
                      <div className="mt-3 space-y-3">
                        {/* Structured 2-Column Matrix Table */}
                        {checks.length > 0 && (
                          <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
                            <table className="w-full border-collapse text-left text-xs">
                              <thead>
                                <tr className="border-b border-slate-200 bg-slate-50 text-[11px] text-slate-500">
                                  <th className="px-3.5 py-2 font-medium">复查内容</th>
                                  <th className="w-36 px-3.5 py-2 text-right font-medium">
                                    分析结果
                                  </th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-100">
                                {checks.map((row, idx) => {
                                  const badge =
                                    VERIFICATION_CHECK_STATUS_META[row.status] ??
                                    VERIFICATION_CHECK_STATUS_META.insufficient_data;
                                  return (
                                    <tr key={idx}>
                                      <td className="px-3.5 py-2.5">
                                        <div className="font-medium text-slate-900">
                                          {row.dimension}
                                        </div>
                                        {row.note && (
                                          <div className="mt-0.5 text-[11px] text-slate-500">
                                            {row.note}
                                          </div>
                                        )}
                                      </td>
                                      <td className="px-3.5 py-2.5 text-right">
                                        <span
                                          className={`inline-block rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${badge.className}`}
                                        >
                                          {badge.label}
                                        </span>
                                      </td>
                                    </tr>
                                  );
                                })}
                              </tbody>
                            </table>
                          </div>
                        )}

                        {/* Summary sentence */}
                        <div className="text-[11px] text-slate-600">
                          <strong className="text-slate-800">复查小结：</strong>
                          {task.verification_result.summary}
                        </div>

                        {/* Amber New Risk Alert Card */}
                        {task.verification_result.new_risks.length > 0 && (
                          <div className="rounded-lg border border-amber-300/80 bg-amber-50/80 p-3">
                            <div className="text-[11px] font-semibold text-amber-900">
                              AI 新增风险提示
                            </div>
                            <p className="mt-1 leading-relaxed text-amber-950">
                              {task.verification_result.new_risks.join('；')}
                            </p>
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="mt-3 rounded-lg border border-dashed border-slate-200 bg-white py-5 text-center text-[11px] text-slate-400">
                        {task.revised_asset_id
                          ? '已上传修改版方案图，点击右上角「✨ 发起 AI 针对性复查」即可生成逐项复查矩阵与新增风险提示。'
                          : '请先在上方右侧上传 V2 修改版方案图，再发起 AI 针对性复查。'}
                      </div>
                    )}
                  </div>

                  {/* 4. Designer Final Judgment 4-Pill Action Bar + Promote Experience */}
                  <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-semibold text-slate-800">设计师最终判断</span>
                      {ITERATION_JUDGMENT_OPTIONS.map((opt) => {
                        const style = JUDGMENT_PILL_STYLE[opt];
                        const isSelected = task.final_judgment === opt;
                        return (
                          <button
                            key={opt}
                            type="button"
                            onClick={() =>
                              void onUpdateTask({
                                ...task,
                                final_judgment: opt,
                                status: style.mappedStatus,
                              })
                            }
                            className={`rounded-full border px-3 py-1 text-[11px] font-semibold transition ${
                              isSelected ? style.active : style.idle
                            }`}
                          >
                            {ITERATION_JUDGMENT_LABELS[opt]}
                          </button>
                        );
                      })}
                    </div>

                    {task.promoted_to_criterion_id ? (
                      <span className="rounded-full bg-emerald-50 px-2.5 py-1 text-[11px] font-medium text-emerald-700 ring-1 ring-emerald-200">
                        ✓ 已沉淀回判断标准库
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => void onPromoteExperience(task)}
                        className="rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-1 text-[11px] font-medium text-emerald-800 hover:bg-emerald-100"
                      >
                        沉淀判断经验至标准库 →
                      </button>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
