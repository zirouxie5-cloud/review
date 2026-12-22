import { mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { NextRequest, NextResponse } from 'next/server';

export async function POST(req: NextRequest) {
  if (process.env.NODE_ENV !== 'development') {
    return NextResponse.json({ error: '仅本地开发环境支持导出内置示范案例' }, { status: 403 });
  }

  try {
    const body = (await req.json()) as {
      project?: Record<string, unknown>;
      assets?: Array<Record<string, unknown> & { base64?: string; mime_type?: string }>;
      reviews?: unknown[];
      issues?: unknown[];
      crossExaminations?: unknown[];
      consolidatedIssues?: unknown[];
      decisions?: unknown[];
      criteria?: unknown[];
      tierFeedbacks?: unknown[];
      iterationTasks?: unknown[];
      canvasLayout?: Record<string, unknown>;
    };

    if (!body.project || !Array.isArray(body.assets)) {
      return NextResponse.json({ error: '缺少项目或图片数据' }, { status: 400 });
    }

    const outDir = path.join(process.cwd(), 'public', 'sample-crazy-horse');
    await mkdir(outDir, { recursive: true });

    // Clean previous exported sample files
    const existing = await readdir(outDir);
    for (const file of existing) {
      await rm(path.join(outDir, file), { force: true, recursive: true });
    }

    const serializedAssets = [];
    for (let i = 0; i < body.assets.length; i++) {
      const asset = body.assets[i];
      const { base64, ...meta } = asset;
      if (typeof base64 !== 'string' || !base64) continue;

      const mime = String(meta.mime_type || 'image/jpeg');
      const ext = mime.includes('png') ? 'png' : mime.includes('webp') ? 'webp' : 'jpg';
      const fileName = `bag-${String(i + 1).padStart(2, '0')}.${ext}`;
      const buffer = Buffer.from(base64, 'base64');
      await writeFile(path.join(outDir, fileName), buffer);

      serializedAssets.push({
        ...meta,
        public_url: `/sample-crazy-horse/${fileName}`,
      });
    }

    const seedPayload = {
      version: 1,
      exported_at: new Date().toISOString(),
      project: {
        ...body.project,
        is_sample_case: true,
      },
      assets: serializedAssets,
      reviews: body.reviews ?? [],
      issues: body.issues ?? [],
      crossExaminations: body.crossExaminations ?? [],
      consolidatedIssues: body.consolidatedIssues ?? [],
      decisions: body.decisions ?? [],
      criteria: body.criteria ?? [],
      tierFeedbacks: body.tierFeedbacks ?? [],
      iterationTasks: body.iterationTasks ?? [],
      canvasLayout: body.canvasLayout ?? {},
    };

    await writeFile(
      path.join(outDir, 'seed.json'),
      JSON.stringify(seedPayload, null, 2),
      'utf-8'
    );

    return NextResponse.json({
      ok: true,
      savedImages: serializedAssets.length,
      seedPath: 'public/sample-crazy-horse/seed.json',
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : '导出内置示范案例失败' },
      { status: 500 }
    );
  }
}
