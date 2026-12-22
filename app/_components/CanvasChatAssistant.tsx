'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { compressImageForModel } from '@/lib/canvas/image-cropper';
import {
  CRITERION_PRIORITY_LABELS,
  FEEDBACK_TIER_META,
  type Project,
  type ProjectAsset,
  type ProjectCriterion,
  type TierFeedback,
} from '@/lib/types/review';

interface StructuredChatReply {
  conclusion: string;
  highlights: string[];
  risks: string[];
  actions: string[];
  verification_note?: string;
}

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  structured?: StructuredChatReply;
  attachedFilenames?: string[];
  createdAt: string;
}

interface CanvasChatAssistantProps {
  project: Project;
  selectedAssets: ProjectAsset[];
  criteria: ProjectCriterion[];
  feedbacks: TierFeedback[];
}

export function CanvasChatAssistant({
  project,
  selectedAssets,
  criteria,
  feedbacks,
}: CanvasChatAssistantProps) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [thumbUrls, setThumbUrls] = useState<Record<string, string>>({});
  const scrollRef = useRef<HTMLDivElement | null>(null);

  // Maintain object URLs for currently selected image thumbnails
  useEffect(() => {
    const map: Record<string, string> = {};
    for (const a of selectedAssets) {
      map[a.asset_id] = URL.createObjectURL(a.blob);
    }
    setThumbUrls(map);
    return () => {
      for (const u of Object.values(map)) URL.revokeObjectURL(u);
    };
  }, [selectedAssets]);

  // Auto-scroll to latest message
  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, sending]);

  const confirmedCriteria = useMemo(
    () => criteria.filter((c) => c.confirmed),
    [criteria]
  );

  const quickPrompts = useMemo(() => {
    if (selectedAssets.length >= 2) {
      return [
        '对比这几套方案在造型、定位与落地性上的优劣',
        '哪一套最符合当前项目判断标准？给出取舍建议',
        '这几套方案有哪些局部元素可以组合融合？',
      ];
    }
    if (selectedAssets.length === 1) {
      return [
        '对照项目判断标准，分析这套方案的亮点与不足',
        '指出这款包在结构、工艺或背负体验上的潜在风险',
        '如果要往下一版深化，最优先应该改哪 3 处？',
      ];
    }
    return [
      '根据当前项目 Brief 和判断标准，给我 3 个差异化探索方向',
      '梳理当前判断标准里最容易产生冲突的两个维度',
    ];
  }, [selectedAssets.length]);

  async function handleSend(overrideText?: string) {
    const question = (overrideText ?? input).trim();
    if (!question || sending) return;

    setErrorMsg(null);
    const userMsg: ChatMessage = {
      id: `msg-${Date.now()}-u`,
      role: 'user',
      content: question,
      attachedFilenames: selectedAssets.map((a) => a.filename),
      createdAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    };

    const nextHistory = [...messages, userMsg];
    setMessages(nextHistory);
    if (!overrideText) setInput('');
    setSending(true);

    try {
      // Compress up to 4 selected images for multimodal vision chat
      const targetImages = selectedAssets.slice(0, 4);
      const encodedImages = [];
      for (const asset of targetImages) {
        const compressed = await compressImageForModel(asset.blob, 1200, 0.82);
        encodedImages.push({
          assetId: asset.asset_id,
          filename: asset.filename,
          directionTag: asset.direction_tag,
          designVersion: asset.design_version,
          mimeType: compressed.mimeType,
          byteLength: compressed.byteLength,
          base64: compressed.base64,
        });
      }

      const res = await fetch('/api/canvas/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectId: project.project_id,
          projectName: project.name,
          brief: project.brief,
          designGoals: project.design_goals,
          materialNotes: project.material_notes || '',
          dimensionNotes: project.dimension_notes || '',
          persona: 'general',
          criteria: confirmedCriteria.map((c) => ({
            dimension: c.dimension,
            description: c.description,
            priority: CRITERION_PRIORITY_LABELS[c.priority],
          })),
          feedbacks: feedbacks.slice(0, 6).map((f) => ({
            tier: FEEDBACK_TIER_META[f.tier].label,
            author: f.author,
            content: f.content,
          })),
          images: encodedImages,
          messages: nextHistory.map((m) => ({ role: m.role, content: m.content })),
        }),
      });

      const data = (await res.json().catch(() => ({}))) as {
        reply?: string;
        structured?: StructuredChatReply;
        error?: string;
      };
      if (!res.ok || (!data.reply && !data.structured)) {
        throw new Error(data.error || 'AI 暂时无法回复，请稍后重试');
      }

      const aiMsg: ChatMessage = {
        id: `msg-${Date.now()}-a`,
        role: 'assistant',
        content: data.reply || data.structured?.conclusion || '',
        structured: data.structured,
        createdAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      };
      setMessages((prev) => [...prev, aiMsg]);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '发送失败');
    } finally {
      setSending(false);
    }
  }

  return (
    <aside className="flex h-[638px] flex-col rounded-xl border border-slate-200 bg-white shadow-xs">
      {/* Header + Persona Switcher */}
      <div className="border-b border-slate-100 p-3.5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-slate-900">AI 设计对话助手</h2>
          {messages.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setMessages([]);
                setErrorMsg(null);
              }}
              className="text-[11px] text-slate-400 hover:text-slate-600"
            >
              清空对话
            </button>
          )}
        </div>
      </div>

      {/* Active Selected Images Context Bar */}
      <div className="border-b border-slate-100 bg-slate-50/70 px-3.5 py-2 text-[11px]">
        {selectedAssets.length === 0 ? (
          <div className="text-slate-500">
            未选中图片 · 在左侧画布点选/框选 1~4 张方案图即可带图提问（已自动关联 {confirmedCriteria.length} 条判断标准）
          </div>
        ) : (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[10px] font-medium text-emerald-800">
              <span>
                已挂载 {selectedAssets.length} 张画布方案图
                {selectedAssets.length > 4 ? '（本次发送前 4 张）' : ''}
              </span>
              <span className="text-slate-400">{confirmedCriteria.length} 条标准已注入</span>
            </div>
            <div className="flex gap-1.5 overflow-x-auto pb-0.5">
              {selectedAssets.slice(0, 4).map((asset) => (
                <div
                  key={asset.asset_id}
                  className="flex shrink-0 items-center gap-1.5 rounded-md border border-emerald-200 bg-white px-1.5 py-1"
                >
                  {thumbUrls[asset.asset_id] && (
                    /* eslint-disable-next-line @next/next/no-img-element */
                    <img
                      src={thumbUrls[asset.asset_id]}
                      alt={asset.filename}
                      className="h-6 w-6 rounded object-cover"
                    />
                  )}
                  <span className="max-w-[90px] truncate text-[10px] font-medium text-slate-700">
                    {asset.filename}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Scrollable Chat History */}
      <div ref={scrollRef} className="flex-1 space-y-3 overflow-y-auto p-3.5 text-xs">
        {messages.length === 0 ? (
          <div className="space-y-3 pt-2">
            <div className="rounded-xl bg-slate-50 p-3 leading-relaxed text-slate-600">
              你好！我会自动读取当前项目的 <strong>Brief</strong>、
              <strong>已启用的判断标准</strong> 以及你在画布上选中的方案图片。选中图片后可以直接向我提问，或点下方快捷问题开始：
            </div>

            <div className="space-y-1.5">
              <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                快捷提问
              </div>
              {quickPrompts.map((q) => (
                <button
                  key={q}
                  type="button"
                  disabled={sending}
                  onClick={() => void handleSend(q)}
                  className="block w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-left text-[11px] text-slate-700 transition hover:border-emerald-300 hover:bg-emerald-50/40 hover:text-emerald-900"
                >
                  {q}
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((msg) => (
            <div
              key={msg.id}
              className={`flex flex-col ${msg.role === 'user' ? 'items-end' : 'items-start'}`}
            >
              {msg.role === 'user' && msg.attachedFilenames && msg.attachedFilenames.length > 0 && (
                <div className="mb-1 text-[10px] text-slate-400">
                  附带 {msg.attachedFilenames.length} 张图
                </div>
              )}
              {msg.role === 'assistant' && msg.structured ? (
                <div className="w-full space-y-2 rounded-xl border border-slate-200 bg-slate-50/90 p-3 text-slate-800">
                  {/* Core Conclusion */}
                  <div className="text-xs font-semibold leading-snug text-slate-900">
                    {msg.structured.conclusion}
                  </div>

                  {/* Highlights */}
                  {msg.structured.highlights.length > 0 && (
                    <div className="space-y-1 border-t border-slate-200/70 pt-1.5">
                      <div className="text-[10px] font-semibold text-emerald-700">亮点</div>
                      <ul className="space-y-0.5 text-[11px] text-slate-700">
                        {msg.structured.highlights.map((item, idx) => (
                          <li key={idx} className="flex items-start gap-1.5">
                            <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-500" />
                            <span>{item}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {/* Risks / Gaps */}
                  {msg.structured.risks.length > 0 && (
                    <div className="space-y-1 border-t border-slate-200/70 pt-1.5">
                      <div className="text-[10px] font-semibold text-rose-700">风险 / 不足</div>
                      <ul className="space-y-0.5 text-[11px] text-slate-700">
                        {msg.structured.risks.map((item, idx) => (
                          <li key={idx} className="flex items-start gap-1.5">
                            <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-rose-500" />
                            <span>{item}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {/* Next Actions */}
                  {msg.structured.actions.length > 0 && (
                    <div className="space-y-1 border-t border-slate-200/70 pt-1.5">
                      <div className="text-[10px] font-semibold text-blue-700">建议行动</div>
                      <ol className="space-y-0.5 text-[11px] text-slate-700">
                        {msg.structured.actions.map((item, idx) => (
                          <li key={idx} className="flex items-start gap-1.5">
                            <span className="shrink-0 font-mono text-[10px] font-semibold text-blue-600">
                              {idx + 1}.
                            </span>
                            <span>{item}</span>
                          </li>
                        ))}
                      </ol>
                    </div>
                  )}

                  {/* Verification Note */}
                  {msg.structured.verification_note && (
                    <div className="rounded-md bg-amber-50/90 px-2 py-1 text-[10px] text-amber-800">
                      待验证：{msg.structured.verification_note}
                    </div>
                  )}
                </div>
              ) : (
                <div
                  className={`max-w-[92%] whitespace-pre-wrap rounded-xl px-3 py-2 leading-relaxed ${
                    msg.role === 'user'
                      ? 'bg-emerald-700 text-white'
                      : 'border border-slate-200 bg-slate-50 text-slate-800'
                  }`}
                >
                  {msg.content}
                </div>
              )}
              <span className="mt-1 text-[10px] text-slate-400">
                {msg.role === 'assistant' ? `AI 助手 · ${msg.createdAt}` : msg.createdAt}
              </span>
            </div>
          ))
        )}

        {sending && (
          <div className="flex items-start">
            <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-slate-500">
              AI 正在结合画布图片与判断标准思考中...
            </div>
          </div>
        )}

        {errorMsg && (
          <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-[11px] text-rose-700">
            {errorMsg}
          </div>
        )}
      </div>

      {/* Bottom Input Composer */}
      <div className="border-t border-slate-100 p-3">
        <div className="flex items-end gap-2">
          <textarea
            rows={2}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void handleSend();
              }
            }}
            placeholder={
              selectedAssets.length > 0
                ? `针对选中的 ${selectedAssets.length} 张图提问...（Enter 发送）`
                : '输入设计问题，或在画布选中图片后提问...（Enter 发送）'
            }
            className="flex-1 resize-none rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs focus:border-emerald-600 focus:outline-none"
          />
          <button
            type="button"
            disabled={sending || !input.trim()}
            onClick={() => void handleSend()}
            className="shrink-0 rounded-lg bg-emerald-700 px-3 py-2 text-xs font-semibold text-white transition hover:bg-emerald-800 disabled:opacity-40"
          >
            {sending ? '…' : '发送'}
          </button>
        </div>
      </div>
    </aside>
  );
}
