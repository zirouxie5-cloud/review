import { NextResponse } from 'next/server';
import {
  DeepSeekApiError,
  getDeepSeekConfig,
  listDeepSeekModels,
} from '@/lib/ai/deepseek-client';

export async function GET() {
  const config = getDeepSeekConfig();

  if (!config.hasApiKey) {
    return NextResponse.json(
      {
        ok: false,
        configured: false,
        baseUrl: config.baseUrl,
        targetModel: config.defaultModel,
        message: '未检测到有效的 DEEPSEEK_API_KEY，请在 .env.local 中配置后重试。',
      },
      { status: 503 }
    );
  }

  try {
    const models = await listDeepSeekModels();
    return NextResponse.json({
      ok: true,
      configured: true,
      ...models,
    });
  } catch (error) {
    const status = error instanceof DeepSeekApiError && error.statusCode ? error.statusCode : 502;
    return NextResponse.json(
      {
        ok: false,
        configured: true,
        baseUrl: config.baseUrl,
        targetModel: config.defaultModel,
        message: error instanceof Error ? error.message : 'DeepSeek API 连通性检查失败',
      },
      { status }
    );
  }
}
