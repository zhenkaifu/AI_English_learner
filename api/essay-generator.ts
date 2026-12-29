import { getDb } from "./queries/connection";
import { essays, words, type Essay, type Word } from "@db/schema";
import { and, asc, eq, inArray, isNull, lt, or } from "drizzle-orm";
import { chatJson, hasAiConfig } from "./ai";
import { todayStartBeijing } from "./quizRouter";

const MAX_WORDS_PER_ESSAY = 40;

export type EssayRow = Pick<
  Essay,
  "id" | "title" | "content" | "targetWords" | "source" | "createdAt"
>;

/**
 * Target word detail returned to the client so the reading view can show a
 * tap-to-define popover without another round trip.
 */
export type EssayTargetWord = {
  id: number;
  word: string;
  pos: string;
  definition: string;
  phonetic: string;
};

export type GeneratedEssay = EssayRow & {
  /** Full metadata for every target word of this essay. */
  targetWordDetails: EssayTargetWord[];
  /** Target words the essay text failed to cover (empty when complete). */
  missingWords: string[];
};

/** Map a `words` row to the client-facing target word detail. */
export function toTargetWordDetail(w: Word): EssayTargetWord {
  return {
    id: w.id,
    word: w.word,
    pos: w.pos ?? "",
    definition: w.definition,
    phonetic: (w as { phonetic?: string | null }).phonetic ?? "",
  };
}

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

/**
 * Build the story-writing prompt for an explicit list of target words.
 * The JSON shape shown in the prompt MUST stay in sync with the parser in
 * `generateWithAi` (see api/essay-generator.test.ts).
 */
export function buildTargetWordsPrompt(
  targets: Word[],
  theme?: string,
  level?: string,
): string {
  return buildPrompt(targets, theme, level);
}

/**
 * Return the target words that do NOT appear in `content` (inflections allowed).
 * An empty array means the essay covers every target word.
 */
export function findMissingTargetWords(
  targets: Pick<Word, "word">[],
  content: string,
): string[] {
  return targets
    .filter((w) => !wordAppears(w.word, content))
    .map((w) => w.word);
}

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
  let data: AiEssayResponse | null;
  try {
    data = await chatJson<AiEssayResponse>({
      system:
        "You are an expert ESL story writer. You output strictly valid JSON only.",
      user: buildPrompt(targets, theme, level),
      temperature: 0.9,
      maxTokens: 4096,
      timeoutMs: 120_000,
    });
  } catch (err) {
    // Wrap raw transport / HTTP / JSON errors into a clear Chinese message.
    const detail = err instanceof Error ? err.message : String(err);
    throw new Error(`AI 生成短文失败，请稍后重试：${detail}`);
  }
  const title = typeof data?.title === "string" ? data.title.trim() : "";
  const content = typeof data?.content === "string" ? data.content.trim() : "";
  if (!title || !content || content.split(/\s+/).length < 40) {
    throw new Error("AI 生成的短文为空或内容过短，请稍后重试");
  }
  return { title, content };
}

/**
 * Load an explicit, de-duplicated list of word ids (order preserved).
 * Throws a clear Chinese error when none of the ids resolve to a word.
 */
export async function loadWordsByIds(wordIds: number[]): Promise<Word[]> {
  const unique = [...new Set(wordIds)];
  if (unique.length === 0) {
    throw new Error("未提供有效的单词 ID，无法生成短文");
  }
  const db = getDb();
  const rows = await db.select().from(words).where(inArray(words.id, unique));
  const byId = new Map(rows.map((w) => [w.id, w]));
  const ordered = unique
    .map((id) => byId.get(id))
    .filter((w): w is Word => Boolean(w));
  if (ordered.length === 0) {
    throw new Error("指定的单词 ID 均无效，找不到对应的单词，请刷新后重试");
  }
  return ordered;
}

/**
 * Generate a new reading essay built around `count` vocabulary words (or an
 * explicit `wordIds` list) and persist it.
 *
 * AI failures are surfaced as clear Chinese errors instead of being silently
 * downgraded to a template story: when `wordIds` is given the essay must cover
 * exactly those words, and a template story cannot do that. The template
 * fallback is only used for the legacy count-based path when AI is not
 * configured at all.
 */
export async function generateEssay(input: {
  count?: number;
  wordIds?: number[];
  theme?: string;
  level?: string;
}): Promise<GeneratedEssay> {
  const db = getDb();
  const targets = input.wordIds
    ? await loadWordsByIds(input.wordIds)
    : await pickEssayWords(
        Math.min(Math.max(input.count ?? 15, 5), MAX_WORDS_PER_ESSAY),
      );
  if (targets.length === 0) {
    throw new Error("词库里还没有单词，请先到「导入」页添加词表");
  }

  let title: string;
  let content: string;
  let source: "ai" | "fallback" = "ai";
  if (hasAiConfig()) {
    // Never swallow AI errors: propagate the clear Chinese message upward.
    const ai = await generateWithAi(targets, input.theme, input.level);
    title = ai.title;
    content = ai.content;
  } else if (input.wordIds) {
    // An explicit word list must be covered exactly, so a template story is
    // not an acceptable substitute — tell the caller AI is unavailable.
    throw new Error("AI 服务未配置，无法按指定单词生成短文，请先配置 AI 后重试");
  } else {
    const fb = buildFallbackEssay(targets, input.theme);
    title = fb.title;
    content = fb.content;
    source = "fallback";
  }

  // Highlight only the words that actually appear (allowing inflections).
  const missingWords = findMissingTargetWords(targets, content);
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
    targetWordDetails: targets.map(toTargetWordDetail),
    missingWords,
  };
}
