import { getDb } from "./queries/connection";
import { essays, words, type Essay, type Word } from "@db/schema";
import { and, asc, eq, isNull, lt, or } from "drizzle-orm";
import { chatJson, hasAiConfig } from "./ai";
import { todayStartBeijing } from "./quizRouter";

const MAX_WORDS_PER_ESSAY = 40;

export type EssayRow = Pick<
  Essay,
  "id" | "title" | "content" | "targetWords" | "source" | "createdAt"
>;

function escapeRegExp(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Case-insensitive word-boundary match; also accepts common inflections. */
export function wordPattern(word: string): RegExp {
  let base = escapeRegExp(word);
  // consonant + y → allow y/i swap: happy → happily, babies
  if (/[^aeiou]y$/i.test(word)) {
    base = `${escapeRegExp(word.slice(0, -1))}[yi]`;
  } else {
    // allow doubled final consonant before a suffix: run → running, stop → stopped
    const last = word[word.length - 1];
    if (last && /[bcdfghjklmnpqrstvwxz]/i.test(last) && !/(.)\1$/i.test(word)) {
      base = `${base}${escapeRegExp(last)}?`;
    }
  }
  return new RegExp(`\\b${base}(s|es|ed|d|ing|ly)?\\b`, "i");
}

export function wordAppears(word: string, text: string): boolean {
  return wordPattern(word).test(text);
}

/** Pick vocabulary for an essay: least-seen learning words first, then fill. */
export async function pickEssayWords(count: number): Promise<Word[]> {
  const db = getDb();
  const start = todayStartBeijing();
  const fresh = await db
    .select()
    .from(words)
    .where(
      and(
        eq(words.status, "learning"),
        or(isNull(words.lastPracticedAt), lt(words.lastPracticedAt, start)),
      ),
    )
    .orderBy(asc(words.timesSeen), asc(words.id))
    .limit(count);

  if (fresh.length >= count) return fresh;

  const rest = await db
    .select()
    .from(words)
    .orderBy(asc(words.timesSeen), asc(words.id))
    .limit(count * 2);
  const seen = new Set(fresh.map((w) => w.id));
  return [...fresh, ...rest.filter((w) => !seen.has(w.id))].slice(0, count);
}

type AiEssayResponse = { title?: string; content?: string };

function buildPrompt(targets: Word[], theme?: string, level?: string) {
  const wordList = targets
    .map((w) => `- ${w.word} (${w.pos || "?"}): ${w.definition}`)
    .join("\n");
  const themeLine = theme
    ? `\nTheme of the story: "${theme}".`
    : "\nChoose any engaging everyday theme (school, work, travel, friendship, a small adventure…).";
  const levelLine = level
    ? `\nTarget learner level: ${level}. Adjust vocabulary difficulty and sentence complexity accordingly.`
    : "";
  return `You are writing a short English story to help a Chinese learner memorise vocabulary. Everything MUST be in English only.${levelLine}

Target vocabulary (use EVERY word naturally in the story, exact spelling; inflected forms like plural/past tense are allowed):
${wordList}
${themeLine}

Requirements:
- Write one coherent short story of about 120-200 words, intermediate (B1) level, with a clear beginning and ending.
- Weave the target words in naturally — do NOT list them, do NOT mark or bold them in the text.
- Keep sentences short and readable.
- "title": a short catchy English title (max 10 words).
- "content": the story text; separate paragraphs with a blank line (\\n\\n).

Return ONLY a JSON object in this exact shape:
{"title":"...","content":"..."}`;
}

/** Deterministic fallback when AI is unavailable: a readable vocabulary story. */
function buildFallbackEssay(targets: Word[], theme?: string) {
  const intro = theme
    ? `I want to tell you a little story about ${theme}. It helped me learn some new English words.`
    : "Let me tell you a little story about my day. It helped me learn some new English words.";
  const sentences = targets.map((w) => {
    const pos = w.pos ? ` ${w.pos}` : "";
    return `The word "${w.word}"${pos} means ${w.definition.replace(/[.?!]+$/, "")}. I tried to use it in a sentence of my own, and it felt good to say it out loud.`;
  });
  const outro =
    "When I read the whole story again, every new word felt easier to remember.";
  const half = Math.ceil(sentences.length / 2);
  return {
    title: "My Vocabulary Story",
    content: [intro, ...sentences.slice(0, half)].join(" ") +
      "\n\n" +
      [...sentences.slice(half), outro].join(" "),
  };
}

async function generateWithAi(
  targets: Word[],
  theme?: string,
  level?: string,
): Promise<{ title: string; content: string }> {
  const data = await chatJson<AiEssayResponse>({
    system:
      "You are an expert ESL story writer. You output strictly valid JSON only.",
    user: buildPrompt(targets, theme, level),
    temperature: 0.9,
    maxTokens: 4096,
    timeoutMs: 120_000,
  });
  const title = typeof data?.title === "string" ? data.title.trim() : "";
  const content = typeof data?.content === "string" ? data.content.trim() : "";
  if (!title || !content || content.split(/\s+/).length < 40) {
    throw new Error("AI essay was empty or too short");
  }
  return { title, content };
}

/**
 * Generate a new reading essay built around `count` vocabulary words and
 * persist it. Falls back to a template story when AI is not configured
 * or fails.
 */
export async function generateEssay(input: {
  count: number;
  theme?: string;
  level?: string;
}): Promise<EssayRow> {
  const db = getDb();
  const count = Math.min(Math.max(input.count, 5), MAX_WORDS_PER_ESSAY);
  const targets = await pickEssayWords(count);
  if (targets.length === 0) {
    throw new Error("词库里还没有单词，请先到「导入」页添加词表");
  }

  let title: string;
  let content: string;
  let source: "ai" | "fallback" = "ai";
  if (hasAiConfig()) {
    try {
      const ai = await generateWithAi(targets, input.theme, input.level);
      title = ai.title;
      content = ai.content;
    } catch (err) {
      console.error("[essay] AI generation failed, using fallback:", err);
      const fb = buildFallbackEssay(targets, input.theme);
      title = fb.title;
      content = fb.content;
      source = "fallback";
    }
  } else {
    const fb = buildFallbackEssay(targets, input.theme);
    title = fb.title;
    content = fb.content;
    source = "fallback";
  }

  // Highlight only the words that actually appear (allowing inflections).
  const used = targets
    .filter((w) => wordAppears(w.word, content))
    .map((w) => w.word);

  const [row] = await db.insert(essays).values({
    title,
    content,
    targetWords: used,
    source,
  });
  const id = Number((row as { insertId?: number | bigint }).insertId ?? 0);

  return {
    id,
    title,
    content,
    targetWords: used,
    source,
    createdAt: new Date(),
  };
}
