import { z } from "zod";
import { createRouter, publicQuery } from "./middleware";
import { getDb } from "./queries/connection";
import { practiceLogs, questions, words, type Word } from "@db/schema";
import { and, asc, desc, eq, inArray, isNull, lte, or, sql } from "drizzle-orm";
import { ensureQuestions, generateVariantQuestions } from "./quiz-generator";
import { scheduleNext } from "./srs";

/** Start of today in Beijing time (UTC+8), as an absolute Date. */
export function todayStartBeijing(): Date {
  const now = Date.now();
  const bj = new Date(now + 8 * 3600_000);
  const midnightUtc = Date.UTC(
    bj.getUTCFullYear(),
    bj.getUTCMonth(),
    bj.getUTCDate(),
  );
  return new Date(midnightUtc - 8 * 3600_000);
}

/** Condition: word is due for review right now (SRS). */
function dueNow() {
  return or(isNull(words.dueAt), lte(words.dueAt, new Date()));
}

/** Allowed learning-batch sizes (词档位). */
export const SESSION_SIZES = [10, 15, 20] as const;
export type SessionSize = (typeof SESSION_SIZES)[number];

/**
 * Display sentence for a word: prefer the original sentence captured on the
 * web page, then a real cloze sentence from the question bank (with the blank
 * filled in), and only then a dictionary-style fallback so the card is never
 * empty.
 */
export function pickExampleSentence(
  w: {
    word: string;
    pos?: string | null;
    definition: string;
    exampleSentence?: string | null;
  },
  bankSentence?: string | null,
): string {
  const original = (w.exampleSentence ?? "").trim();
  if (original) return original;
  const bank = (bankSentence ?? "").trim();
  if (bank) return bank;
  const pos = (w.pos ?? "").trim();
  const def = w.definition.trim().replace(/\.$/, "");
  return `e.g. "${w.word}"${pos ? ` (${pos})` : ""} — ${def}.`;
}

/** Fill the cloze blank of a bank prompt with the target word. */
export function fillClozePrompt(prompt: string, word: string): string {
  const filled = prompt.replace(/_{2,}/g, word).trim();
  return filled;
}

function toSessionWord(w: Word, bankSentence?: string | null) {
  return {
    id: w.id,
    word: w.word,
    pos: w.pos,
    definition: w.definition,
    exampleSentence: w.exampleSentence ?? null,
    sourceUrl: w.sourceUrl ?? null,
    example: pickExampleSentence(w, bankSentence),
  };
}

export const quizRouter = createRouter({
  /**
   * Pick a practice batch.
   * - mode "due" (default): learning words whose SRS due time has arrived,
   *   most-overdue and least-practised first.
   * - mode "mistakes": learning words with past wrong answers, worst
   *   error-rate first (错题复习).
   * - wordIds: practise exactly these words (e.g. after finishing an essay).
   * Generates & caches questions for any word that doesn't have them yet.
   */
  startSession: publicQuery
    .input(
      z.object({
        count: z
          .union([z.literal(10), z.literal(15), z.literal(20)])
          .optional(),
        /** @deprecated use `count`; kept so older clients keep working. */
        size: z.number().int().min(1).max(40).optional(),
        mode: z.enum(["due", "mistakes"]).default("due"),
        wordIds: z.array(z.number().int()).max(40).optional(),
        level: z.string().trim().max(30).optional(),
      }),
    )
    .mutation(async ({ input }) => {
      const db = getDb();
      // 词库不足时按实际可学词数返回（limit 天然截断）。
      const limit = input.count ?? input.size ?? 10;
      let sessionWords: Word[];

      if (input.wordIds && input.wordIds.length > 0) {
        sessionWords = await db
          .select()
          .from(words)
          .where(
            and(eq(words.status, "learning"), inArray(words.id, input.wordIds)),
          )
          .limit(limit);
      } else if (input.mode === "mistakes") {
        const candidates = await db
          .select()
          .from(words)
          .where(
            and(
              eq(words.status, "learning"),
              sql`${words.timesSeen} > ${words.timesCorrect}`,
            ),
          )
          .orderBy(
            desc(sql`(${words.timesSeen} - ${words.timesCorrect}) / (${words.timesSeen} + 1)`),
            desc(words.timesSeen),
          )
          .limit(limit * 2);
        sessionWords = [...candidates]
          .sort(() => Math.random() - 0.5)
          .slice(0, limit);
      } else {
        const candidates = await db
          .select()
          .from(words)
          .where(and(eq(words.status, "learning"), dueNow()))
          .orderBy(asc(words.dueAt), asc(words.timesSeen), asc(words.id))
          .limit(limit * 2);
        // light shuffle so repeated sessions aren't identical
        sessionWords = [...candidates]
          .sort(() => Math.random() - 0.5)
          .slice(0, limit);
      }

      await ensureQuestions(sessionWords, undefined, input.level);

      // 兜底例句：优先用题库里该词的 cloze 题干（把 _____ 填回目标词）。
      const bankSentences = new Map<number, string>();
      const missingIds = sessionWords
        .filter((w) => !(w.exampleSentence ?? "").trim())
        .map((w) => w.id);
      if (missingIds.length > 0) {
        const rows = await db
          .select({
            wordId: questions.wordId,
            prompt: questions.prompt,
          })
          .from(questions)
          .where(
            and(
              inArray(questions.wordId, missingIds),
              eq(questions.type, "cloze"),
            ),
          )
          .orderBy(asc(questions.id));
        for (const row of rows) {
          if (bankSentences.has(row.wordId)) continue;
          const prompt = (row.prompt ?? "").trim();
          if (!prompt || !/_{2,}/.test(prompt)) continue;
          bankSentences.set(row.wordId, prompt);
        }
      }

      return {
        words: sessionWords.map((w) => {
          const prompt = bankSentences.get(w.id);
          return toSessionWord(
            w,
            prompt ? fillClozePrompt(prompt, w.word) : null,
          );
        }),
      };
    }),

  /**
   * 错题变式出题：为答错的词生成全新语境的选择题，
   * 强制拦截与首轮题干（excludePrompts）重复的题目。
   */
  generateVariant: publicQuery
    .input(
      z.object({
        wordIds: z.array(z.number().int()).min(1).max(20),
        excludePrompts: z.array(z.string()).default([]),
        level: z.string().trim().max(30).optional(),
      }),
    )
    .mutation(async ({ input }) => {
      const db = getDb();
      const rows = await db
        .select()
        .from(words)
        .where(inArray(words.id, input.wordIds));
      const byId = new Map(rows.map((w) => [w.id, w]));
      const targets = input.wordIds
        .map((id) => byId.get(id))
        .filter((w): w is Word => Boolean(w));
      if (targets.length === 0) {
        throw new Error("未找到对应的错词，无法生成变式题，请重新开始一轮练习。");
      }
      const questions = await generateVariantQuestions(
        targets,
        input.excludePrompts,
        input.level,
      );
      return { questions };
    }),

  /** Cached questions for one word (generated at session start). */
  forWord: publicQuery
    .input(z.object({ wordId: z.number() }))
    .query(async ({ input }) => {
      const db = getDb();
      const rows = await db
        .select()
        .from(questions)
        .where(eq(questions.wordId, input.wordId))
        .orderBy(asc(questions.id));
      return rows.map((q) => ({
        id: q.id,
        type: q.type,
        prompt: q.prompt,
        options: q.options,
        answerIndex: q.answerIndex,
        explanation: q.explanation ?? "",
        source: q.source,
      }));
    }),

  /** Record one answer: bump counters, write a practice log, schedule SRS. */
  recordResult: publicQuery
    .input(z.object({ wordId: z.number(), correct: z.boolean() }))
    .mutation(async ({ input }) => {
      const db = getDb();
      const [w] = await db
        .select({
          intervalDays: words.intervalDays,
          ease: words.ease,
        })
        .from(words)
        .where(eq(words.id, input.wordId));
      if (!w) return { ok: false };

      const next = scheduleNext(w, input.correct);
      await db
        .update(words)
        .set({
          timesSeen: sql`${words.timesSeen} + 1`,
          lastPracticedAt: new Date(),
          dueAt: next.dueAt,
          intervalDays: next.intervalDays,
          ease: next.ease,
          ...(input.correct
            ? { timesCorrect: sql`${words.timesCorrect} + 1` }
            : {}),
        })
        .where(eq(words.id, input.wordId));

      await db.insert(practiceLogs).values({
        wordId: input.wordId,
        correct: input.correct ? 1 : 0,
        source: "quiz",
      });
      return { ok: true };
    }),
});
