import fs from 'node:fs';
import path from 'node:path';

function loadEnvLocal() {
  const envPath = path.resolve(process.cwd(), '.env.local');
  if (!fs.existsSync(envPath)) return;
  const content = fs.readFileSync(envPath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIndex = line.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = line.slice(0, eqIndex).trim();
    const val = line.slice(eqIndex + 1).trim().replace(/^["']|["']$/g, '');
    if (!process.env[key]) {
      process.env[key] = val;
    }
  }
}

async function main() {
  loadEnvLocal();
  const apiKey = process.env.DEEPSEEK_API_KEY?.trim();
  const baseUrl = (process.env.DEEPSEEK_BASE_URL?.trim() || 'https://api.deepseek.com').replace(/\/+$/, '');
  const targetModel = process.env.DEEPSEEK_MODEL_ID?.trim() || 'deepseek-flash';

  if (!apiKey || apiKey === 'your_deepseek_api_key_here') {
    console.log(
      JSON.stringify(
        {
          ok: false,
          reason: 'MISSING_API_KEY',
          message: '未检测到有效的 DEEPSEEK_API_KEY（环境变量或 .env.local）。',
          baseUrl,
          targetModel,
        },
        null,
        2
      )
    );
    process.exitCode = 1;
    return;
  }

  const res = await fetch(`${baseUrl}/models`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${apiKey}` },
  });

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    console.log(
      JSON.stringify(
        {
          ok: false,
          reason: 'HTTP_ERROR',
          status: res.status,
          baseUrl,
          targetModel,
          detail: text.slice(0, 300),
        },
        null,
        2
      )
    );
    process.exitCode = 1;
    return;
  }

  const data = (await res.json()) as { data?: Array<{ id?: string }> };
  const models = (data.data ?? [])
    .map((m) => m.id)
    .filter((id): id is string => typeof id === 'string');

  console.log(
    JSON.stringify(
      {
        ok: true,
        baseUrl,
        targetModel,
        targetModelAvailable: models.includes(targetModel),
        availableModels: models,
      },
      null,
      2
    )
  );
}

main().catch((err) => {
  console.error('Verification failed:', err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
