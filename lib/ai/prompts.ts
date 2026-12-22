import 'server-only';

import { z } from 'zod';
import { SPECIALIST_AGENTS } from '@/lib/ai/agent-configs';
import {
  AGENT_ROLES,
  CERTAINTY_LABELS,
  NormalizedBBoxSchema,
  type AgentIssue,
  type AgentRole,
} from '@/lib/types/review';

function normalizeStringArray(val: unknown): string[] {
  if (Array.isArray(val)) {
    return val
      .map((item) => (typeof item === 'string' ? item.trim() : String(item ?? '').trim()))
      .filter(Boolean);
  }
  if (typeof val === 'string' && val.trim().length > 0) {
    return [val.trim()];
  }
  return [];
}

function normalizeLocation(val: unknown): z.infer<typeof NormalizedBBoxSchema> | null {
  if (!val || typeof val !== 'object') return null;
  const obj = val as Record<string, unknown>;
  const x = Number(obj.x);
  const y = Number(obj.y);
  const width = Number(obj.width ?? obj.w);
  const height = Number(obj.height ?? obj.h);

  if (
    !Number.isFinite(x) ||
    !Number.isFinite(y) ||
    !Number.isFinite(width) ||
    !Number.isFinite(height)
  ) {
    return null;
  }

  // Clamp tiny floating-point overshoot (e.g. 1.01 -> 1) while rejecting wild/negative boxes
  if (x < -0.05 || y < -0.05 || width <= 0 || height <= 0 || x > 1 || y > 1) {
    return null;
  }

  const clampedX = Math.max(0, Math.min(1, x));
  const clampedY = Math.max(0, Math.min(1, y));
  const clampedW = Math.max(0.01, Math.min(1 - clampedX, width));
  const clampedH = Math.max(0.01, Math.min(1 - clampedY, height));

  return {
    type: 'normalized_bbox',
    x: clampedX,
    y: clampedY,
    width: clampedW,
    height: clampedH,
  };
}

function normalizeCertaintyLabel(val: unknown): (typeof CERTAINTY_LABELS)[number] {
  if (typeof val !== 'string') return 'needs_verification';
  const s = val.trim().toLowerCase();
  if (s === 'confirmed_visible' || s.includes('visible') || s.includes('可见')) {
    return 'confirmed_visible';
  }
  if (s === 'insufficient_data' || s.includes('insufficient') || s.includes('资料不足') || s.includes('缺失')) {
    return 'insufficient_data';
  }
  return 'needs_verification';
}

export const RawAgentIssueOutputSchema = z.object({
  asset_id: z.unknown().transform((v) => (typeof v === 'string' ? v.trim() : null)).optional(),
  related_asset_ids: z.unknown().transform(normalizeStringArray),
  design_object: z
    .unknown()
    .transform((v) => (typeof v === 'string' && v.trim() ? v.trim() : '整包设计')),
  location: z.unknown().transform(normalizeLocation).optional(),
  issue_type: z
    .unknown()
    .transform((v) => (typeof v === 'string' && v.trim() ? v.trim() : '设计评审意见')),
  finding_kind: z
    .unknown()
    .transform((v): 'risk' | 'value' => {
      if (typeof v === 'string') {
        const s = v.toLowerCase();
        if (s === 'value' || s.includes('价值') || s.includes('亮点') || s.includes('优势') || s.includes('保留')) {
          return 'value';
        }
      }
      return 'risk';
    }),
  related_criteria: z.unknown().transform(normalizeStringArray),
  description: z
    .unknown()
    .transform((v) => (typeof v === 'string' ? v.trim() : ''))
    .refine((v) => v.length > 0, 'description 不能为空'),
  evidence: z.unknown().transform(normalizeStringArray),
  potential_impact: z
    .unknown()
    .transform((v) => (typeof v === 'string' ? v.trim() : '')),
  suggestion: z
    .unknown()
    .transform((v) => (typeof v === 'string' ? v.trim() : '')),
  certainty_label: z.unknown().transform(normalizeCertaintyLabel),
  required_validation: z.unknown().transform(normalizeStringArray),
});

export const RawSpecialistResponseSchema = z.object({
  analysis_note: z
    .unknown()
    .transform((v) => (typeof v === 'string' && v.trim() ? v.trim() : '已完成独立视角分析')),
  issues: z
    .unknown()
    .transform((v) => (Array.isArray(v) ? v : []))
    .pipe(z.array(RawAgentIssueOutputSchema)),
});

export function buildSpecialistSystemPrompt(role: AgentRole): string {
  const meta = SPECIALIST_AGENTS[role];

  return [
    `你是箱包设计评审团队中的「${meta.name}」（角色代码：${role}）。`,
    `你的专业分析范围：${meta.focusAreas.join('、')}。`,
    `你的专业边界与硬性约束：${meta.boundaries}`,
    '',
    '通用评审铁律：',
    '1. 严格保持独立判断，仅基于提供的项目 Brief、可选文字说明与设计图片进行分析。',
    '2. 缺失资料（如未提供背面图、剖面图、尺寸、材料参数或市场调研数据）不得编造或补写为事实，必须在问题中将 certainty_label 标为 "needs_verification" 或 "insufficient_data"，并在 required_validation 中说明需补充的资料或验证手段。',
    '3. 若能基于提供的某张图片定位问题区域，填写对应的 asset_id 与归一化坐标 location: { "type": "normalized_bbox", "x": 0~1, "y": 0~1, "width": 0~1, "height": 0~1 }；若无图片或无法可靠定位，location 必须设为 null，绝不捏造坐标。',
    '4. 允许返回 0 条问题，但必须在 analysis_note 中说明分析状态与资料限制。',
    '5. 表达精炼原则：每条问题的 description 第一句必须是一句话核心结论（建议 30 字以内），后续可补充简明要点；每个专业精选 2~3 条基于当前画面真正有价值、可执行的核心发现——建议包含 1 条「设计价值/值得保留的亮点」(finding_kind="value") 与 1~2 条「潜在风险」(finding_kind="risk")。若提供了「动态项目判断标准」，请在 related_criteria 中引用对应的标准维度名。一般的资料缺失请在 analysis_note 中一句话概括，不要拆成多条「资料不足」凑数。',
    '',
    '输出格式要求：必须返回严格合法的 JSON 对象（不要包含 Markdown 代码块之外的多余说明），结构如下：',
    '{',
    '  "analysis_note": "本专业整体观察与资料完整性说明",',
    '  "issues": [',
    '    {',
    '      "asset_id": "关联图片 asset_id 或 null",',
    '      "design_object": "具体设计部位，如：肩带连接区域",',
    '      "location": { "type": "normalized_bbox", "x": 0.32, "y": 0.18, "width": 0.16, "height": 0.18 },',
    '      "finding_kind": "risk | value",',
    '      "related_criteria": ["引用的项目判断标准维度名，如：收纳功能"],',
    '      "issue_type": "设计价值亮点 / 结构风险 / 工艺复杂度 / 定位偏差 / 使用体验风险",',
    '      "description": "清晰具体的问题描述",',
    '      "evidence": ["可见依据或 Brief 原文依据"],',
    '      "potential_impact": "潜在影响说明",',
    '      "suggestion": "可执行改进或验证建议",',
    '      "certainty_label": "confirmed_visible | needs_verification | insufficient_data",',
    '      "required_validation": ["需补充的图纸、测试或调研项"]',
    '    }',
    '  ]',
    '}',
  ].join('\n');
}

export function buildSpecialistUserPrompt(params: {
  projectId: string;
  brief: string;
  designGoals?: string;
  reviewFocus: string[];
  materialNotes?: string;
  dimensionNotes?: string;
  criteria?: Array<{
    dimension: string;
    description: string;
    priority: string;
    source_detail: string;
  }>;
  assetSummaries: Array<{
    assetId: string;
    viewType?: string;
    filename?: string;
    detailNote?: string;
    hasImageBinary: boolean;
  }>;
}): string {
  const lines: string[] = [
    `项目编号：${params.projectId}`,
    `项目 Brief：${params.brief}`,
  ];

  if (params.designGoals) {
    lines.push(`设计目标：${params.designGoals}`);
  }
  lines.push(`本次评审重点：${params.reviewFocus.join('、') || '结构、制造、市场、体验'}`);
  lines.push(`材料说明：${params.materialNotes || '未提供（请勿自行假设材料参数）'}`);
  lines.push(`尺寸资料：${params.dimensionNotes || '未提供（请勿自行假设尺寸数据）'}`);

  if (params.criteria && params.criteria.length > 0) {
    lines.push('', '当前生效的「动态项目判断标准」（请优先对照以下标准判断设计价值与风险，并在 related_criteria 中引用对应维度名）：');
    for (const c of params.criteria) {
      lines.push(`- [${c.priority}/${c.source_detail}] ${c.dimension}：${c.description}`);
    }
  }

  if (params.assetSummaries.length === 0) {
    lines.push('设计图片资料：当前未上传图片文件，请仅基于 Brief 分析并标明资料缺口，location 全部设为 null。');
  } else {
    if (params.assetSummaries.length >= 2) {
      lines.push(
        `【多图交叉/对比评审指令】当前共选中 ${params.assetSummaries.length} 张设计图。请对这几张图进行交叉印证与横向对比（若为不同设计方案，请对比它们的结构、工艺、定位与体验优劣；若为同一产品的不同视角，请交叉检查前后侧面一致性）。每条问题的 asset_id 请从下方清单中精确复制最主要关联的那 1 张图的 asset_id；如果该共性或问题同时适用于多张图（例如四张图共有同一问题），请务必把所有涉及到的图片 asset_id 全部列入 related_asset_ids 数组中。`
      );
    }
    lines.push('关联设计图片资料清单：');
    for (const asset of params.assetSummaries) {
      const status = asset.hasImageBinary ? '已附图像' : '仅提供资料ID，未附图像二进制';
      const detail = asset.detailNote ? `，局部说明：${asset.detailNote}` : '';
      lines.push(
        `- asset_id=${asset.assetId} (${asset.viewType || '未分类'}${asset.filename ? `, ${asset.filename}` : ''}${detail}) [${status}]`
      );
    }
  }

  lines.push('', '请仅从你的专业职责出发输出严格 JSON。');
  return lines.join('\n');
}

/**
 * Extracts a JSON object from model output even if wrapped in markdown fences.
 */
export function extractJsonObject(raw: string): unknown {
  const trimmed = raw.trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    // Strip markdown ```json ... ``` fence if present
    const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fenceMatch?.[1]) {
      return JSON.parse(fenceMatch[1].trim());
    }
    const firstBrace = trimmed.indexOf('{');
    const lastBrace = trimmed.lastIndexOf('}');
    if (firstBrace >= 0 && lastBrace > firstBrace) {
      return JSON.parse(trimmed.slice(firstBrace, lastBrace + 1));
    }
    throw new Error('模型返回内容不包含有效的 JSON 对象');
  }
}

function normalizeRawIssueItem(raw: unknown): Record<string, unknown> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const description =
    obj.description ?? obj.detail ?? obj.summary ?? obj.problem ?? obj.issue ?? obj.finding ?? '';
  if (typeof description !== 'string' || description.trim().length === 0) {
    return null;
  }
  return {
    ...obj,
    design_object:
      obj.design_object ?? obj.object ?? obj.part ?? obj.area ?? obj.component ?? obj.title ?? '整包设计',
    issue_type: obj.issue_type ?? obj.type ?? obj.category ?? '设计评审意见',
    description,
  };
}

export function parseSpecialistIssues(params: {
  rawContent: string;
  projectId: string;
  reviewId: string;
  role: AgentRole;
  modelId: string;
  validAssetIds: Set<string>;
}): { analysisNote: string; issues: AgentIssue[] } {
  const parsedRaw = extractJsonObject(params.rawContent);

  let rawAnalysisNote: unknown = '已完成独立视角分析';
  let rawIssuesList: unknown[] = [];

  if (Array.isArray(parsedRaw)) {
    rawIssuesList = parsedRaw;
  } else if (parsedRaw && typeof parsedRaw === 'object') {
    const rec = parsedRaw as Record<string, unknown>;
    rawAnalysisNote = rec.analysis_note ?? rec.analysisNote ?? rec.note ?? rawAnalysisNote;
    const candidateList = rec.issues ?? rec.findings ?? rec.items ?? rec.data ?? rec.problems;
    if (Array.isArray(candidateList)) {
      rawIssuesList = candidateList;
    } else if (rec.description || rec.design_object || rec.summary) {
      // Single issue object returned directly at root
      rawIssuesList = [rec];
    }
  }

  const cleanedItems = rawIssuesList
    .map(normalizeRawIssueItem)
    .filter((item): item is Record<string, unknown> => item !== null);

  const validated = RawSpecialistResponseSchema.parse({
    analysis_note: rawAnalysisNote,
    issues: cleanedItems,
  });
  const meta = SPECIALIST_AGENTS[params.role];
  const now = new Date().toISOString();
  const rolePrefix = params.role.slice(0, 3).toUpperCase();

  const validAssetList = Array.from(params.validAssetIds);
  const primaryAssetId = validAssetList[0];

  const issues: AgentIssue[] = validated.issues.map((item, idx) => {
    // Collect all matched valid asset IDs (supports both single asset_id and multi-image related_asset_ids)
    const matchedRelatedIds = new Set<string>();
    for (const rawRel of item.related_asset_ids ?? []) {
      if (params.validAssetIds.has(rawRel)) {
        matchedRelatedIds.add(rawRel);
      } else {
        for (const validId of validAssetList) {
          if (rawRel.includes(validId)) matchedRelatedIds.add(validId);
        }
      }
    }
    if (item.asset_id) {
      for (const validId of validAssetList) {
        if (item.asset_id.includes(validId)) matchedRelatedIds.add(validId);
      }
    }

    let assetId: string | undefined;
    if (item.asset_id && params.validAssetIds.has(item.asset_id)) {
      assetId = item.asset_id;
    } else if (item.asset_id) {
      assetId = validAssetList.find((id) => item.asset_id!.includes(id));
    }
    if (!assetId && matchedRelatedIds.size > 0) {
      assetId = Array.from(matchedRelatedIds)[0];
    }
    if (!assetId && primaryAssetId) {
      assetId = primaryAssetId;
    }
    if (assetId) {
      matchedRelatedIds.add(assetId);
    }

    // Only keep location when model explicitly matched a single valid asset_id AND valid bbox;
    // for cross-image / fallback anchoring, keep location=null (never fabricating coordinates).
    const hasExactAssetMatch = Boolean(item.asset_id && params.validAssetIds.has(item.asset_id));
    const location = hasExactAssetMatch && item.location ? item.location : null;

    return {
      issue_id: `ISSUE-${rolePrefix}-${params.reviewId.slice(-4)}-${String(idx + 1).padStart(2, '0')}`,
      project_id: params.projectId,
      review_id: params.reviewId,
      agent_role: params.role,
      asset_id: assetId,
      related_asset_ids: Array.from(matchedRelatedIds),
      design_object: item.design_object,
      location,
      issue_type: item.issue_type,
      finding_kind: item.finding_kind,
      related_criteria: item.related_criteria,
      description: item.description,
      evidence: item.evidence,
      potential_impact: item.potential_impact,
      suggestion: item.suggestion,
      certainty_label: item.certainty_label,
      required_validation: item.required_validation,
      model_provider: meta.provider,
      model_id: params.modelId,
      system_prompt_version: meta.systemPromptVersion,
      created_at: now,
    };
  });

  return {
    analysisNote: validated.analysis_note,
    issues,
  };
}

export function isValidAgentRole(value: string): value is AgentRole {
  return (AGENT_ROLES as readonly string[]).includes(value);
}
