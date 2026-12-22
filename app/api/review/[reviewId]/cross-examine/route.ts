import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { runCrossExaminationRoundOne } from '@/lib/review/orchestrator';
import { AgentIssueSchema } from '@/lib/types/review';

export const maxDuration = 60;

const CrossExamineBodySchema = z.object({
  projectId: z.string().optional(),
  brief: z.string().optional(),
  issues: z.array(AgentIssueSchema).optional(),
  round: z.number().optional(),
});

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ reviewId: string }> }
) {
  try {
    const { reviewId } = await context.params;
    const rawBody = await req.json().catch(() => ({}));
    const parsed = CrossExamineBodySchema.safeParse(rawBody);

    if (!parsed.success) {
      return NextResponse.json(
        { error: '请求参数不合法', details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    // Hard boundary guard: round MUST be 1 if supplied
    if (parsed.data.round !== undefined && parsed.data.round !== 1) {
      return NextResponse.json(
        { error: '交叉质疑硬性限制为 round = 1，禁止发起第二轮追问。' },
        { status: 400 }
      );
    }

    const result = await runCrossExaminationRoundOne({
      reviewId,
      projectId: parsed.data.projectId,
      brief: parsed.data.brief,
      issues: parsed.data.issues,
    });

    if (!result.ok) {
      return NextResponse.json({ error: result.message }, { status: result.statusCode });
    }

    return NextResponse.json({
      reviewId: result.reviewId,
      round: 1 as const,
      crossExamLocked: true,
      crossExaminations: result.crossExaminations,
      failedCount: result.failedCount,
    });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : '发起交叉质疑失败' },
      { status: 500 }
    );
  }
}
