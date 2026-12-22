# 项目规则：AI 多专家协同设计评审 Demo

## 技术栈锁定

### 画布层
- 无限画布使用 tldraw SDK，React 组件为 `<Tldraw />`[citation:8]。
- 实时协作使用 `@tldraw/sync` 的 `useSync` hook，连接自托管或 demo 同步服务器[citation:2][citation:15]。
- 不得引入 Excalidraw、Konva.js、Fabric.js 或其他画布库。
- 自定义 shape（如 Agent 问题标记卡）必须同时注册到 `useSync` 的 `shapeUtils` 和 `<Tldraw>` 的 `shapeUtils`，否则同步和渲染会不一致[citation:9]。

### 模型层
- 所有 AI 调用统一走 DeepSeek API，模型名 `deepseek-flash`（支持图像输入）[citation:1]。
- 图片传入使用 Base64 内联或 Files API。如果单张图片超过 32 MiB 或请求体接近 48 MiB 限制，必须使用 Files API 的 `file_id` 方式[citation:1]。
- 对于局部细节图（拉链、缝线等），在调用模型前先在前端裁剪出目标区域再发送，不依赖整图缩放后的细节。
- 模型返回的 `certainty_label` 为 `needs_verification` 时，前端不得将其渲染为“已确认”或“高置信度”。

### 服务端与安全
- DeepSeek API Key 只能存在于服务端环境变量（如 `.env.local` 的 `DEEPSEEK_API_KEY`）。
- 前端任何位置（代码、localStorage、sessionStorage、网络请求体可见部分）不得出现 API Key 明文。
- 所有模型调用通过 `/api/agent/*` 服务端路由代理，前端只接收结构化结果。

### 状态与存储
- 项目、资料索引、Agent 结果、人工决策使用 IndexedDB 存储（图片等二进制数据也必须用 IndexedDB，不得存 localStorage）。
- localStorage 仅可用于极小的 UI 偏好（如画布缩放级别），不得存项目数据或 Agent 输出。
- 任何“保存成功”的 UI 提示，必须在 IndexedDB 写入操作真正 resolve 之后才显示。

### 编码红线
- 不得在前端代码中硬编码任何模型 endpoint 或密钥。
- 不得用 `mock` 数据冒充 Agent 真实返回。开发阶段的占位数据必须显式标记 `is_mock: true`，且 UI 上可见“演示数据”标识。
- 单个 Agent 失败时，不得清空或覆盖其他 Agent 已返回的结果。
- 交叉质疑的 `round` 字段必须硬限制为 `1`，不得自动递增发起第二轮。

## 规则激活方式
本文件为 `AGENTS.md`，Antigravity 将其视为 `always_on` 规则，每次对话自动注入[citation:17]。