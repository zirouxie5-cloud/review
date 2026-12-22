import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { SPECIALIST_AGENTS } from '@/lib/ai/agent-configs';
import { callDeepSeekChat, DeepSeekApiError } from '@/lib/ai/deepseek-client';
import {
  buildSpecialistSystemPrompt,
  buildSpecialistUserPrompt,
  parseSpecialistIssues,
} from '@/lib/ai/prompts';
import { AgentRoleSchema } from '@/lib/types/review';

export const maxDuration = 60;

const InvokeAgentBodySchema = z.object({
  projectId: z.string().min(1),
  reviewId: z.string().optional(),
  agentRole: AgentRoleSchema,
  brief: z.string().min(1),
  designGoals: z.string().optional(),
  reviewFocus: z.array(z.string()).default(['结构', '制造', '市场', '体验']),
  materialNotes: z.string().optional(),
  dimensionNotes: z.string().optional(),
  criteria: z
    .array(
      z.object({
        dimension: z.string(),
        description: z.string(),
        priority: z.string(),
        source_detail: z.string(),
      })
    )
    .default([]),
  images: z
    .array(
      z.object({
        assetId: z.string().min(1),
        viewType: z.string().optional(),
        filename: z.string().optional(),
        mimeType: z.string().default('image/png'),
        byteLength: z.number().nonnegative().default(0),
        base64: z.string().optional(),
        fileId: z.string().optional(),
        detailNote: z.string().optional(),
      })
    )
    .default([]),
});

export async function POST(req: NextRequest) {
  try {
    const rawBody = await req.json();
    const parsed = InvokeAgentBodySchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: '请求参数不合法', details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const {
      agentRole,
      projectId,
      brief,
      designGoals,
      reviewFocus,
      materialNotes,
      dimensionNotes,
      criteria,
      images,
    } = parsed.data;
    const reviewId = parsed.data.reviewId || `SINGLE-${Date.now().toString(36).toUpperCase()}`;
    const meta = SPECIALIST_AGENTS[agentRole];

    const systemPrompt = buildSpecialistSystemPrompt(agentRole);
    const userText = buildSpecialistUserPrompt({
      projectId,
      brief,
      designGoals,
      reviewFocus,
      materialNotes,
      dimensionNotes,
      criteria,
      assetSummaries: images.map((img) => ({
        assetId: img.assetId,
        viewType: img.viewType,
        filename: img.filename,
        detailNote: img.detailNote,
        hasImageBinary: Boolean(img.base64 || img.fileId),
      })),
    });

    let result: ReturnType<typeof parseSpecialistIssues> | null = null;
    let lastModel = meta.modelId;
    let lastUsage: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number } | undefined;
    let lastErr: unknown;

    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const chatRes = await callDeepSeekChat({
          provider: meta.provider,
          model: meta.modelId,
          systemPrompt,
          userText,
          images,
          temperature: meta.temperature,
          timeoutMs: meta.timeoutMs,
          jsonMode: true,
        });
        lastModel = chatRes.model;
        lastUsage = chatRes.usage;
        result = parseSpecialistIssues({
          rawContent: chatRes.content,
          projectId,
          reviewId,
          role: agentRole,
          modelId: chatRes.model,
          validAssetIds: new Set(images.map((i) => i.assetId)),
        });
        break;
      } catch (err) {
        lastErr = err;
        console.error(
          `[api/agent/invoke] role=${agentRole} model=${meta.modelId} attempt=${attempt} error:`,
          err instanceof Error ? err.message : err
        );
        const isTimeout = err instanceof DeepSeekApiError && (err.isTimeout || err.statusCode === 504);
        if (isTimeout || attempt >= 2) {
          throw err;
        }
      }
    }

    if (!result) {
      throw lastErr ?? new Error('单 Agent 未返回有效结果');
    }

    return NextResponse.json({
      agentRole,
      modelId: lastModel,
      ...result,
      usage: lastUsage,
    });
  } catch (error) {
    const status =
      error instanceof DeepSeekApiError && error.statusCode ? error.statusCode : 502;
    return NextResponse.json(
      { error: error instanceof Error ? error.message : '单 Agent 代理调用失败' },
      { status }
    );
  }
}
