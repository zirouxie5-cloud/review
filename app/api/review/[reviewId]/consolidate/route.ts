import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { runOrchestratorConsolidation } from '@/lib/review/orchestrator';
import { AgentIssueSchema, CrossExaminationSchema } from '@/lib/types/review';

export const maxDuration = 60;

const ConsolidateBodySchema = z.object({
  projectId: z.string().optional(),
  brief: z.string().optional(),
  issues: z.array(AgentIssueSchema).optional(),
  crossExaminations: z.array(CrossExaminationSchema).optional(),
  tierFeedbacks: z
    .array(
      z.object({
        tier: z.string(),
        author: z.string(),
        content: z.string(),
        asset_id: z.string().optional(),
      })
    )
    .optional(),
});

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ reviewId: string }> }
) {
  try {
    const { reviewId } = await context.params;
    const rawBody = await req.json().catch(() => ({}));
    const parsed = ConsolidateBodySchema.safeParse(rawBody);

    if (!parsed.success) {
      return NextResponse.json(
        { error: '请求参数不合法', details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const result = await runOrchestratorConsolidation({
      reviewId,
      projectId: parsed.data.projectId,
      brief: parsed.data.brief,
      issues: parsed.data.issues,
      crossExaminations: parsed.data.crossExaminations,
      tierFeedbacks: parsed.data.tierFeedbacks,
    });

    if (!result.ok) {
      return NextResponse.json({ error: result.message }, { status: result.statusCode });
    }

    return NextResponse.json({
      reviewId: result.reviewId,
      consolidatedIssues: result.consolidatedIssues,
    });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : '主协调 Agent 整合失败' },
      { status: 500 }
    );
  }
}
