/**
 * DeepSeek AI helper — calls the OpenAI-compatible chat completions endpoint.
 * Credentials come from .env DEEPSEEK_* (user-provided key).
 */

const AI_API_KEY = process.env.DEEPSEEK_API_KEY ?? "";
const AI_BASE_URL = (
  process.env.DEEPSEEK_BASE_URL ?? "https://api.deepseek.com"
).replace(/\/$/, "");
const AI_MODEL = process.env.DEEPSEEK_MODEL ?? "deepseek-chat";

export function hasAiConfig() {
  return Boolean(AI_API_KEY);
}

/** Extract the first JSON value (object or array) from model output. */
function extractJson<T>(text: string): T {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1] : text;
  const start = candidate.search(/[[{]/);
  if (start === -1) throw new Error("AI response contained no JSON");
  // walk to the matching closing bracket
  const open = candidate[start];
  const close = open === "[" ? "]" : "}";
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = start; i < candidate.length; i++) {
    const ch = candidate[i];
    if (esc) {
      esc = false;
      continue;
    }
    if (ch === "\\") {
      esc = true;
      continue;
    }
    if (ch === '"') inStr = !inStr;
    if (inStr) continue;
    if (ch === open) depth++;
    if (ch === close) {
      depth--;
      if (depth === 0) {
        return JSON.parse(candidate.slice(start, i + 1)) as T;
      }
    }
  }
  throw new Error("AI response JSON was truncated");
}

export async function chatJson<T>(params: {
  system: string;
  user: string;
  temperature?: number;
  maxTokens?: number;
  timeoutMs?: number;
}): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(),
    params.timeoutMs ?? 60_000,
  );
  try {
    const res = await fetch(`${AI_BASE_URL}/chat/completions`, {
      method: "POST",
      signal: controller.signal,
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${AI_API_KEY}`,
      },
      body: JSON.stringify({
        model: AI_MODEL,
        temperature: params.temperature ?? 0.7,
        max_tokens: params.maxTokens ?? 4096,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: params.system },
          { role: "user", content: params.user },
        ],
      }),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new Error(`AI request failed: ${res.status} ${body.slice(0, 200)}`);
    }
    const data = (await res.json()) as {
      choices?: { message?: { content?: string } }[];
    };
    const content = data.choices?.[0]?.message?.content ?? "";
    return extractJson<T>(content);
  } finally {
    clearTimeout(timer);
  }
}
