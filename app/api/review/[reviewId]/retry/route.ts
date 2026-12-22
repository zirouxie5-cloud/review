import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { parseFaultInjection } from '@/lib/review/fault-injection';
import { retrySingleAgent } from '@/lib/review/orchestrator';
import { AgentRoleSchema } from '@/lib/types/review';

const RetryBodySchema = z.object({
  agentRole: AgentRoleSchema,
});

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ reviewId: string }> }
) {
  try {
    const { reviewId } = await context.params;
    const rawBody = await req.json();
    const parsed = RetryBodySchema.safeParse(rawBody);

    if (!parsed.success) {
      return NextResponse.json(
        {
          error: 'agentRole 必须是 structure / manufacturing / market / experience',
          details: parsed.error.flatten(),
        },
        { status: 400 }
      );
    }

    // By default retry does NOT inject fault unless explicitly requested in header
    const faultSpec = parseFaultInjection(req.headers.get('x-mock-agent-error'));
    const result = retrySingleAgent(reviewId, parsed.data.agentRole, faultSpec);

    if (!result.ok) {
      return NextResponse.json({ error: result.message }, { status: result.statusCode });
    }

    return NextResponse.json(result, { status: 202 });
  } catch (error) {
    return NextResponse.json(
      {
        error: error instanceof Error ? error.message : '重试 Agent 失败',
      },
      { status: 500 }
    );
  }
}
