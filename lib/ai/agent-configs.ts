import type { AgentRole } from '@/lib/types/review';

export type ModelProvider = 'deepseek' | 'qwen';

export interface SpecialistAgentMeta {
  role: AgentRole;
  name: string;
  shortLabel: string;
  provider: ModelProvider;
  modelId: string;
  systemPromptVersion: string;
  temperature: number;
  timeoutMs: number;
  maxRetries: number;
  outputSchemaVersion: string;
  badgeColor: string;
  focusAreas: string[];
  boundaries: string;
}

export interface OrchestratorMeta {
  name: string;
  provider: ModelProvider;
  modelId: string;
  systemPromptVersion: string;
  temperature: number;
  timeoutMs: number;
  outputSchemaVersion: string;
  responsibilities: string[];
  boundaries: string;
}

export const SPECIALIST_AGENTS: Record<AgentRole, SpecialistAgentMeta> = {
  structure: {
    role: 'structure',
    name: '结构 Agent',
    shortLabel: '结构',
    provider: 'deepseek',
    modelId: 'deepseek-flash',
    systemPromptVersion: 'structure-v1',
    temperature: 0.2,
    timeoutMs: 45000,
    maxRetries: 1,
    outputSchemaVersion: 'issue-v1',
    badgeColor: '#2563eb',
    focusAreas: ['结构组成', '部件连接', '空间布局', '肩带/提手/包体连接区域', '结构信息完整性'],
    boundaries: '没有尺寸、剖面、材料及测试数据时，不得声称完成受力或耐久性验证。',
  },
  manufacturing: {
    role: 'manufacturing',
    name: '制造 Agent',
    shortLabel: '制造',
    provider: 'qwen',
    modelId: 'qwen3.8-max',
    systemPromptVersion: 'manufacturing-v1',
    temperature: 0.2,
    timeoutMs: 55000,
    maxRetries: 1,
    outputSchemaVersion: 'issue-v1',
    badgeColor: '#d97706',
    focusAreas: ['材料与辅料', '裁剪与缝制', '包边与热压', '材料叠加复杂度', '生产资料缺口'],
    boundaries: '缺少材料参数、设备条件和工艺文件时，不得断言不可生产。',
  },
  market: {
    role: 'market',
    name: '市场 Agent',
    shortLabel: '市场',
    provider: 'qwen',
    modelId: 'qwen3.8-max',
    systemPromptVersion: 'market-v1',
    temperature: 0.3,
    timeoutMs: 55000,
    maxRetries: 1,
    outputSchemaVersion: 'issue-v1',
    badgeColor: '#059669',
    focusAreas: ['目标用户匹配', '产品定位', '竞品参考与差异化', '市场需求假设'],
    boundaries: '无可靠市场资料时必须标记为假设或资料不足，不得编造市场数据。',
  },
  experience: {
    role: 'experience',
    name: '体验 Agent',
    shortLabel: '体验',
    provider: 'qwen',
    modelId: 'qwen4-max',
    systemPromptVersion: 'experience-v1',
    temperature: 0.25,
    timeoutMs: 55000,
    maxRetries: 1,
    outputSchemaVersion: 'issue-v1',
    badgeColor: '#7c3aed',
    focusAreas: ['使用场景', '收纳与开合', '取物动线', '背负舒适度', '用户验证点'],
    boundaries: '没有用户测试或人体工学数据时，不得将体验推测写成已验证结论。',
  },
};

export const ORCHESTRATOR_META: OrchestratorMeta = {
  name: '主协调 Agent (Orchestrator)',
  provider: 'deepseek',
  modelId: 'deepseek-flash',
  systemPromptVersion: 'orchestrator-v1',
  temperature: 0.2,
  timeoutMs: 24000,
  outputSchemaVersion: 'orchestrator-v1',
  responsibilities: [
    '向四个专业 Agent 分发同版本上下文并等待并行分析完成',
    '根据专业关联组织一轮跨专业交叉质疑（硬限制 round=1）',
    '识别重复、关联与冲突意见，整合统一问题清单与优先级建议',
    '保留原始意见与分歧，等待人工最终确认',
  ],
  boundaries: '不得虚构证据；不得抹去分歧；不得把推断写成事实；不得自动确认正式结论。',
};

export const SAMPLE_PROJECT_TEMPLATE = {
  name: '年轻通勤人群日常双肩包（示范案例）',
  brief:
    '面向 22-32 岁一线/新一线城市日常通勤人群的轻量双肩包。需容纳 14 英寸笔记本电脑、水杯、折叠伞与日常随身小物，兼顾地铁通勤防盗取物便利性与简约都市外观。',
  design_goals:
    '1) 控制整包空重，减轻单程 45 分钟以上通勤肩部压力；2) 优化主仓开合与侧袋取物效率；3) 保证肩带与包体连接处的长期承重可靠性与可批量缝制性。',
  review_focus: ['结构', '制造', '市场', '体验'],
  material_notes: '主面料拟采用 900D 防泼水尼龙，里布 210D 涤纶，主拉链拟用 YKK #8 尼龙拉链（待打样确认）。',
  dimension_notes: '初步参考尺寸：高 42cm × 宽 29cm × 厚 14cm，容量约 17L（尚未出工程剖面图）。',
};
