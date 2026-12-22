'use client';

import { use, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { DetailCropModal } from '@/app/_components/DetailCropModal';
import { ORCHESTRATOR_META, SPECIALIST_AGENTS } from '@/lib/ai/agent-configs';
import {
  formatBytes,
  MAX_ASSETS_PER_PROJECT,
  readImageDimensions,
  validateImageFile,
} from '@/lib/canvas/image-cropper';
import {
  addProjectAsset,
  deleteProjectAsset,
  evaluateDataCompleteness,
  getProject,
  listProjectAssets,
  saveProject,
  updateAssetViewType,
} from '@/lib/storage/repositories';
import {
  AGENT_ROLES,
  ASSET_VIEW_LABELS,
  ASSET_VIEW_TYPES,
  type AssetViewType,
  type CropRegion,
  type Project,
  type ProjectAsset,
} from '@/lib/types/review';

const ALL_REVIEW_FOCUS = ['结构', '制造', '市场', '体验'] as const;

export default function ProjectWorkspacePage({
  params,
}: {
  params: Promise<{ projectId: string }>;
}) {
  const { projectId } = use(params);

  const [project, setProject] = useState<Project | null>(null);
  const [assets, setAssets] = useState<ProjectAsset[]>([]);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);

  // Brief form state (A-02)
  const [name, setName] = useState('');
  const [brief, setBrief] = useState('');
  const [designGoals, setDesignGoals] = useState('');
  const [reviewFocus, setReviewFocus] = useState<string[]>([...ALL_REVIEW_FOCUS]);
  const [materialNotes, setMaterialNotes] = useState('');
  const [dimensionNotes, setDimensionNotes] = useState('');
  const [savingBrief, setSavingBrief] = useState(false);

  // Asset upload state (A-03)
  const [uploadViewType, setUploadViewType] = useState<AssetViewType>('front');
  const [uploading, setUploading] = useState(false);
  const [cropTarget, setCropTarget] = useState<ProjectAsset | null>(null);

  // Preview object URLs map (revoked cleanly)
  const [previewUrls, setPreviewUrls] = useState<Record<string, string>>({});

  // Feedback state
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  function showToast(msg: string) {
    setToastMsg(msg);
    setTimeout(() => {
      setToastMsg((prev) => (prev === msg ? null : prev));
    }, 3000);
  }

  async function loadWorkspace() {
    setLoading(true);
    setErrorMsg(null);
    try {
      const [proj, assetList] = await Promise.all([
        getProject(projectId),
        listProjectAssets(projectId),
      ]);
      if (!proj) {
        setNotFound(true);
        return;
      }
      setProject(proj);
      setAssets(assetList);
      setName(proj.name);
      setBrief(proj.brief);
      setDesignGoals(proj.design_goals);
      setReviewFocus(proj.review_focus);
      setMaterialNotes(proj.material_notes ?? '');
      setDimensionNotes(proj.dimension_notes ?? '');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '加载项目数据失败');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadWorkspace();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);

  useEffect(() => {
    const urls: Record<string, string> = {};
    for (const asset of assets) {
      urls[asset.asset_id] = URL.createObjectURL(asset.blob);
    }
    setPreviewUrls(urls);
    return () => {
      for (const url of Object.values(urls)) {
        URL.revokeObjectURL(url);
      }
    };
  }, [assets]);

  const draftProject: Project | null = useMemo(() => {
    if (!project) return null;
    return {
      ...project,
      name,
      brief,
      design_goals: designGoals,
      review_focus: reviewFocus,
      material_notes: materialNotes.trim() || undefined,
      dimension_notes: dimensionNotes.trim() || undefined,
    };
  }, [project, name, brief, designGoals, reviewFocus, materialNotes, dimensionNotes]);

  const completeness = useMemo(() => {
    if (!draftProject) return null;
    return evaluateDataCompleteness(draftProject, assets);
  }, [draftProject, assets]);

  function toggleFocus(focus: string) {
    setReviewFocus((prev) =>
      prev.includes(focus) ? prev.filter((item) => item !== focus) : [...prev, focus]
    );
  }

  async function handleSaveBrief(e: React.FormEvent) {
    e.preventDefault();
    if (!draftProject) return;
    if (!name.trim() || !brief.trim()) {
      setErrorMsg('项目名称与 Brief 不能为空');
      return;
    }
    setSavingBrief(true);
    setErrorMsg(null);
    try {
      const saved = await saveProject(draftProject);
      setProject(saved);
      // Toast strictly after IndexedDB write resolves:
      showToast('项目 Brief 与资料说明已保存成功');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '保存项目失败');
    } finally {
      setSavingBrief(false);
    }
  }

  async function handleFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (files.length === 0) return;

    if (assets.length + files.length > MAX_ASSETS_PER_PROJECT) {
      setErrorMsg(`单个项目最多上传 ${MAX_ASSETS_PER_PROJECT} 张设计图片`);
      return;
    }

    setUploading(true);
    setErrorMsg(null);
    try {
      for (const file of files) {
        const validationError = validateImageFile(file);
        if (validationError) {
          throw new Error(validationError);
        }
        const dims = await readImageDimensions(file);
        await addProjectAsset({
          project_id: projectId,
          filename: file.name,
          view_type: uploadViewType,
          mime_type: file.type,
          byte_length: file.size,
          width: dims.width,
          height: dims.height,
          blob: file,
        });
      }
      const refreshed = await listProjectAssets(projectId);
      setAssets(refreshed);
      showToast(`已成功上传 ${files.length} 张设计图片并写入本地 IndexedDB`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '上传图片失败');
    } finally {
      setUploading(false);
    }
  }

  async function handleViewTypeChange(assetId: string, nextView: AssetViewType) {
    try {
      await updateAssetViewType(assetId, nextView);
      const refreshed = await listProjectAssets(projectId);
      setAssets(refreshed);
      showToast('图片视图分类已更新并保存');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '更新视图分类失败');
    }
  }

  async function handleDeleteAsset(assetId: string) {
    try {
      await deleteProjectAsset(assetId);
      const refreshed = await listProjectAssets(projectId);
      setAssets(refreshed);
      showToast('已删除该图片资料');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '删除图片失败');
    }
  }

  async function handleSaveCroppedDetail(cropped: {
    blob: Blob;
    width: number;
    height: number;
    region: CropRegion;
    detailNote: string;
  }) {
    if (!cropTarget) return;
    await addProjectAsset({
      project_id: projectId,
      filename: `局部_${cropTarget.filename.replace(/\.[^.]+$/, '')}.png`,
      view_type: 'detail',
      mime_type: 'image/png',
      byte_length: cropped.blob.size,
      width: cropped.width,
      height: cropped.height,
      blob: cropped.blob,
      source_asset_id: cropTarget.asset_id,
      crop_region: cropped.region,
      detail_note: cropped.detailNote,
    });
    const refreshed = await listProjectAssets(projectId);
    setAssets(refreshed);
    showToast('局部细节图已裁剪并保存至 IndexedDB');
  }

  if (loading) {
    return (
      <main className="mx-auto max-w-6xl px-4 py-12 text-center text-sm text-slate-500">
        正在加载项目工作台...
      </main>
    );
  }

  if (notFound || !project || !completeness) {
    return (
      <main className="mx-auto max-w-4xl px-4 py-12">
        <div className="rounded-xl border border-slate-200 bg-white p-8 text-center">
          <p className="text-base font-medium text-slate-800">未找到该项目</p>
          <Link
            href="/"
            className="mt-4 inline-block rounded-lg bg-slate-900 px-4 py-2 text-sm text-white"
          >
            返回项目列表
          </Link>
        </div>
      </main>
    );
  }

  return (
    <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
      {/* Top breadcrumb & CTA */}
      <div className="mb-5 flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div>
          <div className="flex items-center gap-2 text-xs text-slate-500">
            <Link href="/" className="hover:text-slate-800">
              项目列表
            </Link>
            <span>/</span>
            <span className="font-mono">{project.project_id}</span>
          </div>
          <h1 className="mt-1 text-xl font-semibold text-slate-900">{project.name}</h1>
        </div>
        <div className="flex items-center gap-2.5">
          <Link
            href={`/projects/${project.project_id}/review`}
            aria-disabled={!completeness.canStartReview}
            className={`rounded-lg px-4 py-2 text-sm font-medium transition ${
              completeness.canStartReview
                ? 'bg-blue-600 text-white hover:bg-blue-700'
                : 'pointer-events-none bg-slate-200 text-slate-500'
            }`}
          >
            进入多专家评审工作台 →
          </Link>
        </div>
      </div>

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

      <div className="grid gap-6 lg:grid-cols-3">
        {/* Left 2 Columns: A-02 Brief & A-03 Assets */}
        <div className="space-y-6 lg:col-span-2">
          {/* A-02 Brief 编辑 */}
          <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900">1. 项目 Brief 与设计目标</h2>
              <span className="text-xs text-slate-400">A-02</span>
            </div>

            <form onSubmit={handleSaveBrief} className="mt-4 space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700">项目名称</label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-slate-900 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700">
                  项目 Brief（必需）
                </label>
                <textarea
                  required
                  rows={3}
                  value={brief}
                  onChange={(e) => setBrief(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-slate-900 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700">设计目标</label>
                <textarea
                  rows={2}
                  value={designGoals}
                  onChange={(e) => setDesignGoals(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-slate-900 focus:outline-none"
                />
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    材料说明（可选，支持制造分析）
                  </label>
                  <textarea
                    rows={2}
                    value={materialNotes}
                    onChange={(e) => setMaterialNotes(e.target.value)}
                    placeholder="例如：900D 尼龙面料、YKK #8 拉链..."
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:border-slate-900 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    尺寸资料（可选，支持结构与体验分析）
                  </label>
                  <textarea
                    rows={2}
                    value={dimensionNotes}
                    onChange={(e) => setDimensionNotes(e.target.value)}
                    placeholder="例如：高 42cm × 宽 29cm × 厚 14cm"
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:border-slate-900 focus:outline-none"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-medium text-slate-600">评审重点：</span>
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
                <button
                  type="submit"
                  disabled={savingBrief}
                  className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50"
                >
                  {savingBrief ? '保存中...' : '保存项目信息'}
                </button>
              </div>
            </form>
          </section>

          {/* A-03 资料上传与局部裁剪 */}
          <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  2. 设计图片资料（{assets.length} / {MAX_ASSETS_PER_PROJECT}）
                </h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  支持 PNG / JPG / WebP，二进制图直存本地 IndexedDB；可对拉链、缝线等区域进行原图局部裁剪。
                </p>
              </div>
              <span className="text-xs text-slate-400">A-03</span>
            </div>

            {/* Upload control */}
            <div className="mt-4 flex flex-col gap-3 rounded-lg border border-dashed border-slate-300 bg-slate-50 p-4 sm:flex-row sm:items-center">
              <div className="flex items-center gap-2">
                <label className="text-xs font-medium text-slate-700">视图分类：</label>
                <select
                  value={uploadViewType}
                  onChange={(e) => setUploadViewType(e.target.value as AssetViewType)}
                  className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs focus:border-slate-900 focus:outline-none"
                >
                  {ASSET_VIEW_TYPES.map((vt) => (
                    <option key={vt} value={vt}>
                      {ASSET_VIEW_LABELS[vt]}
                    </option>
                  ))}
                </select>
              </div>
              <label className="inline-flex cursor-pointer items-center justify-center rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-slate-800">
                {uploading ? '上传中...' : '选择图片上传'}
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  multiple
                  disabled={uploading}
                  onChange={handleFileUpload}
                  className="hidden"
                />
              </label>
            </div>

            {/* Asset grid */}
            {assets.length === 0 ? (
              <div className="mt-4 rounded-lg bg-slate-50 py-8 text-center text-xs text-slate-500">
                尚未上传设计图。建议上传正面图、侧面图、背面图与局部细节图。
              </div>
            ) : (
              <div className="mt-4 grid gap-4 sm:grid-cols-2">
                {assets.map((asset) => (
                  <div
                    key={asset.asset_id}
                    className="overflow-hidden rounded-lg border border-slate-200 bg-white"
                  >
                    <div className="relative flex h-44 items-center justify-center bg-slate-100 p-2">
                      {previewUrls[asset.asset_id] && (
                        /* eslint-disable-next-line @next/next/no-img-element */
                        <img
                          src={previewUrls[asset.asset_id]}
                          alt={asset.filename}
                          className="max-h-full max-w-full rounded object-contain"
                        />
                      )}
                      <span className="absolute left-2 top-2 rounded bg-slate-900/80 px-2 py-0.5 text-[10px] font-medium text-white">
                        {ASSET_VIEW_LABELS[asset.view_type]} · v{asset.version}
                      </span>
                      {asset.source_asset_id && (
                        <span className="absolute right-2 top-2 rounded bg-blue-600/90 px-2 py-0.5 text-[10px] font-medium text-white">
                          局部裁剪
                        </span>
                      )}
                    </div>

                    <div className="p-3">
                      <div className="truncate text-xs font-medium text-slate-800" title={asset.filename}>
                        {asset.filename}
                      </div>
                      {asset.detail_note && (
                        <div className="mt-0.5 truncate text-[11px] text-blue-700">
                          说明：{asset.detail_note}
                        </div>
                      )}
                      <div className="mt-1 flex items-center justify-between text-[11px] text-slate-400">
                        <span>
                          {asset.width}×{asset.height} · {formatBytes(asset.byte_length)}
                        </span>
                        <span className="font-mono">{asset.asset_id}</span>
                      </div>

                      <div className="mt-3 flex items-center justify-between gap-2 border-t border-slate-100 pt-2.5">
                        <select
                          value={asset.view_type}
                          onChange={(e) =>
                            handleViewTypeChange(asset.asset_id, e.target.value as AssetViewType)
                          }
                          className="rounded border border-slate-200 px-2 py-1 text-[11px] text-slate-700"
                        >
                          {ASSET_VIEW_TYPES.map((vt) => (
                            <option key={vt} value={vt}>
                              {ASSET_VIEW_LABELS[vt]}
                            </option>
                          ))}
                        </select>

                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setCropTarget(asset)}
                            className="rounded border border-blue-200 bg-blue-50 px-2 py-1 text-[11px] font-medium text-blue-700 hover:bg-blue-100"
                          >
                            裁剪局部
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteAsset(asset.asset_id)}
                            className="text-[11px] text-slate-400 hover:text-rose-600"
                          >
                            删除
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>

        {/* Right Column: A-04 Completeness & A-05 Agent Configs */}
        <div className="space-y-6">
          {/* A-04 资料完整性检查 */}
          <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900">3. 资料缺口检查</h2>
              <span className="text-xs text-slate-400">A-04</span>
            </div>

            <div
              className={`mt-3 rounded-lg p-3 text-xs leading-relaxed ${
                completeness.missingRequired.length > 0
                  ? 'border border-rose-200 bg-rose-50 text-rose-800'
                  : completeness.missingRecommended.length > 0
                    ? 'border border-amber-200 bg-amber-50 text-amber-900'
                    : 'border border-emerald-200 bg-emerald-50 text-emerald-800'
              }`}
            >
              {completeness.limitationSummary}
            </div>

            <ul className="mt-3 space-y-2">
              {completeness.items.map((item) => (
                <li
                  key={item.key}
                  className="flex items-start justify-between gap-2 rounded-lg border border-slate-100 px-3 py-2 text-xs"
                >
                  <div>
                    <div className="font-medium text-slate-800">
                      {item.label}
                      <span className="ml-1.5 text-[10px] font-normal text-slate-400">
                        {item.requirement === 'required'
                          ? '必需'
                          : item.requirement === 'recommended'
                            ? '建议'
                            : '可选'}
                      </span>
                    </div>
                    <div className="mt-0.5 text-[11px] text-slate-500">{item.hint}</div>
                  </div>
                  <span
                    className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium ${
                      item.present
                        ? 'bg-emerald-100 text-emerald-700'
                        : item.requirement === 'required'
                          ? 'bg-rose-100 text-rose-700'
                          : 'bg-amber-100 text-amber-800'
                    }`}
                  >
                    {item.present ? '已提供' : '缺失'}
                  </span>
                </li>
              ))}
            </ul>
          </section>

          {/* A-05 Agent 配置展示 */}
          <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900">4. 专业 Agent 配置</h2>
              <span className="text-xs text-slate-400">A-05</span>
            </div>
            <p className="mt-1 text-[11px] text-slate-500">
              所有模型均由服务端代理调用：结构使用{' '}
              <code className="rounded bg-slate-100 px-1">deepseek-flash</code>，制造/市场使用{' '}
              <code className="rounded bg-slate-100 px-1">qwen3.8-max</code>，体验使用{' '}
              <code className="rounded bg-slate-100 px-1">qwen4-max</code>。
            </p>

            <div className="mt-3 space-y-2.5">
              {AGENT_ROLES.map((role) => {
                const meta = SPECIALIST_AGENTS[role];
                return (
                  <div
                    key={role}
                    className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 text-xs"
                  >
                    <div className="flex items-center justify-between">
                      <span className="flex items-center gap-1.5 font-semibold text-slate-800">
                        <span
                          className="h-2.5 w-2.5 rounded-full"
                          style={{ backgroundColor: meta.badgeColor }}
                        />
                        {meta.name}
                      </span>
                      <span className="rounded bg-white px-1.5 py-0.5 font-mono text-[10px] text-slate-600 ring-1 ring-slate-200">
                        {meta.modelId}
                      </span>
                    </div>
                    <div className="mt-1.5 text-[11px] text-slate-600">
                      关注：{meta.focusAreas.join('、')}
                    </div>
                    <div className="mt-1 text-[11px] text-slate-500">
                      边界：{meta.boundaries}
                    </div>
                  </div>
                );
              })}

              <div className="rounded-lg border border-slate-300 bg-white p-3 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-900">{ORCHESTRATOR_META.name}</span>
                  <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-600">
                    {ORCHESTRATOR_META.modelId}
                  </span>
                </div>
                <div className="mt-1 text-[11px] text-slate-500">
                  边界：{ORCHESTRATOR_META.boundaries}
                </div>
              </div>
            </div>
          </section>
        </div>
      </div>

      {/* Local Detail Crop Modal */}
      {cropTarget && (
        <DetailCropModal
          asset={cropTarget}
          onClose={() => setCropTarget(null)}
          onSaved={handleSaveCroppedDetail}
        />
      )}
    </main>
  );
}
