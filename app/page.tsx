'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  clearAllDemoData,
  createProject,
  createSampleProject,
  deleteProjectCascade,
  exportProjectBundle,
  listProjects,
  seedBuiltinSampleIfAvailable,
} from '@/lib/storage/repositories';
import type { Project } from '@/lib/types/review';

const ALL_REVIEW_FOCUS = ['结构', '制造', '市场', '体验'] as const;

export default function HomePage() {
  const router = useRouter();
  const [projects, setProjects] = useState<Project[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  // Create modal state
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [name, setName] = useState('');
  const [brief, setBrief] = useState('');
  const [designGoals, setDesignGoals] = useState('');
  const [reviewFocus, setReviewFocus] = useState<string[]>([...ALL_REVIEW_FOCUS]);
  const [submitting, setSubmitting] = useState(false);
  const [exportingId, setExportingId] = useState<string | null>(null);
  const isDevMode = process.env.NODE_ENV === 'development';

  // Double-confirmation clear-all modal state
  const [showClearModal, setShowClearModal] = useState(false);
  const [clearConfirmChecked, setClearConfirmChecked] = useState(false);
  const [clearing, setClearing] = useState(false);

  async function refreshProjects(autoSeedIfEmpty = false) {
    setLoading(true);
    setErrorMsg(null);
    try {
      let list = await listProjects();
      if (autoSeedIfEmpty && list.length === 0) {
        const seeded = await seedBuiltinSampleIfAvailable();
        if (seeded) {
          list = await listProjects();
        }
      }
      setProjects(list);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '读取本地项目失败');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void refreshProjects(true);
  }, []);

  function showToast(msg: string) {
    setToastMsg(msg);
    setTimeout(() => {
      setToastMsg((prev) => (prev === msg ? null : prev));
    }, 3000);
  }

  function toggleFocus(focus: string) {
    setReviewFocus((prev) =>
      prev.includes(focus) ? prev.filter((item) => item !== focus) : [...prev, focus]
    );
  }

  async function handleCreateProject(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) {
      setErrorMsg('请填写项目名称');
      return;
    }
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const created = await createProject({
        name,
        brief: brief.trim() || `${name.trim()} 设计探索与持续判断项目`,
        design_goals: designGoals,
        review_focus: reviewFocus.length > 0 ? reviewFocus : [...ALL_REVIEW_FOCUS],
      });
      // Only after IndexedDB write resolves:
      setShowCreateModal(false);
      setName('');
      setBrief('');
      setDesignGoals('');
      setReviewFocus([...ALL_REVIEW_FOCUS]);
      showToast('项目已保存，正在直接进入画布工作台');
      router.push(`/projects/${created.project_id}/review`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '创建项目失败');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCreateSample() {
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const builtin = await seedBuiltinSampleIfAvailable();
      const created = builtin ?? (await createSampleProject());
      await refreshProjects();
      showToast('示范案例项目已加载至本地');
      router.push(`/projects/${created.project_id}/review`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '创建示范项目失败');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleExportAsBuiltinSample(projectId: string, projectName: string) {
    setExportingId(projectId);
    setErrorMsg(null);
    try {
      const bundle = await exportProjectBundle(projectId);
      const res = await fetch('/api/dev/export-sample', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(bundle),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        savedImages?: number;
        error?: string;
      };
      if (!res.ok || !data.ok) {
        throw new Error(data.error || '固化内置示范案例失败');
      }
      showToast(
        `已将「${projectName}」（含 ${data.savedImages ?? 0} 张图与全部评审/标准数据）固化为全站默认示范案例！`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '固化失败');
    } finally {
      setExportingId(null);
    }
  }

  async function handleDeleteProject(projectId: string, projectName: string) {
    const confirmed = window.confirm(
      `确定删除项目「${projectName}」及其全部图片与评审记录吗？此操作不可撤销。`
    );
    if (!confirmed) return;
    try {
      await deleteProjectCascade(projectId);
      await refreshProjects();
      showToast('项目已从本地存储删除');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '删除项目失败');
    }
  }

  async function handleClearAllData() {
    if (!clearConfirmChecked) return;
    setClearing(true);
    setErrorMsg(null);
    try {
      await clearAllDemoData();
      setShowClearModal(false);
      setClearConfirmChecked(false);
      await refreshProjects();
      showToast('已清空全部本地演示数据');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '清空数据失败');
    } finally {
      setClearing(false);
    }
  }

  return (
    <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
      {/* Toast banner */}
      {toastMsg && (
        <div className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm font-medium text-emerald-800">
          {toastMsg}
        </div>
      )}

      {errorMsg && (
        <div className="mb-4 rounded-lg border border-rose-200 bg-rose-50 px-4 py-2.5 text-sm text-rose-700">
          {errorMsg}
        </div>
      )}

      {/* Hero / Action Bar */}
      <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <div>
            <h1 className="text-xl font-semibold text-slate-900">跨层级持续设计判断工作台</h1>
            <p className="mt-1 text-sm text-slate-600">
              可视化设计画布 → 动态项目判断标准 → 多专家协同视觉评审 → 跨层级协同决策 → 持续判断与迭代追踪
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              disabled={submitting}
              onClick={handleCreateSample}
              className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              加载示范案例（疯马皮双肩包）
            </button>
            <button
              type="button"
              onClick={() => setShowCreateModal(true)}
              className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800"
            >
              + 新建评审项目
            </button>
          </div>
        </div>

        {/* Local storage notice (PRD §10) */}
        <div className="mt-4 flex flex-col justify-between gap-2 rounded-lg bg-amber-50/80 px-4 py-2.5 text-xs text-amber-900 sm:flex-row sm:items-center">
          <span>
            提示：所有项目、设计图片与评审决策均保存在当前浏览器本地 IndexedDB 中。清理浏览器数据或更换设备可能导致本地数据丢失。
          </span>
          <button
            type="button"
            onClick={() => {
              setClearConfirmChecked(false);
              setShowClearModal(true);
            }}
            className="shrink-0 font-medium text-amber-900 underline underline-offset-2 hover:text-rose-700"
          >
            清空演示数据
          </button>
        </div>
      </section>

      {/* Project List */}
      <section className="mt-6">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-700">
            本地项目列表（{projects.length}）
          </h2>
        </div>

        {loading ? (
          <div className="rounded-xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500">
            正在从 IndexedDB 加载本地项目...
          </div>
        ) : projects.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-300 bg-white p-12 text-center">
            <p className="text-sm font-medium text-slate-700">尚无本地评审项目</p>
            <p className="mt-1 text-xs text-slate-500">
              点击上方「新建评审项目」或「加载示范案例（通勤双肩包）」快速开始。
            </p>
          </div>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {projects.map((project) => (
              <div
                key={project.project_id}
                className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-5 shadow-sm transition hover:border-slate-300"
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <Link
                      href={`/projects/${project.project_id}/review`}
                      className="text-base font-semibold text-slate-900 hover:text-blue-600"
                    >
                      {project.name}
                    </Link>
                    {project.is_sample_case && (
                      <span className="shrink-0 rounded bg-blue-50 px-2 py-0.5 text-[11px] font-medium text-blue-700">
                        示范案例
                      </span>
                    )}
                  </div>
                  <p className="mt-2 line-clamp-3 text-xs leading-relaxed text-slate-600">
                    {project.brief}
                  </p>
                  <div className="mt-3 flex flex-wrap gap-1.5">
                    {project.review_focus.map((tag) => (
                      <span
                        key={tag}
                        className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] text-slate-600"
                      >
                        {tag}
                      </span>
                    ))}
                  </div>
                </div>

                <div className="mt-5 flex items-center justify-between border-t border-slate-100 pt-3">
                  <span className="text-[11px] text-slate-400">
                    更新于 {new Date(project.updated_at).toLocaleString('zh-CN')}
                  </span>
                  <div className="flex items-center gap-2">
                    {isDevMode && (
                      <button
                        type="button"
                        disabled={exportingId === project.project_id}
                        onClick={() =>
                          void handleExportAsBuiltinSample(project.project_id, project.name)
                        }
                        className="rounded-md border border-emerald-300 bg-emerald-50 px-2 py-1 text-[11px] font-medium text-emerald-800 hover:bg-emerald-100 disabled:opacity-50"
                        title="将该项目的图片、判断标准、评审意见与画布排版导出为网站默认示范案例，部署到 Vercel 后所有人打开都能看到"
                      >
                        {exportingId === project.project_id
                          ? '固化中...'
                          : '📦 设为全站示范案例'}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => handleDeleteProject(project.project_id, project.name)}
                      className="text-xs text-slate-400 hover:text-rose-600"
                    >
                      删除
                    </button>
                    <Link
                      href={`/projects/${project.project_id}/review`}
                      className="rounded-md bg-slate-900 px-3 py-1 text-xs font-medium text-white hover:bg-slate-800"
                    >
                      进入工作台
                    </Link>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Create Project Modal */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="w-full max-w-lg rounded-xl bg-white p-6 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">新建设计评审项目</h3>
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="text-sm text-slate-400 hover:text-slate-600"
              >
                关闭
              </button>
            </div>

            <form onSubmit={handleCreateProject} className="mt-4 space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  项目名称 <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="例如：2026 都市轻量通勤双肩包 V1"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-slate-900 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700">
                  项目 Brief（可选，也可进入画布后再随时补充）
                </label>
                <textarea
                  rows={2}
                  value={brief}
                  onChange={(e) => setBrief(e.target.value)}
                  placeholder="可先留空直接进画布摆方案；或在工作台「02 资料与动态标准」里随时补充..."
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-slate-900 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700">设计目标</label>
                <textarea
                  rows={2}
                  value={designGoals}
                  onChange={(e) => setDesignGoals(e.target.value)}
                  placeholder="例如：控制空重、提升地铁单手取物效率、保障肩带承重..."
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-slate-900 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700">评审重点</label>
                <div className="mt-1.5 flex flex-wrap gap-2">
                  {ALL_REVIEW_FOCUS.map((focus) => {
                    const active = reviewFocus.includes(focus);
                    return (
                      <button
                        key={focus}
                        type="button"
                        onClick={() => toggleFocus(focus)}
                        className={`rounded-full px-3 py-1 text-xs font-medium transition ${
                          active
                            ? 'bg-slate-900 text-white'
                            : 'border border-slate-300 bg-white text-slate-600 hover:bg-slate-50'
                        }`}
                      >
                        {focus}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowCreateModal(false)}
                  className="rounded-lg border border-slate-300 px-4 py-2 text-sm text-slate-700 hover:bg-slate-50"
                >
                  取消
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50"
                >
                  {submitting ? '保存中...' : '创建并进入工作台'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Double-Confirmation Clear Data Modal (PRD §10) */}
      {showClearModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-md rounded-xl bg-white p-6 shadow-xl">
            <h3 className="text-base font-semibold text-rose-700">二次确认：清空全部本地演示数据</h3>
            <p className="mt-2 text-sm text-slate-600">
              此操作将永久删除当前浏览器 IndexedDB 中的全部项目、上传图片、Agent 评审结果、交叉质疑记录、人工确认状态和画布快照，且无法恢复。
            </p>
            <label className="mt-4 flex items-start gap-2 rounded-lg bg-rose-50 p-3 text-xs text-rose-800">
              <input
                type="checkbox"
                checked={clearConfirmChecked}
                onChange={(e) => setClearConfirmChecked(e.target.checked)}
                className="mt-0.5"
              />
              <span>我已知晓上述风险，确认清空本浏览器中的全部演示数据。</span>
            </label>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowClearModal(false)}
                className="rounded-lg border border-slate-300 px-4 py-2 text-sm text-slate-700 hover:bg-slate-50"
              >
                取消
              </button>
              <button
                type="button"
                disabled={!clearConfirmChecked || clearing}
                onClick={handleClearAllData}
                className="rounded-lg bg-rose-600 px-4 py-2 text-sm font-medium text-white hover:bg-rose-700 disabled:opacity-40"
              >
                {clearing ? '清空中...' : '确认全部清空'}
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
