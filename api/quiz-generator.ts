import { getDb } from "./queries/connection";
import { questions, words, type Word } from "@db/schema";
import { inArray, sql } from "drizzle-orm";
import { chatJson, hasAiConfig } from "./ai";

const QUESTIONS_PER_WORD = 2; // one cloze + one word2def
const BATCH_SIZE = 10;

type QuestionRow = {
  wordId: number;
  type: "cloze" | "word2def" | "def2word";
  prompt: string;
  options: string[];
  answerIndex: number;
  explanation: string;
  source: "ai" | "fallback";
};

type AiQuestion = {
  type: string;
  prompt: string;
  options: string[];
  answer: string;
  explanation?: string;
};

type AiBatchResponse = { word: string; questions: AiQuestion[] }[];

/** One AI-written variant question for a word the learner just got wrong. */
export type VariantQuestion = {
  wordId: number;
  type: "cloze";
  prompt: string;
  options: string[];
  answerIndex: number;
  explanation: string;
  source: "ai";
};

/** Raw (unvalidated) variant question as returned by the model. */
export type RawVariantQuestion = {
  word?: string;
  wordId?: number;
  type?: string;
  prompt?: unknown;
  options?: unknown;
  answer?: unknown;
  explanation?: unknown;
  /** Nested shape requested by the prompt: { word, questions: [...] }. */
  questions?: RawVariantQuestion[];
};

/**
 * Flatten the model payload into a flat list of raw questions.
 * Accepts both the nested shape requested by the prompt
 * (`[{ word, questions: [...] }]`) and a flat list of questions, and unwraps
 * object-wrapped payloads (`{ questions: [...] }` / `{ data: [...] }`).
 * Nested questions inherit the parent's `word` / `wordId`.
 */
function flattenRawVariantQuestions(raw: unknown): RawVariantQuestion[] {
  const top: unknown[] = Array.isArray(raw)
    ? raw
    : Array.isArray((raw as { questions?: unknown })?.questions)
      ? (raw as { questions: unknown[] }).questions
      : Array.isArray((raw as { data?: unknown })?.data)
        ? (raw as { data: unknown[] }).data
        : [];

  const out: RawVariantQuestion[] = [];
  for (const entry of top) {
    if (!entry || typeof entry !== "object") continue;
    const item = entry as RawVariantQuestion;
    if (Array.isArray(item.questions)) {
      for (const child of item.questions) {
        if (!child || typeof child !== "object") continue;
        out.push({
          ...child,
          word: child.word ?? item.word,
          wordId: child.wordId ?? item.wordId,
        });
      }
      continue;
    }
    out.push(item);
  }
  return out;
}

/**
 * Normalise a question prompt so duplicates can be compared reliably:
 * lowercase, strip punctuation/quotes, collapse whitespace.
 */
export function normalizePrompt(prompt: string): string {
  return String(prompt ?? "")
    .toLowerCase()
    .replace(/[\u2018\u2019\u201c\u201d]/g, "'")
    .replace(/[^a-z0-9\s']/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** True when `prompt` repeats any prompt in `excludePrompts` (normalised). */
export function isPromptDuplicate(
  prompt: string,
  excludePrompts: string[] = [],
): boolean {
  const key = normalizePrompt(prompt);
  if (!key) return true;
  return excludePrompts.some((p) => normalizePrompt(p) === key);
}

function shuffle<T>(arr: T[]): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** Pick distractor words from the learner's own vocabulary (same POS family first). */
function pickDistractors(pool: Word[], target: Word, count: number): Word[] {
  const family = (pos: string) => pos.replace(/[^a-z]/gi, "").slice(0, 1);
  const targetFam = family(target.pos);
  const same = shuffle(
    pool.filter((w) => w.id !== target.id && family(w.pos) === targetFam),
  );
  const rest = shuffle(
    pool.filter((w) => w.id !== target.id && family(w.pos) !== targetFam),
  );
  return [...same, ...rest].slice(0, count);
}

function buildFallbackQuestions(target: Word, pool: Word[]): QuestionRow[] {
  const distract = pickDistractors(pool, target, 3);
  if (distract.length < 3) return [];

  const defOptions = shuffle([
    target.definition,
    ...distract.map((d) => d.definition),
  ]);
  const wordOptions = shuffle([
    target.word,
    ...distract.map((d) => d.word),
  ]);
  return [
    {
      wordId: target.id,
      type: "word2def",
      prompt: `What does "${target.word}" mean?`,
      options: defOptions,
      answerIndex: defOptions.indexOf(target.definition),
      explanation: `"${target.word}" (${target.pos}) means: ${target.definition}.`,
      source: "fallback",
    },
    {
      wordId: target.id,
      type: "def2word",
      prompt: `Which word means "${target.definition}"?`,
      options: wordOptions,
      answerIndex: wordOptions.indexOf(target.word),
      explanation: `"${target.definition}" describes "${target.word}" (${target.pos}).`,
      source: "fallback",
    },
  ];
}

function buildPrompt(batch: Word[], pool: Word[], level?: string) {
  const wordList = batch
    .map((w) => `- ${w.word} (${w.pos || "?"}): ${w.definition}`)
    .join("\n");
  const poolList = shuffle(pool)
    .slice(0, 40)
    .map((w) => `${w.word} (${w.pos || "?"}): ${w.definition}`)
    .join("\n");
  const levelLine = level
    ? `\nTarget learner level: ${level}. Keep sentence difficulty and distractor vocabulary appropriate for this level.`
    : "";
  return `You are writing English vocabulary quiz questions for a learner studying English. Everything in the questions (prompts, options, explanations) MUST be in English only.${levelLine}

Target words:
${wordList}

For EACH target word, create exactly 2 multiple-choice questions:

1. type "cloze": a natural English sentence using the target word, with the target word replaced by "_____". The 4 options are English words: the target word plus 3 plausible distractors (similar part of speech and difficulty, clearly different meaning). Prefer distractors from the vocabulary pool below.
2. type "word2def": prompt is exactly: What does "<word>" mean? — the 4 options are short English definitions (similar length and style); exactly one is the correct meaning of the target word.

Rules:
- All sentences, options and explanations in English only. No Chinese.
- Options within one question must be unique.
- "answer" must be the exact text of the correct option.
- "explanation": one short English sentence reinforcing the meaning (may include a collocation or synonym).
- Keep definitions concise (under 12 words each).

Vocabulary pool (for distractors):
${poolList}

Return ONLY a JSON array, one element per target word, in this exact shape:
[{"word":"<target word>","questions":[{"type":"cloze","prompt":"...","options":["a","b","c","d"],"answer":"...","explanation":"..."},{"type":"word2def","prompt":"...","options":["a","b","c","d"],"answer":"...","explanation":"..."}]}]`;
}

export function repairAndValidate(
  item: AiQuestion,
  target: Word,
): QuestionRow | null {
  if (!item || typeof item.prompt !== "string" || !Array.isArray(item.options))
    return null;
  if (item.type !== "cloze" && item.type !== "word2def") return null;

  let options = item.options
    .filter((o): o is string => typeof o === "string" && o.trim().length > 0)
    .map((o) => o.trim());
  options = [...new Set(options)];
  if (options.length !== 4) return null;

  const answer = typeof item.answer === "string" ? item.answer.trim() : "";

  // Repair: make sure the correct answer text is actually among the options.
  const canonical = item.type === "cloze" ? target.word : target.definition;
  const findIdx = (text: string) =>
    options.findIndex((o) => o.toLowerCase() === text.toLowerCase());
  let idx = findIdx(answer);
  if (idx === -1) {
    idx = findIdx(canonical);
    if (idx === -1) {
      // replace a random option with the canonical answer
      idx = Math.floor(Math.random() * 4);
      options[idx] = canonical;
      // re-dedupe after replacement; if broken, bail
      if (new Set(options.map((o) => o.toLowerCase())).size !== 4) return null;
    }
  }

  return {
    wordId: target.id,
    type: item.type,
    prompt: item.prompt.trim(),
    options,
    answerIndex: idx,
    explanation: (item.explanation ?? "").trim(),
    source: "ai",
  };
}

/**
 * Validate AI-written variant questions: 4 distinct options, a legal answer
 * index, a non-empty prompt that does not repeat any excluded prompt, and a
 * word that belongs to the requested set.
 */
export function validateVariantQuestions(
  raw: unknown,
  targets: Word[],
  excludePrompts: string[] = [],
): VariantQuestion[] {
  const list = flattenRawVariantQuestions(raw);

  const byWord = new Map(targets.map((w) => [w.word.toLowerCase(), w]));
  const byId = new Map(targets.map((w) => [w.id, w]));
  const seen = new Set(excludePrompts.map((p) => normalizePrompt(p)));
  const out: VariantQuestion[] = [];

  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    if (typeof item.prompt !== "string") continue;
    const prompt = item.prompt.trim();
    if (!prompt) continue;

    const key = normalizePrompt(prompt);
    if (!key || seen.has(key)) continue;

    const target =
      (typeof item.wordId === "number" ? byId.get(item.wordId) : undefined) ??
      (typeof item.word === "string"
        ? byWord.get(item.word.trim().toLowerCase())
        : undefined);
    if (!target) continue;

    if (!Array.isArray(item.options)) continue;
    const options = [
      ...new Set(
        item.options
          .filter((o): o is string => typeof o === "string")
          .map((o) => o.trim())
          .filter((o) => o.length > 0),
      ),
    ];
    if (options.length !== 4) continue;

    const answer = typeof item.answer === "string" ? item.answer.trim() : "";
    let answerIndex = options.findIndex(
      (o) => o.toLowerCase() === answer.toLowerCase(),
    );
    if (answerIndex === -1) {
      answerIndex = options.findIndex(
        (o) => o.toLowerCase() === target.word.toLowerCase(),
      );
    }
    if (answerIndex < 0 || answerIndex >= options.length) continue;

    seen.add(key);
    out.push({
      wordId: target.id,
      type: "cloze",
      prompt,
      options,
      answerIndex,
      explanation:
        typeof item.explanation === "string" ? item.explanation.trim() : "",
      source: "ai",
    });
  }

  return out;
}

function buildVariantPrompt(
  targets: Word[],
  excludePrompts: string[],
  level?: string,
): string {
  const wordList = targets
    .map(
      (w) =>
        `- ${w.word} (${w.pos || "?"}): ${w.definition}${w.exampleSentence ? ` | original sentence: ${w.exampleSentence}` : ""}`,
    )
    .join("\n");
  const banned = excludePrompts
    .filter((p) => p.trim().length > 0)
    .slice(0, 40)
    .map((p) => `- ${p}`)
    .join("\n");
  const levelLine = level
    ? `\nTarget learner level: ${level}. Keep sentence difficulty and distractor vocabulary appropriate for this level.`
    : "";
  return `You are writing BRAND NEW English vocabulary questions for a learner who just got these words wrong. Everything (prompts, options, explanations) MUST be in English only.${levelLine}

Target words:
${wordList}

For EACH target word, write exactly 1 multiple-choice question of type "cloze":
- a fresh, natural English sentence using the target word, with the target word replaced by "_____";
- the sentence MUST use a different context / sentence pattern than the original sentence and than every banned prompt below;
- the 4 options are English words: the target word plus 3 plausible distractors with a clearly different meaning;
- options within one question must be unique;
- "answer" must be the exact text of the correct option;
- "explanation": one short English sentence reinforcing the meaning.

Banned prompts (never reuse these sentences or prompts):
${banned || "- (none)"}

Return ONLY a JSON array, one element per target word, in this exact shape:
[{"word":"<target word>","questions":[{"type":"cloze","prompt":"...","options":["a","b","c","d"],"answer":"...","explanation":"..."}]}]

Rules for the JSON: the top level is an array with one object per target word; each object has "word" (the exact target word) and "questions" (an array holding exactly 1 cloze question). Do not add any other keys or commentary.`;
}

/**
 * Ask DeepSeek for fresh variant questions for the given (wrong) words.
 * Throws a user-actionable Chinese error on timeout, parse failure or when
 * nothing valid survives de-duplication — never silently returns an empty list.
 */
export async function generateVariantQuestions(
  targets: Word[],
  excludePrompts: string[] = [],
  level?: string,
): Promise<VariantQuestion[]> {
  if (targets.length === 0) {
    throw new Error("没有需要生成变式题的错词，请先完成一轮练习后再试。");
  }
  if (!hasAiConfig()) {
    throw new Error(
      "AI 服务未配置（缺少 DEEPSEEK_API_KEY），无法生成错题变式题，请配置后重试。",
    );
  }

  let data: unknown;
  try {
    data = await chatJson<unknown>({
      system:
        "You are an expert ESL quiz writer. You output strictly valid JSON only.",
      user: buildVariantPrompt(targets, excludePrompts, level),
      temperature: 0.9,
      maxTokens: 4096,
      timeoutMs: 60_000,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/abort|timeout|timed out/i.test(msg)) {
      throw new Error(
        "AI 出题超时，请稍后重试（可减少错词数量或检查网络后重新生成变式题）。",
      );
    }
    throw new Error(
      `AI 生成错题变式题失败：${msg}。请稍后重试，或检查 AI 服务配置后重新生成。`,
    );
  }

  const questions = validateVariantQuestions(data, targets, excludePrompts);
  if (questions.length === 0) {
    throw new Error(
      "AI 返回的变式题全部与首轮题干重复或格式不合法，未能生成有效题目，请重新生成。",
    );
  }
  return questions;
}

async function generateBatchWithAi(
  batch: Word[],
  pool: Word[],
  level?: string,
): Promise<QuestionRow[]> {
  const data = await chatJson<AiBatchResponse | { questions?: AiBatchResponse; data?: AiBatchResponse }>({
    system:
      "You are an expert ESL quiz writer. You output strictly valid JSON only.",
    user: buildPrompt(batch, pool, level),
    temperature: 0.8,
    maxTokens: 8192,
    timeoutMs: 120_000,
  });
  // DeepSeek json_object mode may wrap the array in an object — unwrap it.
  const list: AiBatchResponse = Array.isArray(data)
    ? data
    : ((data as { questions?: AiBatchResponse }).questions ??
       (data as { data?: AiBatchResponse }).data ??
       Object.values(data ?? {}).find((v) => Array.isArray(v)) as AiBatchResponse) ?? [];
  const byWord = new Map(
    list.map((d) => [
      (d.word ?? "").toLowerCase(),
      d,
    ]),
  );
  const rows: QuestionRow[] = [];
  for (const [i, target] of batch.entries()) {
    // match by word text; AI may normalise the spelling, so also try the
    // positional entry as a fallback (order is preserved in our prompt).
    const entry =
      byWord.get(target.word.toLowerCase()) ??
      (list[i] && (list[i].questions?.length ?? 0) > 0 ? list[i] : undefined);
    let kept = 0;
    for (const q of entry?.questions ?? []) {
      const repaired = repairAndValidate(q, target);
      if (repaired) {
        rows.push(repaired);
        kept++;
      }
      if (kept >= QUESTIONS_PER_WORD) break;
    }
  }
  return rows;
}

/**
 * Ensure every given word has at least `perWord` cached questions.
 * Generates missing ones with AI (batched, parallel), falling back to
 * deterministic questions built from the vocabulary pool.
 */
export async function ensureQuestions(
  targets: Word[],
  perWord = QUESTIONS_PER_WORD,
  level?: string,
) {
  if (targets.length === 0) return;
  const db = getDb();
  const ids = targets.map((w) => w.id);

  const counts = await db
    .select({
      wordId: questions.wordId,
      n: sql<number>`count(*)`.mapWith(Number),
    })
    .from(questions)
    .where(inArray(questions.wordId, ids))
    .groupBy(questions.wordId);
  const countMap = new Map(counts.map((c) => [c.wordId, c.n]));
  const needy = targets.filter((w) => (countMap.get(w.id) ?? 0) < perWord);
  if (needy.length === 0) return;

  // Distractor pool: the learner's own vocabulary.
  const pool = await db.select().from(words).limit(400);

  const batches: Word[][] = [];
  for (let i = 0; i < needy.length; i += BATCH_SIZE) {
    batches.push(needy.slice(i, i + BATCH_SIZE));
  }

  const results = await Promise.allSettled(
    batches.map(async (batch): Promise<QuestionRow[]> => {
      if (!hasAiConfig()) throw new Error("AI not configured");
      const aiRows = await generateBatchWithAi(batch, pool, level);
      // Top up any word the AI missed with deterministic questions.
      const covered = new Set(aiRows.map((r) => r.wordId));
      const missing = batch.filter((w) => !covered.has(w.id));
      if (missing.length > 0) {
        console.warn(
          `[quiz] AI batch missed ${missing.length} word(s): ${missing.map((w) => w.word).join(", ")} — using fallback`,
        );
      }
      const fallbackRows = missing.flatMap((w) => buildFallbackQuestions(w, pool));
      return [...aiRows, ...fallbackRows];
    }),
  );

  const toInsert: QuestionRow[] = results.flatMap((r, i) => {
    if (r.status === "fulfilled") return r.value;
    console.error("[quiz] AI batch failed:", r.reason);
    // Whole batch failed → deterministic fallback for every word in it.
    return batches[i].flatMap((w) => buildFallbackQuestions(w, pool));
  });

  const CHUNK = 50;
  for (let i = 0; i < toInsert.length; i += CHUNK) {
    await db.insert(questions).values(toInsert.slice(i, i + CHUNK));
  }
}
