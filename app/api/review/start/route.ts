import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { parseFaultInjection } from '@/lib/review/fault-injection';
import { startParallelReview } from '@/lib/review/orchestrator';

export const maxDuration = 60;

const AssetPayloadSchema = z.object({
  assetId: z.string().min(1),
  viewType: z.string().optional(),
  filename: z.string().optional(),
  mimeType: z.string().optional(),
  byteLength: z.number().nonnegative().optional(),
  base64: z.string().optional(),
  fileId: z.string().optional(),
  detailNote: z.string().optional(),
});

const StartReviewBodySchema = z.object({
  projectId: z.string().min(1, 'projectId 不能为空'),
  assetIds: z.array(z.string()).default([]),
  assetsPayload: z.array(AssetPayloadSchema).default([]),
  brief: z.string().min(1, 'brief 不能为空'),
  designGoals: z.string().optional(),
  reviewFocus: z.array(z.string()).default(['结构', '制造', '市场', '体验']),
  materialNotes: z.string().optional(),
  dimensionNotes: z.string().optional(),
});

export async function POST(req: NextRequest) {
  try {
    let rawBody: unknown;
    try {
      rawBody = await req.json();
    } catch {
      return NextResponse.json(
        { error: '请求体不是合法的 JSON 格式' },
        { status: 400 }
      );
    }
    const parsed = StartReviewBodySchema.safeParse(rawBody);

    if (!parsed.success) {
      return NextResponse.json(
        {
          error: '请求参数不合法',
          details: parsed.error.flatten(),
        },
        { status: 400 }
      );
    }

    const faultSpec = parseFaultInjection(req.headers.get('x-mock-agent-error'));
    const result = startParallelReview(parsed.data, faultSpec);

    return NextResponse.json(result, { status: 202 });
  } catch (error) {
    return NextResponse.json(
      {
        error: error instanceof Error ? error.message : '启动评审任务失败',
      },
      { status: 500 }
    );
  }
}
