import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { callDeepSeekChat, DeepSeekApiError } from '@/lib/ai/deepseek-client';
import { extractJsonObject } from '@/lib/ai/prompts';

export const maxDuration = 60;

export interface StructuredChatReply {
  conclusion: string;
  highlights: string[];
  risks: string[];
  actions: string[];
  verification_note?: string;
}

const ChatMessageSchema = z.object({
  role: z.enum(['user', 'assistant']),
  content: z.string().min(1),
});

const CanvasChatBodySchema = z.object({
  projectId: z.string().min(1),
  projectName: z.string().optional().default(''),
  brief: z.string().optional().default(''),
  designGoals: z.string().optional().default(''),
  materialNotes: z.string().optional().default(''),
  dimensionNotes: z.string().optional().default(''),
  persona: z
    .enum(['general', 'structure', 'manufacturing', 'market', 'experience'])
    .default('general'),
  criteria: z
    .array(
      z.object({
        dimension: z.string(),
        description: z.string(),
        priority: z.string().optional(),
      })
    )
    .optional()
    .default([]),
  feedbacks: z
    .array(
      z.object({
        tier: z.string(),
        author: z.string(),
        content: z.string(),
      })
    )
    .optional()
    .default([]),
  images: z
    .array(
      z.object({
        assetId: z.string().min(1),
        filename: z.string().optional(),
        directionTag: z.string().optional(),
        designVersion: z.string().optional(),
        mimeType: z.string().default('image/jpeg'),
        byteLength: z.number().nonnegative().default(0),
        base64: z.string().min(1),
      })
    )
    .optional()
    .default([]),
  messages: z.array(ChatMessageSchema).min(1, '请输入提问内容'),
});

function toShortStringList(value: unknown, maxItems = 3): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => String(item ?? '').trim())
    .filter((s) => s.length > 0)
    .slice(0, maxItems);
}

export async function POST(req: NextRequest) {
  try {
    const rawBody = await req.json().catch(() => null);
    const parsed = CanvasChatBodySchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: '请求参数不合法', details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const {
      projectName,
      brief,
      designGoals,
      materialNotes,
      dimensionNotes,
      criteria,
      feedbacks,
      images,
      messages,
    } = parsed.data;

    const systemPrompt = [
      '你是工业设计与箱包产品设计对话助手。',
      '你的回答必须极度精炼、结构化，禁止输出长段落或空泛寒暄。',
      '严格只返回一个 JSON 对象，字段规范如下：',
      '{',
      '  "conclusion": "一句话直接回答核心结论（不超过30字）",',
      '  "highlights": ["设计亮点或符合标准之处（最多3条，每条不超过24字）"],',
      '  "risks": ["潜在问题、风险或与标准偏差（最多3条，每条不超过24字）"],',
      '  "actions": ["具体可执行的下一步建议（最多3条，每条不超过26字）"],',
      '  "verification_note": "画面不可见的克重/材质/内部结构等需打样或资料验证的一句话提示（不超过26字，可留空）"',
      '}',
      '规则：',
      '1. 如果选中多张图，请在要点开头标明图号或方案名（如「方案1：…」）；',
      '2. 若某项确实不适用，返回空数组 []，绝不凑字数；',
      '3. 禁止使用 Markdown 标题、加粗星号或大段解释。',
    ].join('\n');

    const contextBlocks: string[] = [];
    if (projectName) contextBlocks.push(`【项目名称】${projectName}`);
    if (brief.trim()) contextBlocks.push(`【项目 Brief】${brief.trim()}`);
    if (designGoals.trim()) contextBlocks.push(`【设计目标】${designGoals.trim()}`);
    if (materialNotes.trim()) contextBlocks.push(`【材料说明】${materialNotes.trim()}`);
    if (dimensionNotes.trim()) contextBlocks.push(`【尺寸约束】${dimensionNotes.trim()}`);

    if (criteria.length > 0) {
      contextBlocks.push(
        '【当前已启用的项目判断标准】\n' +
          criteria
            .map(
              (c, idx) =>
                `${idx + 1}. [${c.priority || '重要'}] ${c.dimension}：${c.description}`
            )
            .join('\n')
      );
    }

    if (feedbacks.length > 0) {
      contextBlocks.push(
        '【近期真实评审反馈】\n' +
          feedbacks
            .slice(0, 6)
            .map((f) => `- (${f.tier} · ${f.author}) ${f.content}`)
            .join('\n')
      );
    }

    if (images.length > 0) {
      contextBlocks.push(
        '【本次用户选中的画布方案图】\n' +
          images
            .map(
              (img, idx) =>
                `- 图 ${idx + 1}: ${img.filename || img.assetId}（方向：${img.directionTag || '未分类'}，版本：${img.designVersion || 'V1'}）`
            )
            .join('\n')
      );
    } else {
      contextBlocks.push('【本次选中的画布方案图】暂未选中具体图片');
    }

    const recentMessages = messages.slice(-6);
    const historyLines = recentMessages
      .slice(0, -1)
      .map((m) => `${m.role === 'user' ? '设计师' : 'AI'}：${m.content}`);
    const latestQuestion = recentMessages[recentMessages.length - 1].content;

    const userText = [
      ...contextBlocks,
      historyLines.length > 0 ? `\n【历史对话】\n${historyLines.join('\n')}` : '',
      `\n【本轮设计师提问】\n${latestQuestion}`,
      '\n请严格按上述 JSON 结构精炼输出。',
    ]
      .filter(Boolean)
      .join('\n');

    const chatRes = await callDeepSeekChat({
      provider: 'qwen',
      model: 'qwen3.8-max',
      systemPrompt,
      userText,
      images: images.length > 0 ? images.slice(0, 4) : undefined,
      temperature: 0.25,
      timeoutMs: 55000,
      jsonMode: true,
    });

    let structured: StructuredChatReply;
    try {
      const rawJson = extractJsonObject(chatRes.content) as Record<string, unknown>;
      structured = {
        conclusion: String(rawJson?.conclusion || '已完成分析').trim(),
        highlights: toShortStringList(rawJson?.highlights, 3),
        risks: toShortStringList(rawJson?.risks, 3),
        actions: toShortStringList(rawJson?.actions, 3),
        verification_note: String(rawJson?.verification_note || '').trim() || undefined,
      };
    } catch {
      const fallbackText = chatRes.content.trim().slice(0, 120);
      structured = {
        conclusion: fallbackText || '已完成分析',
        highlights: [],
        risks: [],
        actions: [],
      };
    }

    const plainSummary = [
      structured.conclusion,
      ...structured.actions.map((a) => `建议：${a}`),
    ]
      .filter(Boolean)
      .join('；');

    return NextResponse.json({
      reply: plainSummary,
      structured,
      model: 'qwen3.8-max',
      answeredAt: new Date().toISOString(),
    });
  } catch (error) {
    const status =
      error instanceof DeepSeekApiError && error.statusCode ? error.statusCode : 502;
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'AI 对话助手调用失败' },
      { status }
    );
  }
}
