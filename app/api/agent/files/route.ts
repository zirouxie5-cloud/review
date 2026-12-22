import { NextRequest, NextResponse } from 'next/server';
import { DeepSeekApiError, uploadDeepSeekFile } from '@/lib/ai/deepseek-client';

export const maxDuration = 60;

export async function POST(req: NextRequest) {
  try {
    const formData = await req.formData();
    const file = formData.get('file');

    if (!(file instanceof File)) {
      return NextResponse.json({ error: '缺少上传字段 file' }, { status: 400 });
    }

    const arrayBuffer = await file.arrayBuffer();
    const bytes = new Uint8Array(arrayBuffer);

    const uploaded = await uploadDeepSeekFile(
      bytes,
      file.name || 'design-image.png',
      file.type || 'image/png'
    );

    return NextResponse.json(uploaded, { status: 201 });
  } catch (error) {
    const status =
      error instanceof DeepSeekApiError && error.statusCode ? error.statusCode : 502;
    return NextResponse.json(
      { error: error instanceof Error ? error.message : '上传文件至 DeepSeek Files API 失败' },
      { status }
    );
  }
}
