'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  SCREENING_STATUS_LABELS,
  type IterationTask,
  type ProjectAsset,
} from '@/lib/types/review';

interface VersionCompareTimelineProps {
  assets: ProjectAsset[];
  tasks: IterationTask[];
  selectedBaseAssetId: string;
  onSelectBaseAsset: (assetId: string) => void;
  onUploadRevisedVersion?: (
    parentAssetId: string,
    file: File,
    options?: { note?: string }
  ) => Promise<void>;
}

interface RevisionPair {
  pairId: string;
  label: string;
  sourceAsset: ProjectAsset;
  revisedAsset: ProjectAsset;
  basis: string;
}

export function VersionCompareTimeline({
  assets,
  tasks,
  selectedBaseAssetId,
  onSelectBaseAsset,
  onUploadRevisedVersion,
}: VersionCompareTimelineProps) {
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [changeNote, setChangeNote] = useState('');
  const [uploading, setUploading] = useState(false);
  const [selectedPairId, setSelectedPairId] = useState<string>('');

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

  // Separate root candidate proposals (no parent_asset_id) from child revisions
  const rootAssets = useMemo(() => {
    const idSet = new Set(assets.map((a) => a.asset_id));
    const roots = assets.filter((a) => !a.parent_asset_id || !idSet.has(a.parent_asset_id));
    return roots.length > 0 ? roots : assets;
  }, [assets]);

  useEffect(() => {
    if (rootAssets.length > 0 && !assets.some((a) => a.asset_id === selectedBaseAssetId)) {
      onSelectBaseAsset(rootAssets[0].asset_id);
    }
  }, [rootAssets, assets, selectedBaseAssetId, onSelectBaseAsset]);

  // Build genuine parent -> child version chains (NOT parallel candidate photos!)
  const { versionChains, revisionPairs } = useMemo(() => {
    const assetById = new Map(assets.map((a) => [a.asset_id, a]));
    const childrenMap = new Map<string, ProjectAsset[]>();
    const hasParent = new Set<string>();
    const pairs: RevisionPair[] = [];
    const seenPairKeys = new Set<string>();

    // 1. Explicit parent_asset_id lineage
    for (const asset of assets) {
      if (asset.parent_asset_id && assetById.has(asset.parent_asset_id)) {
        const parent = assetById.get(asset.parent_asset_id)!;
        const list = childrenMap.get(parent.asset_id) ?? [];
        list.push(asset);
        childrenMap.set(parent.asset_id, list);
        hasParent.add(asset.asset_id);

        const key = `${parent.asset_id}->${asset.asset_id}`;
        if (!seenPairKeys.has(key)) {
          seenPairKeys.add(key);
          pairs.push({
            pairId: key,
            label: `${parent.direction_tag || '方案'} (${parent.design_version || 'V1'}) → ${asset.design_version || 'V2'}`,
            sourceAsset: parent,
            revisedAsset: asset,
            basis: asset.screening_reason
              ? `版本演进 · ${asset.screening_reason}`
              : '版本演进关联（父子版本链）',
          });
        }
      }
    }

    // 2. Explicit IterationTask source -> revised links
    for (const task of tasks) {
      if (
        task.source_asset_id &&
        task.revised_asset_id &&
        task.source_asset_id !== task.revised_asset_id &&
        assetById.has(task.source_asset_id) &&
        assetById.has(task.revised_asset_id)
      ) {
        const src = assetById.get(task.source_asset_id)!;
        const rev = assetById.get(task.revised_asset_id)!;
        const key = `${src.asset_id}->${rev.asset_id}`;
        if (!seenPairKeys.has(key)) {
          seenPairKeys.add(key);
          pairs.push({
            pairId: key,
            label: `任务「${task.target_location}」：${src.design_version || 'V1'} → ${rev.design_version || 'V2'}`,
            sourceAsset: src,
            revisedAsset: rev,
            basis: `修改任务（${task.goal}）`,
          });
        }
        if (!hasParent.has(rev.asset_id)) {
          const list = childrenMap.get(src.asset_id) ?? [];
          if (!list.some((x) => x.asset_id === rev.asset_id)) {
            list.push(rev);
            childrenMap.set(src.asset_id, list);
            hasParent.add(rev.asset_id);
          }
        }
      }
    }

    // Collect roots that actually have child revisions (V1 -> V2 -> V3)
    const chains: ProjectAsset[][] = [];
    for (const root of assets) {
      if (hasParent.has(root.asset_id)) continue;
      const firstKids = childrenMap.get(root.asset_id);
      if (!firstKids || firstKids.length === 0) continue;

      const chain: ProjectAsset[] = [root];
      const queue = [...firstKids];
      const visited = new Set<string>([root.asset_id]);
      while (queue.length > 0) {
        const next = queue.shift()!;
        if (visited.has(next.asset_id)) continue;
        visited.add(next.asset_id);
        chain.push(next);
        const nextKids = childrenMap.get(next.asset_id) ?? [];
        queue.push(...nextKids);
      }
      chains.push(chain);
    }

    return { versionChains: chains, revisionPairs: pairs };
  }, [assets, tasks]);

  useEffect(() => {
    if (
      revisionPairs.length > 0 &&
      !revisionPairs.some((p) => p.pairId === selectedPairId)
    ) {
      setSelectedPairId(revisionPairs[revisionPairs.length - 1].pairId);
    }
  }, [revisionPairs, selectedPairId]);

  const selectedBaseAsset = assets.find((a) => a.asset_id === selectedBaseAssetId) ?? null;
  const activePair = revisionPairs.find((p) => p.pairId === selectedPairId) ?? null;

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !selectedBaseAssetId || !onUploadRevisedVersion) return;
    setUploading(true);
    try {
      await onUploadRevisedVersion(selectedBaseAssetId, file, {
        note: changeNote.trim() || undefined,
      });
      setChangeNote('');
    } finally {
      setUploading(false);
    }
  }

  return (
    <div className="space-y-4">
      {/* Step 1: Thumbnail-First Base Proposal Picker + Direct Upload Next Version */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              第 1 步：看图选择要迭代的原方案，上传修改版（V2 / V3）
            </h3>
            <p className="mt-0.5 text-[11px] text-slate-500">
              点击下方任意缩略图锁定要修改的原方案，然后直接上传改稿图（也可在下方修改任务卡片里直接上传）。
            </p>
          </div>
          <span className="text-[11px] text-slate-400">
            共 {rootAssets.length} 个初版候选 · {versionChains.length} 条迭代演进链
          </span>
        </div>

        {rootAssets.length === 0 ? (
          <div className="mt-3 rounded-lg border border-dashed border-slate-200 py-6 text-center text-xs text-slate-400">
            画布尚无方案图片，请先到「设计画布」拖入候选方案图。
          </div>
        ) : (
          <>
            {/* Visual Thumbnail Strip */}
            <div className="mt-3 flex gap-2.5 overflow-x-auto pb-1.5">
              {rootAssets.map((asset, idx) => {
                const isSelected = asset.asset_id === selectedBaseAssetId;
                const taskCount = tasks.filter((t) => t.source_asset_id === asset.asset_id).length;
                const revCount = assets.filter((a) => a.parent_asset_id === asset.asset_id).length;
                const st = asset.screening_status ?? 'exploring';

                return (
                  <button
                    key={asset.asset_id}
                    type="button"
                    onClick={() => onSelectBaseAsset(asset.asset_id)}
                    className={`flex w-32 shrink-0 flex-col rounded-lg border p-2 text-left text-xs transition ${
                      isSelected
                        ? 'border-emerald-600 bg-emerald-50/50 ring-2 ring-emerald-500/30'
                        : 'border-slate-200 bg-slate-50/60 hover:border-slate-300 hover:bg-white'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                        方案 {idx + 1}
                      </span>
                      {st === 'kept' && (
                        <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[9px] font-semibold text-emerald-800">
                          保留
                        </span>
                      )}
                    </div>
                    <div className="mt-1.5 flex h-20 items-center justify-center overflow-hidden rounded bg-white p-1">
                      {urls[asset.asset_id] && (
                        /* eslint-disable-next-line @next/next/no-img-element */
                        <img
                          src={urls[asset.asset_id]}
                          alt={asset.filename}
                          className="max-h-full max-w-full object-contain"
                        />
                      )}
                    </div>
                    <div className="mt-1.5 truncate text-[11px] font-medium text-slate-800">
                      {asset.direction_tag || '未分类方向'}
                    </div>
                    <div className="mt-0.5 flex items-center justify-between text-[10px] text-slate-400">
                      <span>任务 {taskCount}</span>
                      <span className={revCount > 0 ? 'font-semibold text-emerald-700' : ''}>
                        改稿 {revCount}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Action bar for currently selected thumbnail */}
            {selectedBaseAsset && onUploadRevisedVersion && (
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2.5 rounded-lg border border-emerald-200 bg-emerald-50/40 p-3 text-xs">
                <div className="flex items-center gap-2.5">
                  {urls[selectedBaseAsset.asset_id] && (
                    /* eslint-disable-next-line @next/next/no-img-element */
                    <img
                      src={urls[selectedBaseAsset.asset_id]}
                      alt={selectedBaseAsset.filename}
                      className="h-10 w-10 rounded border border-emerald-200 bg-white object-contain p-0.5"
                    />
                  )}
                  <div>
                    <div className="font-semibold text-slate-900">
                      已选原方案：{selectedBaseAsset.direction_tag || '初版方案'}（{selectedBaseAsset.design_version || 'V1'}）
                    </div>
                    <div className="text-[11px] text-slate-500">
                      上传的新图将自动建立 V1 → V2 演进关联，并在下方生成修改前后对比
                    </div>
                  </div>
                </div>

                <div className="flex flex-1 flex-wrap items-center justify-end gap-2">
                  <input
                    type="text"
                    value={changeNote}
                    onChange={(e) => setChangeNote(e.target.value)}
                    placeholder="选填：本次修改了什么（如：加宽提手、简化前袋）"
                    className="min-w-[200px] flex-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs focus:border-emerald-600 focus:outline-none sm:max-w-xs"
                  />
                  <label className="shrink-0 cursor-pointer rounded-lg bg-emerald-700 px-3.5 py-1.5 text-xs font-semibold text-white transition hover:bg-emerald-800">
                    {uploading ? '上传中...' : '+ 上传修改版 (V2/V3)'}
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      disabled={uploading}
                      onChange={handleFileChange}
                      className="hidden"
                    />
                  </label>
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {/* Step 2: Version Timeline Strip (ONLY genuine V1 -> V2 -> V3 lineages) */}
      {versionChains.length > 0 && (
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
          <h3 className="text-sm font-semibold text-slate-900">
            设计版本演进时间轴（{versionChains.length} 条演进链）
          </h3>

          <div className="mt-3 space-y-3">
            {versionChains.map((chain, chainIdx) => (
              <div
                key={chain[0].asset_id}
                className="rounded-lg border border-slate-200 bg-slate-50/50 p-3"
              >
                <div className="mb-2 flex items-center justify-between text-[11px] text-slate-500">
                  <span className="font-semibold text-slate-700">
                    演进链 {chainIdx + 1} · {chain[0].direction_tag || '未分类方向'}
                  </span>
                  <span>共 {chain.length} 个版本</span>
                </div>

                <div className="flex items-center gap-2 overflow-x-auto pb-1">
                  {chain.map((asset, idx) => {
                    const st = asset.screening_status ?? 'exploring';
                    return (
                      <div key={asset.asset_id} className="flex shrink-0 items-center gap-2">
                        <div className="flex w-40 flex-col rounded-lg border border-slate-200 bg-white p-2.5 text-xs shadow-2xs">
                          <div className="flex items-center justify-between gap-1">
                            <span
                              className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                                idx === 0
                                  ? 'bg-slate-800 text-white'
                                  : 'bg-emerald-700 text-white'
                              }`}
                            >
                              {asset.design_version || (idx === 0 ? 'V1' : `V${idx + 1}`)}
                            </span>
                            <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-600">
                              {SCREENING_STATUS_LABELS[st]}
                            </span>
                          </div>
                          <div className="mt-2 flex h-24 items-center justify-center overflow-hidden rounded bg-slate-50 p-1">
                            {urls[asset.asset_id] && (
                              /* eslint-disable-next-line @next/next/no-img-element */
                              <img
                                src={urls[asset.asset_id]}
                                alt={asset.filename}
                                className="max-h-full max-w-full object-contain"
                              />
                            )}
                          </div>
                          <div className="mt-1.5 truncate text-[11px] font-medium text-slate-800">
                            {idx === 0 ? '初版原方案' : asset.screening_reason || '迭代修改版'}
                          </div>
                        </div>
                        {idx < chain.length - 1 && (
                          <span className="text-sm font-bold text-emerald-600">→</span>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Step 3: Genuine Before / After Side-by-Side Comparison */}
      {activePair && (
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">修改前后方案并排对比</h3>
              <p className="mt-0.5 text-[11px] text-slate-500">对比依据：{activePair.basis}</p>
            </div>

            {revisionPairs.length > 1 && (
              <select
                value={selectedPairId}
                onChange={(e) => setSelectedPairId(e.target.value)}
                className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
              >
                {revisionPairs.map((pair) => (
                  <option key={pair.pairId} value={pair.pairId}>
                    {pair.label}
                  </option>
                ))}
              </select>
            )}
          </div>

          <div className="mt-3 grid gap-4 sm:grid-cols-2">
            {[
              {
                title: '修改前（原方案）',
                asset: activePair.sourceAsset,
                badge: 'bg-slate-200 text-slate-700',
              },
              {
                title: '修改后（新版本）',
                asset: activePair.revisedAsset,
                badge: 'bg-emerald-100 text-emerald-800',
              },
            ].map((side) => (
              <div
                key={side.title}
                className="rounded-lg border border-slate-200 bg-slate-50/60 p-3"
              >
                <div className="mb-2 flex items-center justify-between text-xs">
                  <span className={`rounded px-2 py-0.5 text-[10px] font-semibold ${side.badge}`}>
                    {side.title}
                  </span>
                  <span className="text-[11px] text-slate-500">
                    {side.asset.design_version || 'V1'} · {side.asset.direction_tag || '未分类'}
                  </span>
                </div>
                <div className="flex h-56 items-center justify-center rounded bg-white p-2">
                  {urls[side.asset.asset_id] && (
                    /* eslint-disable-next-line @next/next/no-img-element */
                    <img
                      src={urls[side.asset.asset_id]}
                      alt={side.asset.filename}
                      className="max-h-full max-w-full object-contain"
                    />
                  )}
                </div>
                {side.asset.screening_reason && (
                  <p className="mt-2 text-[11px] text-slate-600">
                    改动说明：{side.asset.screening_reason}
                  </p>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
