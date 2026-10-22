import { z } from "zod";
import { createRouter, publicQuery } from "./middleware";
import { getDb } from "./queries/connection";
import { practiceLogs, questions, words, type Word } from "@db/schema";
import { and, asc, desc, eq, inArray, isNull, lte, or, sql } from "drizzle-orm";
import { ensureQuestions } from "./quiz-generator";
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

function toSessionWord(w: Word) {
  return { id: w.id, word: w.word, pos: w.pos, definition: w.definition };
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
        size: z.number().int().min(1).max(40).default(20),
        mode: z.enum(["due", "mistakes"]).default("due"),
        wordIds: z.array(z.number().int()).max(40).optional(),
        level: z.string().trim().max(30).optional(),
      }),
    )
    .mutation(async ({ input }) => {
      const db = getDb();
      let sessionWords: Word[];

      if (input.wordIds && input.wordIds.length > 0) {
        sessionWords = await db
          .select()
          .from(words)
          .where(
            and(eq(words.status, "learning"), inArray(words.id, input.wordIds)),
          )
          .limit(input.size);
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
          .limit(input.size * 2);
        sessionWords = [...candidates]
          .sort(() => Math.random() - 0.5)
          .slice(0, input.size);
      } else {
        const candidates = await db
          .select()
          .from(words)
          .where(and(eq(words.status, "learning"), dueNow()))
          .orderBy(asc(words.dueAt), asc(words.timesSeen), asc(words.id))
          .limit(input.size * 2);
        // light shuffle so repeated sessions aren't identical
        sessionWords = [...candidates]
          .sort(() => Math.random() - 0.5)
          .slice(0, input.size);
      }

      await ensureQuestions(sessionWords, undefined, input.level);

      return {
        words: sessionWords.map(toSessionWord),
      };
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
