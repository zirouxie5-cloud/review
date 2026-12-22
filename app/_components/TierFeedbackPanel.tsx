'use client';

import { useState } from 'react';
import {
  FEEDBACK_TIER_META,
  FEEDBACK_TIERS,
  type FeedbackTier,
  type ProjectAsset,
  type TierFeedback,
} from '@/lib/types/review';

interface TierFeedbackPanelProps {
  assets: ProjectAsset[];
  feedbacks: TierFeedback[];
  onAddFeedback: (input: {
    tier: FeedbackTier;
    author: string;
    asset_id?: string;
    content: string;
  }) => Promise<void>;
  onPromoteToCriterion: (feedback: TierFeedback) => Promise<void>;
  onDeleteFeedback: (feedbackId: string) => Promise<void>;
}

export function TierFeedbackPanel({
  assets,
  feedbacks,
  onAddFeedback,
  onPromoteToCriterion,
  onDeleteFeedback,
}: TierFeedbackPanelProps) {
  const [tier, setTier] = useState<FeedbackTier>('client');
  const [author, setAuthor] = useState('');
  const [assetId, setAssetId] = useState<string>('');
  const [content, setContent] = useState('');
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!content.trim()) return;
    setSubmitting(true);
    try {
      await onAddFeedback({
        tier,
        author: author.trim() || FEEDBACK_TIER_META[tier].label,
        asset_id: assetId || undefined,
        content: content.trim(),
      });
      setContent('');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-4">
      {/* 4-tier input form */}
      <form
        onSubmit={handleSubmit}
        className="space-y-2.5 rounded-lg border border-slate-200 bg-slate-50/80 p-3.5 text-xs"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-semibold text-slate-700">评审层级：</span>
            {FEEDBACK_TIERS.map((t) => {
              const meta = FEEDBACK_TIER_META[t];
              const active = tier === t;
              return (
                <button
                  key={t}
                  type="button"
                  onClick={() => setTier(t)}
                  className={`rounded-full px-2.5 py-1 text-[11px] font-medium transition ${
                    active
                      ? 'bg-slate-900 text-white'
                      : `${meta.bgClass} ${meta.textClass} hover:opacity-85`
                  }`}
                >
                  {meta.label}
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-2">
            <input
              type="text"
              value={author}
              onChange={(e) => setAuthor(e.target.value)}
              placeholder="发言人（可选）"
              className="w-28 rounded border border-slate-300 bg-white px-2 py-1 text-xs"
            />
            <select
              value={assetId}
              onChange={(e) => setAssetId(e.target.value)}
              className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
            >
              <option value="">关联整项目</option>
              {assets.map((a) => (
                <option key={a.asset_id} value={a.asset_id}>
                  {a.design_version ? `[${a.design_version}] ` : ''}
                  {a.filename}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex gap-2">
          <input
            type="text"
            value={content}
            onChange={(e) => setContent(e.target.value)}
            placeholder="录入团队讨论、客户要求或结构/工艺师真实评审反馈（例如：客户希望正面更偏向都市商务简约，不要太户外运动感）"
            className="flex-1 rounded border border-slate-300 bg-white px-3 py-1.5 text-xs focus:border-slate-900 focus:outline-none"
          />
          <button
            type="submit"
            disabled={submitting || !content.trim()}
            className="shrink-0 rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-40"
          >
            录入反馈
          </button>
        </div>
      </form>

      {/* Feedback list */}
      {feedbacks.length === 0 ? (
        <div className="rounded-lg border border-dashed border-slate-200 py-6 text-center text-xs text-slate-400">
          尚未录入跨层级真实反馈。录入后可与 AI 四专家意见共同参与「主协调整合」，并可一键沉淀为「动态判断标准」。
        </div>
      ) : (
        <div className="space-y-2">
          {feedbacks.map((fb) => {
            const meta = FEEDBACK_TIER_META[fb.tier];
            const linkedAsset = assets.find((a) => a.asset_id === fb.asset_id);
            return (
              <div
                key={fb.feedback_id}
                className="flex flex-wrap items-start justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-xs"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span
                      className={`rounded px-2 py-0.5 text-[10px] font-semibold ${meta.bgClass} ${meta.textClass}`}
                    >
                      {meta.label}
                    </span>
                    <span className="font-medium text-slate-700">{fb.author}</span>
                    {linkedAsset && (
                      <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-500">
                        关联：{linkedAsset.design_version ? `${linkedAsset.design_version} · ` : ''}
                        {linkedAsset.filename}
                      </span>
                    )}
                    <span className="text-[10px] text-slate-400">
                      {new Date(fb.created_at).toLocaleString('zh-CN')}
                    </span>
                  </div>
                  <p className="mt-1.5 text-slate-800">{fb.content}</p>
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  {fb.promoted_to_criterion_id ? (
                    <span className="rounded bg-emerald-50 px-2 py-0.5 text-[10px] font-medium text-emerald-700">
                      ✓ 已沉淀为标准
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void onPromoteToCriterion(fb)}
                      className="rounded border border-blue-200 bg-blue-50 px-2 py-0.5 text-[11px] font-medium text-blue-700 hover:bg-blue-100"
                    >
                      沉淀为判断标准
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void onDeleteFeedback(fb.feedback_id)}
                    className="text-[11px] text-slate-400 hover:text-rose-600"
                  >
                    删除
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
