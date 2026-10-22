import { chatJson, hasAiConfig } from "./ai";

export type ParsedEntry = { word: string; pos: string; definition: string };

export type ParseResult = {
  entries: ParsedEntry[];
  rejected: string[];
  source: "ai" | "fallback";
};

const MAX_ENTRIES = 300;
const CHUNK_SIZE = 60;

/** English headword or phrase (letters, spaces, hyphens, apostrophes). */
const WORD_RE = /^[A-Za-z](?:[A-Za-z'’\- ]*[A-Za-z])?$/;

function normalizeWord(w: string): string {
  return w
    .trim()
    .replace(/[’]/g, "'")
    .replace(/\s+/g, " ")
    .toLowerCase();
}

/** Filter, normalise and de-dupe raw entries. */
function sanitizeEntries(raw: unknown[]): ParsedEntry[] {
  const out: ParsedEntry[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const e = item as Record<string, unknown>;
    const word = normalizeWord(String(e.word ?? ""));
    if (!word || word.length > 128 || !WORD_RE.test(word)) continue;
    if (seen.has(word)) continue;
    const definition = String(e.definition ?? "").trim().slice(0, 500);
    if (!definition) continue;
    const pos = String(e.pos ?? "").trim().slice(0, 32);
    seen.add(word);
    out.push({ word, pos, definition });
    if (out.length >= MAX_ENTRIES) break;
  }
  return out;
}

type AiParseResponse = { entries?: unknown[]; words?: unknown[]; data?: unknown[] } | unknown[];

function unwrapAiList(data: AiParseResponse): unknown[] {
  if (Array.isArray(data)) return data;
  const obj = data as { entries?: unknown[]; words?: unknown[]; data?: unknown[] };
  return obj?.entries ?? obj?.words ?? obj?.data ??
    (Object.values(obj ?? {}).find((v) => Array.isArray(v)) as unknown[]) ?? [];
}

/** Strip leading bullets / numbering from a line. */
function stripPrefix(line: string): string {
  return line.replace(/^\s*(?:[-*•·]|\d+[.、)】]|[（(]\d+[)）])\s*/, "");
}

/**
 * Deterministic fallback (no AI): only understands "word - meaning" style
 * lines; bare words without a meaning are reported as rejected.
 */
export function parseFallback(lines: string[]): ParseResult {
  const entries: ParsedEntry[] = [];
  const rejected: string[] = [];
  for (const raw of lines) {
    const line = stripPrefix(raw);
    const m = line.match(/^(.+?)\s*[\t\-–—:：]\s*(.+)$/);
    if (!m) {
      const w = normalizeWord(line);
      if (w && WORD_RE.test(w)) rejected.push(raw.trim());
      continue;
    }
    const word = normalizeWord(m[1]);
    const definition = m[2].trim().slice(0, 500);
    if (!word || !WORD_RE.test(word) || !definition) {
      rejected.push(raw.trim());
      continue;
    }
    if (entries.some((e) => e.word === word)) continue;
    entries.push({ word, pos: "", definition });
    if (entries.length >= MAX_ENTRIES) break;
  }
  return { entries, rejected: rejected.slice(0, 20), source: "fallback" };
}

function buildPrompt(chunk: string[], startIdx: number) {
  const lines = chunk.map((l, i) => `${startIdx + i + 1}. ${l}`).join("\n");
  return `Extract vocabulary entries from the learner's messy notes below. Each line may be: just an English word or phrase, "word meaning", "word pos meaning", possibly with bullets, numbering, or a Chinese gloss.

Rules:
- "word": the English headword or phrase, in lowercase; keep phrasal verbs like "take off" or hyphenated words intact; max 5 words.
- "pos": a short tag such as n. / v. / adj. / adv. / phr. / prep. / conj. — use "" if unknown.
- "definition": a concise English gloss (max 12 words) of the meaning shown on that line; if the line has only the word, give its most common meaning.
- Skip lines that contain no English vocabulary.
- One entry per distinct word.

Return ONLY a JSON array in this exact shape:
[{"word":"...","pos":"...","definition":"..."}]

Lines:
${lines}`;
}

/**
 * Parse free-form text into vocabulary entries with AI (chunked, parallel),
 * falling back to a deterministic "word - meaning" parser when AI is not
 * configured or fails.
 */
export async function parseWordsText(text: string): Promise<ParseResult> {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, MAX_ENTRIES * 2);

  if (lines.length === 0) {
    return { entries: [], rejected: [], source: hasAiConfig() ? "ai" : "fallback" };
  }

  if (hasAiConfig()) {
    try {
      const chunks: string[][] = [];
      for (let i = 0; i < lines.length; i += CHUNK_SIZE) {
        chunks.push(lines.slice(i, i + CHUNK_SIZE));
      }
      const results = await Promise.all(
        chunks.map((chunk, ci) =>
          chatJson<AiParseResponse>({
            system:
              "You are a vocabulary extraction assistant. You output strictly valid JSON only.",
            user: buildPrompt(chunk, ci * CHUNK_SIZE),
            temperature: 0.2,
            maxTokens: 4096,
            timeoutMs: 90_000,
          }).then(unwrapAiList),
        ),
      );
      return {
        entries: sanitizeEntries(results.flat()),
        rejected: [],
        source: "ai",
      };
    } catch (err) {
      console.error("[parse] AI word parsing failed, using fallback:", err);
      // fall through to deterministic parser
    }
  }

  return parseFallback(lines);
}
