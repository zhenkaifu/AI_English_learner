import { z } from "zod";
import { createRouter, publicQuery } from "./middleware";
import { getDb } from "./queries/connection";
import { practiceLogs, questions, words } from "@db/schema";
import { and, asc, desc, eq, gte, inArray, isNull, like, lte, or, sql } from "drizzle-orm";
import { todayStartBeijing } from "./quizRouter";
import { parseWordsText } from "./word-parser";
import { explainSimply, lookupWord } from "./lookup";

const wordInput = z.object({
  word: z.string().trim().min(1).max(128),
  pos: z.string().trim().max(64).default(""),
  definition: z.string().trim().min(1).max(2000),
});

/** YYYY-MM-DD in Beijing time for grouping practice logs by day. */
const BJ_DAY = sql<string>`DATE_FORMAT(CONVERT_TZ(${"createdAt"}, '+00:00', '+08:00'), '%Y-%m-%d')`;

/** 词库列表单页上限：待学词库可能上千条，分页由前端按页切片。 */
export const LIST_MAX_ROWS = 5000;

/**
 * 关键字条件：英文词形或中文释义任一命中即可。
 * 空串 / 纯空白视为「无关键字」，返回 undefined 表示不加过滤（返回全量）。
 */
export function buildSearchCondition(raw: string | undefined | null) {
  const keyword = (raw ?? "").trim();
  if (!keyword) return undefined;
  const pattern = `%${keyword}%`;
  return or(like(words.word, pattern), like(words.definition, pattern));
}

/** 列表排序：字母序 / 掌握度升序 / 最近练习倒序。 */
export function buildListOrder(sort: "alpha" | "mastery" | "recent") {
  if (sort === "mastery") {
    return [
      asc(sql`${words.timesCorrect} / (${words.timesSeen} + 1)`),
      asc(words.word),
    ];
  }
  if (sort === "recent") {
    return [desc(words.lastPracticedAt), asc(words.word)];
  }
  return [asc(words.word)];
}

export const wordsRouter = createRouter({
  stats: publicQuery.query(async () => {
    const db = getDb();
    const rows = await db
      .select({
        status: words.status,
        n: sql<number>`count(*)`.mapWith(Number),
      })
      .from(words)
      .groupBy(words.status);
    const total = rows.reduce((s, r) => s + r.n, 0);
    const mastered = rows.find((r) => r.status === "mastered")?.n ?? 0;

    const todayStart = todayStartBeijing();
    const [masteredToday] = await db
      .select({ n: sql<number>`count(*)`.mapWith(Number) })
      .from(words)
      .where(
        and(eq(words.status, "mastered"), gte(words.masteredAt, todayStart)),
      );
    const [practicedToday] = await db
      .select({ n: sql<number>`count(distinct wordId)`.mapWith(Number) })
      .from(practiceLogs)
      .where(gte(practiceLogs.createdAt, todayStart));
    const [dueNowRow] = await db
      .select({ n: sql<number>`count(*)`.mapWith(Number) })
      .from(words)
      .where(
        and(
          eq(words.status, "learning"),
          or(isNull(words.dueAt), lte(words.dueAt, new Date())),
        ),
      );
    const [mistakesRow] = await db
      .select({ n: sql<number>`count(*)`.mapWith(Number) })
      .from(words)
      .where(
        and(
          eq(words.status, "learning"),
          sql`${words.timesSeen} > ${words.timesCorrect}`,
        ),
      );
    const [cached] = await db
      .select({ n: sql<number>`count(*)`.mapWith(Number) })
      .from(questions);

    const learning = total - mastered;

    return {
      total,
      mastered,
      learning,
      masteredToday: masteredToday?.n ?? 0,
      practicedToday: practicedToday?.n ?? 0,
      dueNow: dueNowRow?.n ?? 0,
      mistakeWords: mistakesRow?.n ?? 0,
      cachedQuestions: cached?.n ?? 0,
    };
  }),

  /**
   * Daily practice activity for the heatmap + current streak (Beijing days).
   * Returns the last `days` days, oldest first.
   */
  activity: publicQuery
    .input(z.object({ days: z.number().int().min(7).max(370).default(120) }))
    .query(async ({ input }) => {
      const db = getDb();
      const since = new Date(
        todayStartBeijing().getTime() - (input.days - 1) * 24 * 3600_000,
      );
      const rows = await db
        .select({
          day: BJ_DAY.mapWith(String),
          n: sql<number>`count(*)`.mapWith(Number),
          wrong: sql<number>`sum(1 - correct)`.mapWith(Number),
        })
        .from(practiceLogs)
        .where(gte(practiceLogs.createdAt, since))
        .groupBy(BJ_DAY);

      const byDay = new Map(rows.map((r) => [r.day, r]));
      const days: { day: string; count: number; wrong: number }[] = [];
      for (let i = input.days - 1; i >= 0; i--) {
        const d = new Date(todayStartBeijing().getTime() - i * 24 * 3600_000);
        const bj = new Date(d.getTime() + 8 * 3600_000);
        const key = bj.toISOString().slice(0, 10);
        const row = byDay.get(key);
        days.push({ day: key, count: row?.n ?? 0, wrong: row?.wrong ?? 0 });
      }
      // streak: consecutive active days ending today; today may still be empty
      let streak = 0;
      for (let i = days.length - 1; i >= 0; i--) {
        if (days[i].count > 0) streak++;
        else if (i === days.length - 1) continue; // today not yet practised
        else break;
      }
      return { days, streak };
    }),

  /**
   * 词库列表（待学 / 已掌握）。
   * - 空搜索串（含纯空白）返回该状态下的全量单词，不做任何关键字过滤；
   * - 非空关键字按英文词形或中文释义模糊匹配；
   * - 完整透传 exampleSentence / sourceUrl，供列表展示网页原句与来源。
   */
  list: publicQuery
    .input(
      z.object({
        status: z.enum(["learning", "mastered"]),
        search: z.string().max(100).optional(),
        sort: z.enum(["alpha", "mastery", "recent"]).default("alpha"),
      }),
    )
    .query(async ({ input }) => {
      const db = getDb();
      const conds = [eq(words.status, input.status)];
      const searchCond = buildSearchCondition(input.search);
      if (searchCond) conds.push(searchCond);
      try {
        return await db
          .select()
          .from(words)
          .where(and(...conds))
          .orderBy(...buildListOrder(input.sort))
          .limit(LIST_MAX_ROWS);
      } catch (err) {
        // 绝不静默退化为空列表：把真实原因抛给前端，避免「有词却显示 0」
        const detail = err instanceof Error ? err.message : String(err);
        throw new Error(`词库列表查询失败：${detail}`);
      }
    }),

  /**
   * Look up any English word in an online dictionary (AI fallback).
   * Also reports whether the word is already in the library.
   */
  lookup: publicQuery
    .input(z.object({ word: z.string().trim().min(1).max(45) }))
    .query(async ({ input }) => {
      const result = await lookupWord(input.word);
      if (!result) return { found: false as const };
      const db = getDb();
      const [existing] = await db
        .select({ id: words.id, status: words.status })
        .from(words)
        .where(eq(words.word, result.word));
      return {
        found: true as const,
        ...result,
        existing: existing ?? null,
      };
    }),

  /** On-demand plain-English explanation of a word's most common meaning. */
  aiExplain: publicQuery
    .input(z.object({ word: z.string().trim().min(1).max(45) }))
    .mutation(async ({ input }) => {
      const explanation = await explainSimply(input.word);
      if (!explanation) throw new Error("AI 暂时不可用，请稍后再试");
      return { explanation };
    }),

  bulkAdd: publicQuery
    .input(z.object({ words: z.array(wordInput).min(1).max(2000) }))
    .mutation(async ({ input }) => {
      const db = getDb();
      // de-dupe within the payload (case-insensitive, keep first occurrence)
      const seen = new Set<string>();
      const fresh = input.words.filter((w) => {
        const k = w.word.toLowerCase();
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      });

      const existing = await db
        .select({ word: words.word })
        .from(words);
      const existingSet = new Set(existing.map((e) => e.word.toLowerCase()));

      const toInsert = fresh.filter((w) => !existingSet.has(w.word.toLowerCase()));
      const skipped = input.words.length - toInsert.length;

      const CHUNK = 50;
      for (let i = 0; i < toInsert.length; i += CHUNK) {
        await db.insert(words).values(toInsert.slice(i, i + CHUNK));
      }
      return { added: toInsert.length, skipped };
    }),

  /**
   * Parse free-form pasted text (one word per line, any format) into
   * structured vocabulary entries with AI. Preview before bulkAdd.
   */
  aiParse: publicQuery
    .input(z.object({ text: z.string().trim().min(1).max(20000) }))
    .mutation(async ({ input }) => parseWordsText(input.text)),

  /** Edit a word's spelling / POS / definition. Clears cached questions. */
  update: publicQuery
    .input(z.object({ id: z.number(), ...wordInput.shape }))
    .mutation(async ({ input }) => {
      const db = getDb();
      await db
        .update(words)
        .set({
          word: input.word,
          pos: input.pos,
          definition: input.definition,
        })
        .where(eq(words.id, input.id));
      // definition/spelling changed → old cached questions are stale
      await db.delete(questions).where(eq(questions.wordId, input.id));
      return { ok: true };
    }),

  setStatus: publicQuery
    .input(z.object({ id: z.number(), status: z.enum(["learning", "mastered"]) }))
    .mutation(async ({ input }) => {
      const db = getDb();
      await db
        .update(words)
        .set({
          status: input.status,
          masteredAt: input.status === "mastered" ? new Date() : null,
        })
        .where(eq(words.id, input.id));
      return { ok: true };
    }),

  bulkSetStatus: publicQuery
    .input(
      z.object({
        ids: z.array(z.number().int()).min(1).max(500),
        status: z.enum(["learning", "mastered"]),
      }),
    )
    .mutation(async ({ input }) => {
      const db = getDb();
      await db
        .update(words)
        .set({
          status: input.status,
          masteredAt: input.status === "mastered" ? new Date() : null,
        })
        .where(inArray(words.id, input.ids));
      return { ok: true, count: input.ids.length };
    }),

  remove: publicQuery
    .input(z.object({ id: z.number() }))
    .mutation(async ({ input }) => {
      const db = getDb();
      await db.delete(questions).where(eq(questions.wordId, input.id));
      await db.delete(words).where(eq(words.id, input.id));
      return { ok: true };
    }),

  bulkRemove: publicQuery
    .input(z.object({ ids: z.array(z.number().int()).min(1).max(500) }))
    .mutation(async ({ input }) => {
      const db = getDb();
      await db.delete(questions).where(inArray(questions.wordId, input.ids));
      await db.delete(words).where(inArray(words.id, input.ids));
      return { ok: true, count: input.ids.length };
    }),
});
