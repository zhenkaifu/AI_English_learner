import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Word } from "@db/schema";

const chatJsonMock = vi.fn();
const hasAiConfigMock = vi.fn(() => true);

vi.mock("./ai", () => ({
  chatJson: (params: unknown) => chatJsonMock(params),
  hasAiConfig: () => hasAiConfigMock(),
}));

/** Rows returned by the fake `words` table, keyed by id. */
let wordRows: Word[] = [];
const insertedEssays: Record<string, unknown>[] = [];

vi.mock("./queries/connection", () => ({
  getDb: () => ({
    select: () => ({
      from: () => {
        const rowsFor = (cond: unknown) => {
          const ids = extractIds(cond);
          return ids ? wordRows.filter((w) => ids.includes(w.id)) : wordRows;
        };
        const builder = {
          where: (cond: unknown) =>
            Object.assign(Promise.resolve(rowsFor(cond)), {
              orderBy: () => ({ limit: () => Promise.resolve(rowsFor(cond)) }),
            }),
          orderBy: () => ({ limit: () => Promise.resolve(wordRows) }),
        };
        return builder;
      },
    }),
    insert: () => ({
      values: (v: Record<string, unknown>) => {
        insertedEssays.push(v);
        return Promise.resolve([{ insertId: 42 }]);
      },
    }),
  }),
}));

/** Pull the id list out of a drizzle `inArray` condition (or null if absent). */
function extractIds(cond: unknown): number[] | null {
  const chunks: unknown[] = [];
  const walk = (node: unknown) => {
    if (!node || typeof node !== "object") return;
    const n = node as Record<string, unknown>;
    if (Array.isArray(n.queryChunks)) {
      for (const c of n.queryChunks) walk(c);
      return;
    }
    if (Array.isArray(n.value)) {
      chunks.push(...(n.value as unknown[]));
      return;
    }
    if (typeof n.value === "number") chunks.push(n.value);
  };
  walk(cond);
  const ids = chunks.filter((c): c is number => typeof c === "number");
  return ids.length ? ids : null;
}

const {
  buildTargetWordsPrompt,
  findMissingTargetWords,
  generateEssay,
  loadWordsByIds,
  wordAppears,
} = await import("./essay-generator");

function makeWord(id: number, word: string, definition: string): Word {
  return {
    id,
    word,
    pos: "n.",
    definition,
    exampleSentence: null,
    sourceUrl: null,
    status: "learning",
    timesSeen: 0,
    timesCorrect: 0,
    dueAt: null,
    intervalDays: 0,
    ease: 250,
    lastPracticedAt: null,
    masteredAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

const apple = makeWord(1, "apple", "a round fruit");
const banana = makeWord(2, "banana", "a long yellow fruit");
const run = makeWord(3, "run", "to move fast on foot");

const LONG_STORY =
  "Yesterday I went to the market with my sister and we bought an apple and a banana. " +
  "The seller told us a funny story about a farmer who used to run across the whole valley every morning " +
  "before sunrise, and we laughed all the way home while eating our sweet fruit together.";

beforeEach(() => {
  chatJsonMock.mockReset();
  hasAiConfigMock.mockReturnValue(true);
  wordRows = [apple, banana, run];
  insertedEssays.length = 0;
});

describe("buildTargetWordsPrompt", () => {
  it("lists every target word with its definition", () => {
    const prompt = buildTargetWordsPrompt([apple, banana], "market", "B1");
    expect(prompt).toContain("- apple (n.): a round fruit");
    expect(prompt).toContain("- banana (n.): a long yellow fruit");
    expect(prompt).toContain('Theme of the story: "market"');
    expect(prompt).toContain("Target learner level: B1");
  });

  it("documents the exact JSON shape the parser expects", () => {
    const prompt = buildTargetWordsPrompt([apple]);
    expect(prompt).toContain('{"title":"...","content":"..."}');
  });
});

describe("findMissingTargetWords", () => {
  it("returns an empty list when every word is covered", () => {
    expect(findMissingTargetWords([apple, banana, run], LONG_STORY)).toEqual([]);
  });

  it("detects inflected forms as covered", () => {
    expect(wordAppears("run", "he was running home")).toBe(true);
    expect(wordAppears("apple", "two apples on the table")).toBe(true);
  });

  it("reports words that never appear", () => {
    expect(findMissingTargetWords([apple, banana, run], "I ate an apple.")).toEqual([
      "banana",
      "run",
    ]);
  });
});

describe("loadWordsByIds", () => {
  it("de-duplicates ids and preserves the requested order", async () => {
    const rows = await loadWordsByIds([3, 1, 3]);
    expect(rows.map((w) => w.word)).toEqual(["run", "apple"]);
  });

  it("throws a clear Chinese error for an empty id list", async () => {
    await expect(loadWordsByIds([])).rejects.toThrow(/未提供有效的单词 ID/);
  });

  it("throws a clear Chinese error when no id resolves to a word", async () => {
    await expect(loadWordsByIds([999, 1000])).rejects.toThrow(/无效/);
  });
});

describe("generateEssay with explicit wordIds", () => {
  it("builds the essay from exactly the requested words", async () => {
    chatJsonMock.mockResolvedValue({ title: "Market Day", content: LONG_STORY });

    const essay = await generateEssay({ wordIds: [2, 1] });

    expect(chatJsonMock).toHaveBeenCalledTimes(1);
    const prompt = (chatJsonMock.mock.calls[0][0] as { user: string }).user;
    expect(prompt).toContain("- apple");
    expect(prompt).toContain("- banana");
    expect(prompt).not.toContain("- run");

    expect(essay.id).toBe(42);
    expect(essay.source).toBe("ai");
    // target words keep the requested order (banana first)
    expect(essay.targetWords).toEqual(["banana", "apple"]);
    expect(essay.missingWords).toEqual([]);
    expect(essay.targetWordDetails).toEqual([
      { id: 2, word: "banana", pos: "n.", definition: "a long yellow fruit", phonetic: "" },
      { id: 1, word: "apple", pos: "n.", definition: "a round fruit", phonetic: "" },
    ]);
    expect(insertedEssays[0]).toMatchObject({
      title: "Market Day",
      targetWords: ["banana", "apple"],
      source: "ai",
    });
  });

  it("reports target words the AI story missed", async () => {
    chatJsonMock.mockResolvedValue({
      title: "Only Apples",
      content:
        "I walked to the old market early in the morning and bought a bright red apple from a smiling farmer, " +
        "then I carried it home in my bag and shared it with my little brother after dinner while we talked about school.",
    });

    const essay = await generateEssay({ wordIds: [1, 2] });
    expect(essay.targetWords).toEqual(["apple"]);
    expect(essay.missingWords).toEqual(["banana"]);
    expect(essay.targetWordDetails.map((d) => d.word)).toEqual(["apple", "banana"]);
  });

  it("rejects an empty wordIds list with a Chinese error", async () => {
    await expect(generateEssay({ wordIds: [] })).rejects.toThrow(
      /未提供有效的单词 ID/,
    );
  });

  it("rejects unknown word ids with a Chinese error", async () => {
    await expect(generateEssay({ wordIds: [777] })).rejects.toThrow(/无效/);
    expect(chatJsonMock).not.toHaveBeenCalled();
  });

  it("rejects with a clear Chinese error when the AI request throws", async () => {
    chatJsonMock.mockRejectedValue(new Error("AI request failed: 500 boom"));

    await expect(generateEssay({ wordIds: [1, 2] })).rejects.toThrow(
      /AI 生成短文失败，请稍后重试/,
    );
    expect(insertedEssays).toHaveLength(0);
  });

  it("rejects with a clear Chinese error when the AI response is unusable", async () => {
    chatJsonMock.mockResolvedValue({ title: "", content: "too short" });

    await expect(generateEssay({ wordIds: [1] })).rejects.toThrow(
      /AI 生成的短文为空或内容过短/,
    );
    expect(insertedEssays).toHaveLength(0);
  });

  it("rejects with a clear Chinese error when AI is not configured", async () => {
    hasAiConfigMock.mockReturnValue(false);

    await expect(generateEssay({ wordIds: [1, 2] })).rejects.toThrow(
      /AI 服务未配置/,
    );
    expect(chatJsonMock).not.toHaveBeenCalled();
    expect(insertedEssays).toHaveLength(0);
  });

  it("keeps the legacy count-based path when wordIds is omitted", async () => {
    chatJsonMock.mockResolvedValue({ title: "Market Day", content: LONG_STORY });
    const essay = await generateEssay({ count: 5 });
    expect(essay.targetWordDetails.length).toBeGreaterThan(0);
    expect(essay.source).toBe("ai");
  });

  it("still falls back to a template story on the legacy path when AI is off", async () => {
    hasAiConfigMock.mockReturnValue(false);
    const essay = await generateEssay({ count: 5 });
    expect(essay.source).toBe("fallback");
    expect(essay.content.length).toBeGreaterThan(0);
  });
});
