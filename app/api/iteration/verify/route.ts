import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { callDeepSeekChat, DeepSeekApiError } from '@/lib/ai/deepseek-client';
import { extractJsonObject } from '@/lib/ai/prompts';
import type { VerificationCheckStatus, VerificationDimensionCheck } from '@/lib/types/review';

export const maxDuration = 60;

const ImagePartSchema = z.object({
  assetId: z.string().min(1),
  filename: z.string().optional(),
  mimeType: z.string().default('image/jpeg'),
  byteLength: z.number().nonnegative().default(0),
  base64: z.string().min(1),
});

const VerifyIterationBodySchema = z.object({
  projectId: z.string().min(1),
  brief: z.string().optional().default(''),
  task: z.object({
    target_location: z.string().min(1),
    original_problem: z.string().optional().default(''),
    problem_source: z.string().optional().default(''),
    goal: z.string().min(1),
    preserved_values: z.array(z.string()).optional().default([]),
    constraints: z.array(z.string()).optional().default([]),
    rationale: z.string().optional().default(''),
  }),
  originalImage: ImagePartSchema.optional(),
  revisedImage: ImagePartSchema,
});

const VALID_STATUSES = new Set<VerificationCheckStatus>([
  'visible_improved',
  'preliminary_preserved',
  'needs_physical_verify',
  'needs_pro_confirm',
  'insufficient_data',
  'risk_detected',
]);

function normalizeCheckStatus(val: unknown): VerificationCheckStatus {
  const s = String(val ?? '').trim().toLowerCase();
  if (VALID_STATUSES.has(s as VerificationCheckStatus)) {
    return s as VerificationCheckStatus;
  }
  if (s.includes('改善') || s.includes('improv')) return 'visible_improved';
  if (s.includes('保留') || s.includes('preserv')) return 'preliminary_preserved';
  if (s.includes('实物') || s.includes('physical') || s.includes('打样')) {
    return 'needs_physical_verify';
  }
  if (s.includes('专业') || s.includes('结构') || s.includes('confirm')) {
    return 'needs_pro_confirm';
  }
  if (s.includes('风险') || s.includes('risk') || s.includes('退化')) return 'risk_detected';
  return 'insufficient_data';
}

export async function POST(req: NextRequest) {
  try {
    const rawBody = await req.json().catch(() => null);
    const parsed = VerifyIterationBodySchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: '请求参数不合法', details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const { brief, task, originalImage, revisedImage } = parsed.data;
    const images = originalImage ? [originalImage, revisedImage] : [revisedImage];

    const systemPrompt = [
      '你是工业设计与箱包领域的「持续迭代判断复查官」。',
      '请严格对照「原有设计问题」「已确认的修改目标」「需保留的设计价值」「限制条件」，对比 V1 原方案图（如有）与 V2 修改版图，执行针对性复查（不要做泛泛的全面评审）。',
      '你必须以严谨的工程与设计态度区分“画面可见变化”与“必须靠实物/专业确认的部分”：',
      '- status 仅允许从以下 6 个枚举值中精确选择：',
      '  "visible_improved"（可见改善：画面中明确看到造型/比例/细节改善）',
      '  "preliminary_preserved"（初步保留：原有风格/核心记忆点在视觉上得到保持）',
      '  "needs_physical_verify"（需实物验证：握持舒适度、背负感、手感重量等画面无法确认）',
      '  "needs_pro_confirm"（需专业确认：连接结构、承重路径、缝制工艺等需打样或结构师确认）',
      '  "insufficient_data"（依据不足：制造成本、克重、内部材料等无资料支撑）',
      '  "risk_detected"（存在新风险：修改导致明显比例失调、风格冲突或新隐患）',
      '严格返回 JSON 对象：',
      '{',
      '  "resolved": true,',
      '  "summary": "一句话总结本次修改的有效性与后续重点（35字以内）",',
      '  "dimension_checks": [',
      '    { "dimension": "目标部位造型变化（如：提手造型）", "status": "visible_improved", "note": "一句话画面对比依据（20字内）" },',
      '    { "dimension": "使用体验/舒适度（如：握持舒适度）", "status": "needs_physical_verify", "note": "需打样实测" },',
      '    { "dimension": "原有核心价值（如：原有复古风格）", "status": "preliminary_preserved", "note": "视觉调性未破坏" },',
      '    { "dimension": "关联结构/工艺（如：提手连接结构）", "status": "needs_pro_confirm", "note": "需确认受力与缝制" },',
      '    { "dimension": "制造成本", "status": "insufficient_data", "note": "缺少物料清单与工时资料" }',
      '  ],',
      '  "new_risks": ["提手加宽后，需进一步确认与包体连接区域的结构、缝制方式和实际承重表现"],',
      '  "missing_validations": ["打样实测满载握持舒适度与缝线承重"]',
      '}',
    ].join('\n');

    const userText = [
      brief.trim() ? `项目 Brief：${brief.trim()}` : '',
      `修改部位：${task.target_location}`,
      task.original_problem ? `原有设计问题：${task.original_problem}` : '',
      task.problem_source ? `问题来源：${task.problem_source}` : '',
      `已确认的修改目标：${task.goal}`,
      task.preserved_values.length > 0
        ? `需保留的原设计价值：${task.preserved_values.join('；')}`
        : '',
      task.constraints.length > 0 ? `限制条件：${task.constraints.join('；')}` : '',
      task.rationale ? `判断理由补充：${task.rationale}` : '',
      originalImage
        ? `附带两张方案图：第 1 张为 V1 原始方案 (${originalImage.assetId})，第 2 张为 V2 修改版 (${revisedImage.assetId})。`
        : `附带 1 张 V2 修改版方案图 (${revisedImage.assetId})。`,
      '\n请输出严格 JSON 复查矩阵与新增风险提示。',
    ]
      .filter(Boolean)
      .join('\n');

    const chatRes = await callDeepSeekChat({
      provider: 'qwen',
      model: 'qwen3.8-max',
      systemPrompt,
      userText,
      images,
      temperature: 0.2,
      timeoutMs: 55000,
      jsonMode: true,
    });

    const rawJson = extractJsonObject(chatRes.content) as Record<string, unknown>;
    const toArray = (v: unknown): string[] =>
      Array.isArray(v)
        ? v.map((x) => String(x ?? '').trim()).filter(Boolean)
        : typeof v === 'string' && v.trim()
          ? [v.trim()]
          : [];

    const dimensionChecks: VerificationDimensionCheck[] = Array.isArray(rawJson?.dimension_checks)
      ? rawJson.dimension_checks
          .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
          .map((item) => ({
            dimension: String(item.dimension || item.item || item.name || '').trim(),
            status: normalizeCheckStatus(item.status || item.result),
            note: String(item.note || item.reason || '').trim() || undefined,
          }))
          .filter((row) => row.dimension.length > 0)
          .slice(0, 6)
      : [];

    return NextResponse.json({
      verification_result: {
        resolved: Boolean(rawJson?.resolved),
        summary: String(rawJson?.summary || '已完成 V1 → V2 针对性复查').trim(),
        dimension_checks: dimensionChecks,
        new_risks: toArray(rawJson?.new_risks),
        missing_validations: toArray(rawJson?.missing_validations),
        checked_at: new Date().toISOString(),
      },
    });
  } catch (error) {
    const status =
      error instanceof DeepSeekApiError && error.statusCode ? error.statusCode : 502;
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'AI 复查修改结果失败' },
      { status }
    );
  }
}
