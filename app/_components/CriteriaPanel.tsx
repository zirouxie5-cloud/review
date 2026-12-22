'use client';

import { Fragment, useMemo, useState } from 'react';
import {
  CRITERION_PRIORITIES,
  CRITERION_PRIORITY_LABELS,
  CRITERION_SOURCE_LABELS,
  CRITERION_SOURCE_TYPES,
  type CriterionPriority,
  type CriterionSourceType,
  type ProjectCriterion,
} from '@/lib/types/review';

type CriteriaGroupMode = 'dimension' | 'source' | 'priority';

const PRIORITY_RANK: Record<CriterionPriority, number> = {
  core: 0,
  important: 1,
  general: 2,
};

const PRIORITY_STYLE: Record<CriterionPriority, string> = {
  core: 'bg-rose-100 text-rose-800',
  important: 'bg-amber-100 text-amber-800',
  general: 'bg-slate-100 text-slate-600',
};

const SOURCE_STYLE: Record<CriterionSourceType, string> = {
  requirement: 'bg-sky-50 text-sky-800 ring-1 ring-sky-200',
  client_feedback: 'bg-rose-50 text-rose-800 ring-1 ring-rose-200',
  domain_knowledge: 'bg-emerald-50 text-emerald-800 ring-1 ring-emerald-200',
};

interface CriteriaPanelProps {
  projectId: string;
  criteria: ProjectCriterion[];
  extracting: boolean;
  onExtractWithAI: () => Promise<void>;
  onAddCriterion: (input: {
    dimension: string;
    description: string;
    source_type: CriterionSourceType;
    source_detail: string;
    priority: CriterionPriority;
  }) => Promise<void>;
  onUpdateCriterion: (item: ProjectCriterion) => Promise<void>;
  onDeleteCriterion: (criterionId: string) => Promise<void>;
}

export function CriteriaPanel({
  criteria,
  extracting,
  onExtractWithAI,
  onAddCriterion,
  onUpdateCriterion,
  onDeleteCriterion,
}: CriteriaPanelProps) {
  const [dimension, setDimension] = useState('');
  const [description, setDescription] = useState('');
  const [sourceType, setSourceType] = useState<CriterionSourceType>('requirement');
  const [sourceDetail, setSourceDetail] = useState('需求文件');
  const [priority, setPriority] = useState<CriterionPriority>('important');
  const [adding, setAdding] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState<{
    dimension: string;
    description: string;
    source_type: CriterionSourceType;
    source_detail: string;
    priority: CriterionPriority;
  } | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);
  const [groupMode, setGroupMode] = useState<CriteriaGroupMode>('dimension');

  const groupedCriteria = useMemo(() => {
    const sortByPriority = (list: ProjectCriterion[]) =>
      [...list].sort((a, b) => PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority]);

    if (groupMode === 'source') {
      return CRITERION_SOURCE_TYPES.map((st) => ({
        key: st,
        label: CRITERION_SOURCE_LABELS[st],
        badgeClass: SOURCE_STYLE[st],
        items: sortByPriority(criteria.filter((c) => c.source_type === st)),
      })).filter((g) => g.items.length > 0);
    }

    if (groupMode === 'priority') {
      return CRITERION_PRIORITIES.map((p) => ({
        key: p,
        label: `${CRITERION_PRIORITY_LABELS[p]}优先级`,
        badgeClass: PRIORITY_STYLE[p],
        items: criteria.filter((c) => c.priority === p),
      })).filter((g) => g.items.length > 0);
    }

    // Default: group identically named dimensions together (e.g. all "目标用户适配" together, all "外观风格" together)
    const buckets = new Map<string, ProjectCriterion[]>();
    for (const item of criteria) {
      const dimKey = item.dimension.trim() || '未命名维度';
      const list = buckets.get(dimKey) ?? [];
      list.push(item);
      buckets.set(dimKey, list);
    }

    return Array.from(buckets.entries())
      .map(([dimKey, items]) => ({
        key: dimKey,
        label: dimKey,
        badgeClass: 'bg-emerald-100 text-emerald-900',
        items: sortByPriority(items),
      }))
      .sort((a, b) => {
        // Put groups with higher top priority first, then keep natural order
        const pa = PRIORITY_RANK[a.items[0].priority];
        const pb = PRIORITY_RANK[b.items[0].priority];
        if (pa !== pb) return pa - pb;
        return b.items.length - a.items.length;
      });
  }, [criteria, groupMode]);

  function startEdit(item: ProjectCriterion) {
    setEditingId(item.criterion_id);
    setEditDraft({
      dimension: item.dimension,
      description: item.description,
      source_type: item.source_type,
      source_detail: item.source_detail,
      priority: item.priority,
    });
  }

  function cancelEdit() {
    setEditingId(null);
    setEditDraft(null);
  }

  async function saveEdit(item: ProjectCriterion) {
    if (!editDraft || !editDraft.dimension.trim() || !editDraft.description.trim()) return;
    setSavingEdit(true);
    try {
      await onUpdateCriterion({
        ...item,
        dimension: editDraft.dimension.trim(),
        description: editDraft.description.trim(),
        source_type: editDraft.source_type,
        source_detail:
          editDraft.source_detail.trim() || CRITERION_SOURCE_LABELS[editDraft.source_type],
        priority: editDraft.priority,
      });
      setEditingId(null);
      setEditDraft(null);
    } finally {
      setSavingEdit(false);
    }
  }

  async function handleAdd(e: React.FormEvent) {
    e.preventDefault();
    if (!dimension.trim() || !description.trim()) return;
    setAdding(true);
    try {
      await onAddCriterion({
        dimension: dimension.trim(),
        description: description.trim(),
        source_type: sourceType,
        source_detail: sourceDetail.trim() || CRITERION_SOURCE_LABELS[sourceType],
        priority,
      });
      setDimension('');
      setDescription('');
    } finally {
      setAdding(false);
    }
  }

  const confirmedCount = criteria.filter((c) => c.confirmed).length;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 px-3.5 py-2.5 text-xs">
        <div className="flex flex-wrap items-center gap-2.5 text-slate-600">
          <span>
            已确认启用 <strong className="text-slate-900">{confirmedCount}</strong> / {criteria.length} 条判断标准
          </span>
          <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 text-[11px]">
            {(
              [
                { id: 'dimension', label: '按维度聚拢' },
                { id: 'source', label: '按依据来源' },
                { id: 'priority', label: '按优先级' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setGroupMode(opt.id)}
                className={`rounded-md px-2 py-0.5 font-medium transition ${
                  groupMode === opt.id
                    ? 'bg-emerald-700 text-white'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
        <button
          type="button"
          disabled={extracting}
          onClick={() => void onExtractWithAI()}
          className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50"
        >
          {extracting ? 'AI 提取标准中...' : '✨ AI 从 Brief 与反馈提取标准'}
        </button>
      </div>

      {/* Criteria table matching 02 Dynamic Project Judgment Criteria diagram */}
      {criteria.length === 0 ? (
        <div className="rounded-lg border border-dashed border-slate-300 py-8 text-center text-xs text-slate-500">
          暂无项目判断标准。点击右上角「AI 提取标准」或在下方手动添加。
        </div>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-slate-200">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-[11px] text-slate-500">
                <th className="w-12 px-3 py-2 text-center">启用</th>
                <th className="px-3 py-2">判断维度与要求</th>
                <th className="px-3 py-2">依据来源</th>
                <th className="px-3 py-2">优先级</th>
                <th className="w-24 px-3 py-2 text-right">操作</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {groupedCriteria.map((group) => (
                <Fragment key={group.key}>
                  <tr className="bg-slate-50/95">
                    <td colSpan={5} className="px-3 py-2">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <span
                            className={`rounded-md px-2 py-0.5 text-[11px] font-semibold ${group.badgeClass}`}
                          >
                            {group.label}
                          </span>
                          <span className="text-[11px] text-slate-400">
                            {group.items.filter((i) => i.confirmed).length} / {group.items.length} 条已启用
                          </span>
                        </div>
                      </div>
                    </td>
                  </tr>
                  {group.items.map((item) => {
                const isEditing = editingId === item.criterion_id && editDraft !== null;

                if (isEditing && editDraft) {
                  return (
                    <tr key={item.criterion_id} className="bg-emerald-50/40">
                      <td className="px-3 py-2.5 text-center align-top">
                        <input
                          type="checkbox"
                          checked={item.confirmed}
                          onChange={(e) =>
                            void onUpdateCriterion({ ...item, confirmed: e.target.checked })
                          }
                          className="mt-1.5 h-3.5 w-3.5 rounded accent-slate-900"
                        />
                      </td>
                      <td className="space-y-1.5 px-3 py-2.5">
                        <input
                          type="text"
                          value={editDraft.dimension}
                          onChange={(e) =>
                            setEditDraft((prev) =>
                              prev ? { ...prev, dimension: e.target.value } : prev
                            )
                          }
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') void saveEdit(item);
                            if (e.key === 'Escape') cancelEdit();
                          }}
                          placeholder="判断维度标题"
                          className="w-full rounded border border-emerald-400 bg-white px-2 py-1 text-xs font-semibold text-slate-900 focus:outline-none"
                          autoFocus
                        />
                        <textarea
                          rows={2}
                          value={editDraft.description}
                          onChange={(e) =>
                            setEditDraft((prev) =>
                              prev ? { ...prev, description: e.target.value } : prev
                            )
                          }
                          onKeyDown={(e) => {
                            if (e.key === 'Escape') cancelEdit();
                          }}
                          placeholder="具体判断标准描述"
                          className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs text-slate-700 focus:border-emerald-500 focus:outline-none"
                        />
                      </td>
                      <td className="space-y-1.5 px-3 py-2.5 align-top">
                        <select
                          value={editDraft.source_type}
                          onChange={(e) =>
                            setEditDraft((prev) =>
                              prev
                                ? { ...prev, source_type: e.target.value as CriterionSourceType }
                                : prev
                            )
                          }
                          className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-[11px]"
                        >
                          {CRITERION_SOURCE_TYPES.map((st) => (
                            <option key={st} value={st}>
                              {CRITERION_SOURCE_LABELS[st]}
                            </option>
                          ))}
                        </select>
                        <input
                          type="text"
                          value={editDraft.source_detail}
                          onChange={(e) =>
                            setEditDraft((prev) =>
                              prev ? { ...prev, source_detail: e.target.value } : prev
                            )
                          }
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') void saveEdit(item);
                            if (e.key === 'Escape') cancelEdit();
                          }}
                          placeholder="依据来源说明"
                          className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-[11px] text-slate-600 focus:border-emerald-500 focus:outline-none"
                        />
                      </td>
                      <td className="px-3 py-2.5 align-top">
                        <select
                          value={editDraft.priority}
                          onChange={(e) =>
                            setEditDraft((prev) =>
                              prev
                                ? { ...prev, priority: e.target.value as CriterionPriority }
                                : prev
                            )
                          }
                          className={`rounded-full px-2 py-1 text-[11px] font-semibold focus:outline-none ${PRIORITY_STYLE[editDraft.priority]}`}
                        >
                          {CRITERION_PRIORITIES.map((p) => (
                            <option key={p} value={p}>
                              {CRITERION_PRIORITY_LABELS[p]}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="px-3 py-2.5 text-right align-top">
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            disabled={
                              savingEdit ||
                              !editDraft.dimension.trim() ||
                              !editDraft.description.trim()
                            }
                            onClick={() => void saveEdit(item)}
                            className="rounded bg-emerald-700 px-2 py-1 text-[11px] font-medium text-white hover:bg-emerald-800 disabled:opacity-40"
                          >
                            {savingEdit ? '…' : '保存'}
                          </button>
                          <button
                            type="button"
                            onClick={cancelEdit}
                            className="rounded border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-600 hover:bg-slate-50"
                          >
                            取消
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                }

                return (
                  <tr
                    key={item.criterion_id}
                    className={`group transition hover:bg-slate-50/70 ${!item.confirmed ? 'opacity-55' : ''}`}
                  >
                    <td className="px-3 py-2.5 text-center">
                      <input
                        type="checkbox"
                        checked={item.confirmed}
                        onChange={(e) =>
                          void onUpdateCriterion({ ...item, confirmed: e.target.checked })
                        }
                        className="h-3.5 w-3.5 rounded accent-slate-900"
                      />
                    </td>
                    <td
                      onClick={() => startEdit(item)}
                      title="点击直接编辑判断维度与要求"
                      className="cursor-pointer px-3 py-2.5"
                    >
                      <div className="font-semibold text-slate-900 group-hover:text-emerald-800">
                        {item.dimension}
                      </div>
                      <div className="mt-0.5 text-slate-600">{item.description}</div>
                    </td>
                    <td className="px-3 py-2.5">
                      <select
                        value={item.source_type}
                        onChange={(e) =>
                          void onUpdateCriterion({
                            ...item,
                            source_type: e.target.value as CriterionSourceType,
                          })
                        }
                        className={`rounded px-2 py-0.5 text-[10px] font-medium focus:outline-none ${SOURCE_STYLE[item.source_type]}`}
                      >
                        {CRITERION_SOURCE_TYPES.map((st) => (
                          <option key={st} value={st}>
                            {CRITERION_SOURCE_LABELS[st]}
                          </option>
                        ))}
                      </select>
                      <div
                        onClick={() => startEdit(item)}
                        title="点击编辑来源说明"
                        className="mt-0.5 cursor-pointer text-[11px] text-slate-400 hover:text-slate-600"
                      >
                        {item.source_detail}
                      </div>
                    </td>
                    <td className="px-3 py-2.5">
                      <select
                        value={item.priority}
                        onChange={(e) =>
                          void onUpdateCriterion({
                            ...item,
                            priority: e.target.value as CriterionPriority,
                          })
                        }
                        className={`rounded-full px-2 py-0.5 text-[11px] font-semibold focus:outline-none ${PRIORITY_STYLE[item.priority]}`}
                      >
                        {CRITERION_PRIORITIES.map((p) => (
                          <option key={p} value={p}>
                            {CRITERION_PRIORITY_LABELS[p]}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="px-3 py-2.5 text-right">
                      <div className="flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => startEdit(item)}
                          className="text-[11px] font-medium text-emerald-700 hover:text-emerald-900"
                        >
                          编辑
                        </button>
                        <button
                          type="button"
                          onClick={() => void onDeleteCriterion(item.criterion_id)}
                          className="text-[11px] text-slate-400 hover:text-rose-600"
                        >
                          删除
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Manual add row */}
      <form
        onSubmit={handleAdd}
        className="grid gap-2 rounded-lg border border-slate-200 bg-slate-50/70 p-3 text-xs sm:grid-cols-12"
      >
        <input
          type="text"
          value={dimension}
          onChange={(e) => setDimension(e.target.value)}
          placeholder="维度（如：收纳功能）"
          className="rounded border border-slate-300 bg-white px-2.5 py-1.5 sm:col-span-2"
        />
        <input
          type="text"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="具体判断标准描述（如：需支持地铁单手快速取放水杯与卡片）"
          className="rounded border border-slate-300 bg-white px-2.5 py-1.5 sm:col-span-4"
        />
        <select
          value={sourceType}
          onChange={(e) => {
            const next = e.target.value as CriterionSourceType;
            setSourceType(next);
            setSourceDetail(CRITERION_SOURCE_LABELS[next]);
          }}
          className="rounded border border-slate-300 bg-white px-2 py-1.5 sm:col-span-2"
        >
          {CRITERION_SOURCE_TYPES.map((st) => (
            <option key={st} value={st}>
              {CRITERION_SOURCE_LABELS[st]}
            </option>
          ))}
        </select>
        <select
          value={priority}
          onChange={(e) => setPriority(e.target.value as CriterionPriority)}
          className="rounded border border-slate-300 bg-white px-2 py-1.5 sm:col-span-2"
        >
          {CRITERION_PRIORITIES.map((p) => (
            <option key={p} value={p}>
              优先级：{CRITERION_PRIORITY_LABELS[p]}
            </option>
          ))}
        </select>
        <button
          type="submit"
          disabled={adding || !dimension.trim() || !description.trim()}
          className="rounded bg-slate-900 px-3 py-1.5 font-medium text-white hover:bg-slate-800 disabled:opacity-40 sm:col-span-2"
        >
          + 添加标准
        </button>
      </form>
    </div>
  );
}
