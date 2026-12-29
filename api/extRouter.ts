import { Hono } from "hono";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { words } from "@db/schema";
import { getDb } from "./queries/connection";
import { lookupWord } from "./lookup";

/** English headword or short phrase (same rule as api/lookup.ts). */
const WORD_RE = /^[A-Za-z](?:[A-Za-z'’\- ]*[A-Za-z])?$/;

const lookupQuery = z.object({
  word: z
    .string({ error: "缺少 word 参数" })
    .trim()
    .min(1, "word 参数不能为空")
    .max(45, "word 参数过长（最多 45 个字符）")
    .regex(WORD_RE, "word 参数必须是英文单词或短语"),
});

const addWordInput = z.object({
  word: z
    .string({ error: "缺少 word 参数" })
    .trim()
    .min(1, "word 参数不能为空")
    .max(128, "word 参数过长（最多 128 个字符）")
    .regex(WORD_RE, "word 参数必须是英文单词或短语"),
  pos: z.string().trim().max(64, "pos 参数过长（最多 64 个字符）").optional(),
  definition: z
    .string({ error: "缺少 definition 参数" })
    .trim()
    .min(1, "definition 参数不能为空")
    .max(2000, "definition 参数过长（最多 2000 个字符）"),
  exampleSentence: z
    .string()
    .trim()
    .max(2000, "exampleSentence 参数过长（最多 2000 个字符）")
    .optional(),
  sourceUrl: z
    .string()
    .trim()
    .max(512, "sourceUrl 参数过长（最多 512 个字符）")
    .optional(),
  restoreToLearning: z.boolean().optional(),
});

/** First zod issue → a short Chinese message. */
function firstIssueMessage(error: z.ZodError): string {
  const issue = error.issues[0];
  if (!issue) return "参数校验失败";
  return issue.message || "参数校验失败";
}

function badRequest(c: { json: (body: unknown, status: 400) => Response }, message: string) {
  return c.json({ ok: false, error: "bad_request", message }, 400);
}

export const extRouter = new Hono();

extRouter.get("/health", (c) =>
  c.json({ ok: true, service: "wordquest", timestamp: new Date().toISOString() }),
);

extRouter.get("/lookup", async (c) => {
  const parsed = lookupQuery.safeParse({ word: c.req.query("word") });
  if (!parsed.success) return badRequest(c, firstIssueMessage(parsed.error));

  const word = parsed.data.word.toLowerCase();
  const result = await lookupWord(word);
  if (!result) {
    return c.json(
      { ok: false, error: "not_found", message: `未找到单词「${word}」的释义` },
      404,
    );
  }

  const db = getDb();
  const [existing] = await db
    .select({
      id: words.id,
      status: words.status,
      exampleSentence: words.exampleSentence,
    })
    .from(words)
    .where(eq(words.word, word))
    .limit(1);

  return c.json({
    ok: true,
    ...result,
    inLibrary: Boolean(existing),
    status: existing?.status ?? null,
    wordId: existing?.id ?? null,
    exampleSentence: existing?.exampleSentence ?? null,
  });
});

extRouter.post("/words", async (c) => {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    return badRequest(c, "请求体必须是合法的 JSON");
  }

  const parsed = addWordInput.safeParse(raw);
  if (!parsed.success) return badRequest(c, firstIssueMessage(parsed.error));

  const input = parsed.data;
  const word = input.word.toLowerCase();
  const exampleSentence = input.exampleSentence?.trim() || null;
  const sourceUrl = input.sourceUrl?.trim() || null;

  const db = getDb();
  const [existing] = await db
    .select()
    .from(words)
    .where(eq(words.word, word))
    .limit(1);

  if (!existing) {
    await db.insert(words).values({
      word,
      pos: input.pos ?? "",
      definition: input.definition,
      exampleSentence,
      sourceUrl,
      status: "learning",
    });
    const [created] = await db
      .select()
      .from(words)
      .where(eq(words.word, word))
      .limit(1);
    return c.json({ ok: true, action: "created" as const, word: created ?? null });
  }

  const patch: Partial<typeof words.$inferInsert> = {};
  // Fill in a missing original sentence / source link without clobbering data.
  if (exampleSentence && !existing.exampleSentence) patch.exampleSentence = exampleSentence;
  if (sourceUrl && !existing.sourceUrl) patch.sourceUrl = sourceUrl;

  const shouldRestore = Boolean(input.restoreToLearning) && existing.status === "mastered";
  if (shouldRestore) {
    patch.status = "learning";
    patch.masteredAt = null;
  }

  if (Object.keys(patch).length === 0) {
    return c.json({ ok: true, action: "exists" as const, word: existing });
  }

  await db.update(words).set(patch).where(eq(words.id, existing.id));
  const [updated] = await db
    .select()
    .from(words)
    .where(eq(words.id, existing.id))
    .limit(1);

  return c.json({
    ok: true,
    action: shouldRestore ? ("restored" as const) : ("updated" as const),
    word: updated ?? null,
  });
});

export default extRouter;
