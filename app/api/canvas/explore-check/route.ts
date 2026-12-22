import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { callDeepSeekChat, DeepSeekApiError } from '@/lib/ai/deepseek-client';
import { extractJsonObject } from '@/lib/ai/prompts';

export const maxDuration = 60;

const ExploreCheckBodySchema = z.object({
  projectId: z.string().min(1),
  brief: z.string().optional().default(''),
  images: z
    .array(
      z.object({
        assetId: z.string().min(1),
        filename: z.string().optional(),
        mimeType: z.string().default('image/jpeg'),
        byteLength: z.number().nonnegative().default(0),
        base64: z.string().min(1),
      })
    )
    .min(1, '请至少在画布中上传 1 张方案图'),
});

export async function POST(req: NextRequest) {
  try {
    const rawBody = await req.json().catch(() => null);
    const parsed = ExploreCheckBodySchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: '请求参数不合法', details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const { brief, images } = parsed.data;

    const systemPrompt = [
      '你是工业设计前期概念探索与设计地图整理顾问。',
      '请仔细观察画布上所有候选箱包方案图片，采用「主要设计方向归类 + 多维度标签」方式完成三项任务：',
      '1. 为每张图片归类 1 个简洁的「主要设计方向」（direction_tag，2~4 字，如：商务简约 / 功能模块 / 轻便休闲 / 机能户外 / 极简通勤），风格相近的方案请尽量复用相同的主方向名以便在画布上归组；',
      '2. 为每张图片提取 3~4 个「多维度标签」（multi_tags，每个 2~5 字），涵盖：风格倾向、造型轮廓（如方正造型/柔和造型）、功能/收纳特征（如多口袋/电脑收纳/分类收纳）、轻量化或材料意图；',
      '3. 进行「相似方向识别」与「潜在方向遗漏检查」：指出哪些方案过于相似/同质化，并提出 1~3 个「待补充探索方向」。',
      '注意：实际收纳性能、重量与材料属性仅基于视觉推断，不得断言已验证。',
      '严格返回 JSON 对象（不要输出 Markdown 以外的多余解释）：',
      '{',
      '  "classifications": [',
      '    {',
      '      "asset_id": "精确复制输入中的 assetId",',
      '      "direction_tag": "2~4字主要设计方向",',
      '      "multi_tags": ["商务简约", "方正造型", "电脑收纳"],',
      '      "reason": "一句话视觉与造型归类依据（25字内）"',
      '    }',
      '  ],',
      '  "similar_groups": [',
      '    { "asset_ids": ["assetId1", "assetId2"], "summary": "两套方案均偏向方正商务风，差异较小" }',
      '  ],',
      '  "coverage_summary": "一句话总结当前画布探索覆盖度与是否过早收敛",',
      '  "suggested_directions": [',
      '    { "title": "建议补充的探索方向（如：轻量化软包通勤）", "reason": "为什么要探索该方向（25字内）" }',
      '  ]',
      '}',
    ].join('\n');

    const userText = [
      brief.trim()
        ? `项目 Brief（参考）：${brief.trim()}`
        : '项目 Brief：尚未填写（请完全基于画面中的箱包造型、风格、分区与材质视觉意图进行分类）',
      '当前画布候选方案清单：',
      ...images.map((img, i) => `- 方案 ${i + 1}: assetId=${img.assetId} (${img.filename || '设计图'})`),
      '\n请按要求输出严格 JSON。',
    ].join('\n');

    const chatRes = await callDeepSeekChat({
      provider: 'qwen',
      model: 'qwen3.8-max',
      systemPrompt,
      userText,
      images,
      temperature: 0.25,
      timeoutMs: 55000,
      jsonMode: true,
    });

    const rawJson = extractJsonObject(chatRes.content) as Record<string, unknown>;
    const validIds = new Set(images.map((i) => i.assetId));

    const classifications = Array.isArray(rawJson?.classifications)
      ? rawJson.classifications
          .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
          .map((item) => {
            const rawTags = item.multi_tags ?? item.multiTags ?? item.tags;
            const parsedTags = Array.isArray(rawTags)
              ? rawTags
                  .map((t) => String(t ?? '').trim())
                  .filter((t) => t.length > 0 && t.length <= 12)
              : [];
            const directionTag = String(
              item.direction_tag || item.directionTag || parsedTags[0] || '待归类'
            ).trim();
            const dedupTags = Array.from(
              new Set([directionTag, ...parsedTags])
            ).slice(0, 4);

            return {
              assetId: String(item.asset_id || item.assetId || '').trim(),
              directionTag,
              multiTags: dedupTags,
              reason: String(item.reason || '').trim(),
            };
          })
          .filter((c) => validIds.has(c.assetId))
      : [];

    const similarGroups = Array.isArray(rawJson?.similar_groups)
      ? rawJson.similar_groups
          .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
          .map((item) => {
            const ids = Array.isArray(item.asset_ids ?? item.assetIds)
              ? ((item.asset_ids ?? item.assetIds) as unknown[])
                  .map((id) => String(id ?? '').trim())
                  .filter((id) => validIds.has(id))
              : [];
            return {
              asset_ids: ids,
              summary: String(item.summary || '').trim(),
            };
          })
          .filter((g) => g.summary.length > 0)
          .slice(0, 3)
      : [];

    const suggestedDirections = Array.isArray(rawJson?.suggested_directions)
      ? rawJson.suggested_directions
          .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
          .map((item) => ({
            title: String(item.title || '').trim(),
            reason: String(item.reason || '').trim(),
          }))
          .filter((d) => d.title.length > 0)
          .slice(0, 3)
      : [];

    return NextResponse.json({
      classifications,
      similarGroups,
      coverageSummary: String(
        rawJson?.coverage_summary || '已完成画布多维度标签提取与方向归类'
      ).trim(),
      suggestedDirections,
      checkedAt: new Date().toISOString(),
    });
  } catch (error) {
    const status =
      error instanceof DeepSeekApiError && error.statusCode ? error.statusCode : 502;
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'AI 方向分类与覆盖检查失败' },
      { status }
    );
  }
}
