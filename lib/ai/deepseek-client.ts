import 'server-only';

export const MAX_INLINE_IMAGE_BYTES = 32 * 1024 * 1024; // 32 MiB
export const MAX_INLINE_REQUEST_BYTES = 44 * 1024 * 1024; // Safety margin under 48 MiB limit
export const DEFAULT_DEEPSEEK_BASE_URL = 'https://api.deepseek.com';
export const DEFAULT_DEEPSEEK_MODEL_ID = 'deepseek-flash';
export const DEFAULT_QWEN_BASE_URL = 'https://dashscope.aliyuncs.com/compatible-mode/v1';
export const DEFAULT_QWEN_MODEL_ID = 'qwen3.8-max';

export class DeepSeekApiError extends Error {
  readonly statusCode?: number;
  readonly isTimeout: boolean;
  readonly retryable: boolean;

  constructor(
    message: string,
    options: { statusCode?: number; isTimeout?: boolean; retryable?: boolean } = {}
  ) {
    super(message);
    this.name = 'DeepSeekApiError';
    this.statusCode = options.statusCode;
    this.isTimeout = options.isTimeout ?? false;
    this.retryable = options.retryable ?? false;
  }
}

export interface DeepSeekImageInput {
  assetId: string;
  mimeType: string;
  /** Base64 string without data: prefix */
  base64?: string;
  /** Raw byte size for threshold check */
  byteLength: number;
  /** DeepSeek Files API file_id when uploaded */
  fileId?: string;
  filename?: string;
}

export interface DeepSeekChatRequest {
  provider?: 'deepseek' | 'qwen';
  model?: string;
  systemPrompt: string;
  userText: string;
  images?: DeepSeekImageInput[];
  temperature?: number;
  maxTokens?: number;
  timeoutMs?: number;
  jsonMode?: boolean;
}

export interface DeepSeekChatResponse {
  model: string;
  content: string;
  finishReason?: string;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
  };
}

export interface DeepSeekModelsResult {
  baseUrl: string;
  targetModel: string;
  targetModelAvailable: boolean;
  availableModels: string[];
}

export function getDeepSeekConfig() {
  const apiKey = process.env.DEEPSEEK_API_KEY?.trim();
  const baseUrl = (process.env.DEEPSEEK_BASE_URL?.trim() || DEFAULT_DEEPSEEK_BASE_URL).replace(/\/+$/, '');
  const defaultModel = process.env.DEEPSEEK_MODEL_ID?.trim() || DEFAULT_DEEPSEEK_MODEL_ID;

  return {
    apiKey,
    baseUrl,
    defaultModel,
    hasApiKey: Boolean(apiKey && apiKey !== 'your_deepseek_api_key_here'),
  };
}

function requireProviderCredentials(provider: 'deepseek' | 'qwen' = 'deepseek'): {
  apiKey: string;
  baseUrl: string;
  defaultModel: string;
  providerLabel: string;
} {
  if (provider === 'qwen') {
    const apiKey = process.env.QWEN_API_KEY?.trim();
    const baseUrl = (process.env.QWEN_BASE_URL?.trim() || DEFAULT_QWEN_BASE_URL).replace(
      /\/+$/,
      ''
    );
    if (!apiKey || apiKey === 'your_qwen_api_key_here') {
      throw new DeepSeekApiError(
        '服务端未配置有效的 QWEN_API_KEY 环境变量（请在 .env.local 中配置）',
        { statusCode: 500, retryable: false }
      );
    }
    return {
      apiKey,
      baseUrl,
      defaultModel: DEFAULT_QWEN_MODEL_ID,
      providerLabel: 'Qwen (DashScope)',
    };
  }

  const config = getDeepSeekConfig();
  if (!config.hasApiKey || !config.apiKey) {
    throw new DeepSeekApiError(
      '服务端未配置有效的 DEEPSEEK_API_KEY 环境变量（请在 .env.local 中配置）',
      { statusCode: 500, retryable: false }
    );
  }
  return {
    apiKey: config.apiKey,
    baseUrl: config.baseUrl,
    defaultModel: config.defaultModel,
    providerLabel: 'DeepSeek',
  };
}

function requireApiKey(): { apiKey: string; baseUrl: string; defaultModel: string } {
  const { apiKey, baseUrl, defaultModel } = requireProviderCredentials('deepseek');
  return { apiKey, baseUrl, defaultModel };
}

export function shouldUseFilesApi(images: DeepSeekImageInput[]): boolean {
  let totalEstimatedBytes = 0;
  for (const img of images) {
    if (img.byteLength > MAX_INLINE_IMAGE_BYTES) {
      return true;
    }
    // Base64 expands payload by ~4/3
    totalEstimatedBytes += Math.ceil((img.byteLength * 4) / 3);
  }
  return totalEstimatedBytes >= MAX_INLINE_REQUEST_BYTES;
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      ...init,
      signal: controller.signal,
    });
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') {
      throw new DeepSeekApiError(`DeepSeek API 请求超时（>${timeoutMs}ms）`, {
        statusCode: 504,
        isTimeout: true,
        retryable: true,
      });
    }
    throw new DeepSeekApiError(
      `DeepSeek API 网络请求失败：${error instanceof Error ? error.message : '未知错误'}`,
      { retryable: true }
    );
  } finally {
    clearTimeout(timer);
  }
}

export async function listDeepSeekModels(timeoutMs = 15000): Promise<DeepSeekModelsResult> {
  const { apiKey, baseUrl, defaultModel } = requireApiKey();

  const res = await fetchWithTimeout(
    `${baseUrl}/models`,
    {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${apiKey}`,
      },
    },
    timeoutMs
  );

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new DeepSeekApiError(
      `获取 DeepSeek 模型列表失败 (HTTP ${res.status}): ${errText.slice(0, 200)}`,
      {
        statusCode: res.status,
        isTimeout: res.status === 504,
        retryable: res.status === 429 || res.status >= 500,
      }
    );
  }

  const data = (await res.json()) as { data?: Array<{ id?: string }> };
  const availableModels = (data.data ?? [])
    .map((item) => item.id)
    .filter((id): id is string => typeof id === 'string');

  return {
    baseUrl,
    targetModel: defaultModel,
    targetModelAvailable: availableModels.includes(defaultModel),
    availableModels,
  };
}

export async function uploadDeepSeekFile(
  bytes: Uint8Array,
  filename: string,
  mimeType: string,
  timeoutMs = 30000
): Promise<{ fileId: string; filename: string; bytes: number }> {
  const { apiKey, baseUrl } = requireApiKey();

  const formData = new FormData();
  const arrayBuffer = bytes.buffer.slice(
    bytes.byteOffset,
    bytes.byteOffset + bytes.byteLength
  ) as ArrayBuffer;
  const blob = new Blob([arrayBuffer], { type: mimeType });
  formData.append('file', blob, filename);
  formData.append('purpose', 'vision');

  const res = await fetchWithTimeout(
    `${baseUrl}/files`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
      },
      body: formData,
    },
    timeoutMs
  );

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new DeepSeekApiError(
      `上传文件到 DeepSeek Files API 失败 (HTTP ${res.status}): ${errText.slice(0, 200)}`,
      {
        statusCode: res.status,
        isTimeout: res.status === 504,
        retryable: res.status === 429 || res.status >= 500,
      }
    );
  }

  const data = (await res.json()) as { id?: string; filename?: string; bytes?: number };
  if (!data.id) {
    throw new DeepSeekApiError('DeepSeek Files API 未返回有效的 file_id', {
      statusCode: 502,
      retryable: false,
    });
  }

  return {
    fileId: data.id,
    filename: data.filename ?? filename,
    bytes: data.bytes ?? bytes.byteLength,
  };
}

export async function callDeepSeekChat(
  params: DeepSeekChatRequest
): Promise<DeepSeekChatResponse> {
  const provider = params.provider ?? 'deepseek';
  const { apiKey, baseUrl, defaultModel, providerLabel } = requireProviderCredentials(provider);
  const model = params.model || defaultModel;
  const timeoutMs = params.timeoutMs ?? 22000;

  type UserContentPart =
    | { type: 'text'; text: string }
    | { type: 'image_url'; image_url: { url: string } }
    | { type: 'image_file'; image_file: { file_id: string } };

  let userContent: string | UserContentPart[] = params.userText;

  if (params.images && params.images.length > 0) {
    const parts: UserContentPart[] = [{ type: 'text', text: params.userText }];
    for (const img of params.images) {
      // DeepSeek file_id only applies to DeepSeek provider; Qwen uses inline image_url Base64
      if (provider === 'deepseek' && img.fileId) {
        parts.push({
          type: 'image_file',
          image_file: { file_id: img.fileId },
        });
      } else if (img.base64) {
        parts.push({
          type: 'image_url',
          image_url: {
            url: `data:${img.mimeType};base64,${img.base64}`,
          },
        });
      }
    }
    userContent = parts;
  }

  const requestBody: Record<string, unknown> = {
    model,
    messages: [
      { role: 'system', content: params.systemPrompt },
      { role: 'user', content: userContent },
    ],
    temperature: params.temperature ?? 0.2,
  };

  if (params.maxTokens) {
    requestBody.max_tokens = params.maxTokens;
  }
  if (params.jsonMode) {
    requestBody.response_format = { type: 'json_object' };
  }
  if (provider === 'qwen') {
    // Disable verbose reasoning chain on DashScope Qwen Max models so multi-image JSON replies return quickly
    requestBody.enable_thinking = false;
  }

  const res = await fetchWithTimeout(
    `${baseUrl}/chat/completions`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(requestBody),
    },
    timeoutMs
  );

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new DeepSeekApiError(
      `${providerLabel} 模型调用失败 (HTTP ${res.status}): ${errText.slice(0, 300)}`,
      {
        statusCode: res.status,
        isTimeout: res.status === 504,
        retryable: res.status === 429 || res.status >= 500,
      }
    );
  }

  const data = (await res.json()) as {
    model?: string;
    choices?: Array<{
      message?: { content?: string };
      finish_reason?: string;
    }>;
    usage?: {
      prompt_tokens?: number;
      completion_tokens?: number;
      total_tokens?: number;
    };
  };

  const content = data.choices?.[0]?.message?.content;
  if (typeof content !== 'string') {
    throw new DeepSeekApiError('DeepSeek API 返回格式异常：缺少 message.content', {
      statusCode: 502,
      retryable: false,
    });
  }

  return {
    model: data.model ?? model,
    content,
    finishReason: data.choices?.[0]?.finish_reason,
    usage: data.usage,
  };
}
