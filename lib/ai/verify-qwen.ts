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

async function probeEndpoint(baseUrl: string, apiKey: string) {
  const res = await fetch(`${baseUrl.replace(/\/+$/, '')}/models`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${apiKey}` },
  });
  const text = await res.text().catch(() => '');
  return { status: res.status, ok: res.ok, text };
}

async function main() {
  loadEnvLocal();
  const apiKey = process.env.QWEN_API_KEY?.trim();
  const baseUrl =
    process.env.QWEN_BASE_URL?.trim() ||
    'https://dashscope.aliyuncs.com/compatible-mode/v1';

  if (!apiKey) {
    console.log(JSON.stringify({ ok: false, reason: 'MISSING_QWEN_API_KEY' }, null, 2));
    process.exitCode = 1;
    return;
  }

  const probe = await probeEndpoint(baseUrl, apiKey);
  if (probe.ok) {
    try {
      const json = JSON.parse(probe.text) as { data?: Array<{ id?: string }> };
      const allModels = (json.data ?? [])
        .map((m) => m.id)
        .filter((id): id is string => typeof id === 'string');
      const qwenMatches = allModels.filter(
        (id) => /qwen.*(3\.8|3\.6|3\.5|3-vl|vl-max|max|omni)/i.test(id)
      );
      const png1x1 =
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
      const visionRes = await fetch(`${baseUrl.replace(/\/+$/, '')}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model: 'qwen3.8-max',
          response_format: { type: 'json_object' },
          messages: [
            { role: 'system', content: 'You MUST output valid JSON with keys ok and saw_image.' },
            {
              role: 'user',
              content: [
                { type: 'text', text: 'Inspect this tiny test image and return JSON.' },
                { type: 'image_url', image_url: { url: `data:image/png;base64,${png1x1}` } },
              ],
            },
          ],
        }),
      });
      const visionText = await visionRes.text().catch(() => '');

      console.log(
        JSON.stringify(
          {
            ok: true,
            baseUrl,
            totalModels: allModels.length,
            hasQwen38Max: allModels.includes('qwen3.8-max'),
            visionTestStatus: visionRes.status,
            visionTestSample: visionText.slice(0, 400),
          },
          null,
          2
        )
      );
      return;
    } catch {
      console.log(JSON.stringify({ ok: true, baseUrl, raw: probe.text }, null, 2));
      return;
    }
  }

  console.log(
    JSON.stringify(
      {
        ok: false,
        baseUrl,
        status: probe.status,
        detail: probe.text,
      },
      null,
      2
    )
  );
  process.exitCode = 1;
}

main().catch((err) => {
  console.error('Qwen verification failed:', err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
