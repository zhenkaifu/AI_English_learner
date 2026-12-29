import { z } from "zod";
import { createRouter, publicQuery } from "./middleware";
import { getDb } from "./queries/connection";
import { essays, practiceLogs, words } from "@db/schema";
import { desc, eq, inArray, sql } from "drizzle-orm";
import { generateEssay } from "./essay-generator";

export const essaysRouter = createRouter({
  /** Previously generated essays, newest first. */
  list: publicQuery.query(async () => {
    const db = getDb();
    const rows = await db
      .select({
        id: essays.id,
        title: essays.title,
        targetWords: essays.targetWords,
        source: essays.source,
        createdAt: essays.createdAt,
      })
      .from(essays)
      .orderBy(desc(essays.id))
      .limit(20);
    return rows;
  }),

  get: publicQuery
    .input(z.object({ id: z.number() }))
    .query(async ({ input }) => {
      const db = getDb();
      const [row] = await db
        .select()
        .from(essays)
        .where(eq(essays.id, input.id));
      if (!row) throw new Error("文章不存在");
      // Look up pos/definition for the essay's target words (for tap-to-define).
      const details = row.targetWords.length
        ? await db
            .select({ id: words.id, word: words.word, pos: words.pos, definition: words.definition })
            .from(words)
            .where(inArray(words.word, row.targetWords))
        : [];
      const wordDetails = Object.fromEntries(
        details.map((d) => [
          d.word.toLowerCase(),
          { pos: d.pos, definition: d.definition },
        ]),
      );
      const wordIds = details.map((d) => d.id);
      return { ...row, wordDetails, wordIds };
    }),

  /**
   * Generate a fresh essay around `count` vocabulary words, or around an
   * explicit list of word ids (used by the stage-2 background pre-generation
   * so the essay matches exactly the words the learner has not mastered yet).
   */
  generate: publicQuery
    .input(
      z.object({
        count: z.number().int().min(5).max(40).default(15),
        wordIds: z.array(z.number().int().positive()).min(1).max(20).optional(),
        theme: z.string().trim().max(50).optional(),
        level: z.string().trim().max(30).optional(),
      }),
    )
    .mutation(async ({ input }) => {
      const wordIds = input.wordIds ? [...new Set(input.wordIds)] : undefined;
      return generateEssay({
        count: input.count,
        wordIds,
        theme: input.theme,
        level: input.level,
      });
    }),

  /** Count a finished reading session: bump timesSeen + log the exposure. */
  markRead: publicQuery
    .input(z.object({ id: z.number() }))
    .mutation(async ({ input }) => {
      const db = getDb();
      const [row] = await db
        .select({ targetWords: essays.targetWords })
        .from(essays)
        .where(eq(essays.id, input.id));
      if (!row || row.targetWords.length === 0) return { touched: 0 };
      await db
        .update(words)
        .set({ timesSeen: sql`${words.timesSeen} + 1` })
        .where(inArray(words.word, row.targetWords));
      const wordRows = await db
        .select({ id: words.id })
        .from(words)
        .where(inArray(words.word, row.targetWords));
      if (wordRows.length > 0) {
        await db.insert(practiceLogs).values(
          wordRows.map((w) => ({ wordId: w.id, correct: 1, source: "reading" as const })),
        );
      }
      return { touched: row.targetWords.length };
    }),
});
