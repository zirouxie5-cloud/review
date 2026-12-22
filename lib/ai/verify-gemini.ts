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
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    console.log(JSON.stringify({ ok: false, reason: 'MISSING_GEMINI_API_KEY' }, null, 2));
    process.exitCode = 1;
    return;
  }

  // 1. Try Google AI Studio (generativelanguage.googleapis.com)
  const glRes = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}`
  ).catch((e) => ({ ok: false, status: 0, text: async () => String(e) }));

  const glText = await glRes.text();
  if (glRes.ok) {
    const json = JSON.parse(glText) as { models?: Array<{ name?: string }> };
    const names = (json.models ?? [])
      .map((m) => (m.name || '').replace(/^models\//, ''))
      .filter(Boolean);
    const geminiMatches = names.filter((n) => /gemini-4/i.test(n));
    const png1x1 =
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    const testModel = geminiMatches.includes('gemini-4-carbon')
      ? 'gemini-4-carbon'
      : geminiMatches[0] || 'gemini-4-neon';

    const genRes = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${testModel}:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: {
            parts: [{ text: 'You MUST output valid JSON with keys ok and saw_image.' }],
          },
          contents: [
            {
              role: 'user',
              parts: [
                { text: 'Inspect this test image and return JSON.' },
                { inlineData: { mimeType: 'image/png', data: png1x1 } },
              ],
            },
          ],
          generationConfig: {
            responseMimeType: 'application/json',
          },
        }),
      }
    );
    const genText = await genRes.text().catch(() => '');

    console.log(
      JSON.stringify(
        {
          endpoint: 'generativelanguage',
          ok: true,
          gemini4Models: geminiMatches,
          testedModel: testModel,
          visionTestStatus: genRes.status,
          visionTestSample: genText.slice(0, 400),
        },
        null,
        2
      )
    );
    return;
  }

  // 2. Try Vertex AI Express Mode (aiplatform.googleapis.com) with common candidate model IDs
  const candidates = [
    'gemini-4.0-pro',
    'gemini-4.0-flash',
    'gemini-4-pro',
    'gemini-4-flash',
    'gemini-3.5-pro',
    'gemini-3.5-flash',
    'gemini-3.0-pro',
    'gemini-3.0-flash',
    'gemini-2.5-pro',
    'gemini-2.5-flash',
  ];

  const vertexResults: Array<{ model: string; status: number; sample: string }> = [];
  for (const model of candidates) {
    const url = `https://aiplatform.googleapis.com/v1/publishers/google/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const r = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: 'Return JSON {"ok":true}' }] }],
      }),
    }).catch((e) => ({ ok: false, status: 0, text: async () => String(e) }));
    const body = await r.text();
    vertexResults.push({ model, status: r.status, sample: body.slice(0, 180) });
    if (r.ok) {
      console.log(
        JSON.stringify(
          {
            endpoint: 'vertex_express',
            ok: true,
            workingModel: model,
            glStatus: glRes.status,
            vertexResults,
          },
          null,
          2
        )
      );
      return;
    }
  }

  console.log(
    JSON.stringify(
      {
        ok: false,
        glStatus: glRes.status,
        glError: glText.slice(0, 300),
        vertexResults,
      },
      null,
      2
    )
  );
  process.exitCode = 1;
}

main().catch((err) => {
  console.error('Gemini verification failed:', err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
