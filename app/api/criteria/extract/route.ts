import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { callDeepSeekChat, DeepSeekApiError } from '@/lib/ai/deepseek-client';
import { extractJsonObject } from '@/lib/ai/prompts';
import type { CriterionPriority, CriterionSourceType, ProjectCriterion } from '@/lib/types/review';

export const maxDuration = 60;

const ExtractCriteriaBodySchema = z.object({
  projectId: z.string().min(1),
  brief: z.string().min(1),
  designGoals: z.string().optional(),
  materialNotes: z.string().optional(),
  dimensionNotes: z.string().optional(),
  tierFeedbacks: z
    .array(
      z.object({
        tier: z.string(),
        author: z.string().optional(),
        content: z.string(),
      })
    )
    .default([]),
});

function normalizeSourceType(val: unknown): CriterionSourceType {
  if (typeof val !== 'string') return 'requirement';
  const s = val.toLowerCase();
  if (s.includes('client') || s.includes('feedback') || s.includes('客户') || s.includes('反馈') || s.includes('团队')) {
    return 'client_feedback';
  }
  if (s.includes('domain') || s.includes('knowledge') || s.includes('专业') || s.includes('工艺') || s.includes('结构')) {
    return 'domain_knowledge';
  }
  return 'requirement';
}

function normalizePriority(val: unknown): CriterionPriority {
  if (typeof val !== 'string') return 'important';
  const s = val.toLowerCase();
  if (s === 'core' || s.includes('核心') || s.includes('高')) return 'core';
  if (s === 'general' || s.includes('一般') || s.includes('低')) return 'general';
  return 'important';
}

export async function POST(req: NextRequest) {
  try {
    const rawBody = await req.json().catch(() => null);
    const parsed = ExtractCriteriaBodySchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: '请求参数不合法', details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const { projectId, brief, designGoals, materialNotes, dimensionNotes, tierFeedbacks } =
      parsed.data;

    const systemPrompt = [
      '你是一名资深工业设计评审标准架构师。',
      '请根据提供的项目 Brief、设计目标、材料/尺寸说明以及团队/客户真实反馈，提炼 4~6 条可执行、可验证的「项目判断标准」。',
      '每条标准必须标明依据来源 source_type（requirement | client_feedback | domain_knowledge）、简明来源说明 source_detail（如：需求文件 / 客户反馈 / 专业知识·待验证）以及优先级 priority（core | important | general）。',
      '请严格返回 JSON：',
      '{',
      '  "criteria": [',
      '    {',
      '      "dimension": "简短维度名，如：目标用户适配 / 收纳功能 / 材料工艺 / 背负结构",',
      '      "description": "一句话清晰判断标准（35字以内）",',
      '      "source_type": "requirement | client_feedback | domain_knowledge",',
      '      "source_detail": "需求文件 / 客户反馈 / 专业知识·待验证",',
      '      "priority": "core | important | general"',
      '    }',
      '  ]',
      '}',
    ].join('\n');

    const feedbackBlock =
      tierFeedbacks.length > 0
        ? `\n已录入的跨层级真实反馈：\n${tierFeedbacks
            .map((f) => `- [${f.tier}${f.author ? `/${f.author}` : ''}] ${f.content}`)
            .join('\n')}`
        : '';

    const userText = [
      `项目 Brief：${brief}`,
      designGoals ? `设计目标：${designGoals}` : '',
      materialNotes ? `材料说明：${materialNotes}` : '',
      dimensionNotes ? `尺寸资料：${dimensionNotes}` : '',
      feedbackBlock,
      '\n请提炼 4~6 条结构化项目判断标准 JSON。',
    ]
      .filter(Boolean)
      .join('\n');

    const chatRes = await callDeepSeekChat({
      provider: 'deepseek',
      model: 'deepseek-flash',
      systemPrompt,
      userText,
      temperature: 0.2,
      timeoutMs: 45000,
      jsonMode: true,
    });

    const rawJson = extractJsonObject(chatRes.content);
    const list = Array.isArray(rawJson)
      ? rawJson
      : rawJson && typeof rawJson === 'object' && Array.isArray((rawJson as { criteria?: unknown[] }).criteria)
        ? (rawJson as { criteria: unknown[] }).criteria
        : [];

    const now = new Date().toISOString();
    const criteria: ProjectCriterion[] = list
      .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
      .map((item, idx) => ({
        criterion_id: `CRIT-${Date.now().toString(36).toUpperCase().slice(-4)}-${String(idx + 1).padStart(2, '0')}`,
        project_id: projectId,
        dimension: String(item.dimension || `判断维度 ${idx + 1}`).trim(),
        description: String(item.description || item.content || '').trim(),
        source_type: normalizeSourceType(item.source_type),
        source_detail: String(item.source_detail || '需求文件').trim(),
        priority: normalizePriority(item.priority),
        confirmed: true,
        created_at: now,
        updated_at: now,
      }))
      .filter((c) => c.description.length > 0);

    return NextResponse.json({ criteria });
  } catch (error) {
    const status =
      error instanceof DeepSeekApiError && error.statusCode ? error.statusCode : 502;
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'AI 提取项目判断标准失败' },
      { status }
    );
  }
}
