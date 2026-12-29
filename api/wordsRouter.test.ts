import { beforeEach, describe, expect, it, vi } from "vitest";

// ── In-memory stand-in for the drizzle db used by api/wordsRouter.ts ──
type Row = {
  id: number;
  word: string;
  pos: string;
  definition: string;
  exampleSentence: string | null;
  sourceUrl: string | null;
  status: "learning" | "mastered";
  timesSeen: number;
  timesCorrect: number;
  lastPracticedAt: Date | null;
  masteredAt: Date | null;
};

const store: { rows: Row[]; nextId: number } = { rows: [], nextId: 1 };

function resetStore() {
  store.rows = [];
  store.nextId = 1;
}

function seed(row: Partial<Row> & { word: string; definition: string }): Row {
  const full: Row = {
    id: store.nextId++,
    pos: "",
    exampleSentence: null,
    sourceUrl: null,
    status: "learning",
    timesSeen: 0,
    timesCorrect: 0,
    lastPracticedAt: null,
    masteredAt: null,
    ...row,
  };
  store.rows.push(full);
  return full;
}

/** Predicate objects produced by the mocked drizzle operators. */
type Pred =
  | { kind: "eq"; col: string; value: unknown }
  | { kind: "like"; col: string; pattern: string }
  | { kind: "and"; conds: Pred[] }
  | { kind: "or"; conds: Pred[] }
  | { kind: "raw" };

const colName = (col: unknown): string =>
  typeof col === "object" && col !== null && "name" in col
    ? String((col as { name: unknown }).name)
    : String(col);

const eq = (col: unknown, value: unknown): Pred => ({
  kind: "eq",
  col: colName(col),
  value,
});
const like = (col: unknown, pattern: string): Pred => ({
  kind: "like",
  col: colName(col),
  pattern,
});
const and = (...conds: Pred[]): Pred => ({ kind: "and", conds });
const or = (...conds: Pred[]): Pred => ({ kind: "or", conds });
const asc = (col: unknown) => ({ dir: "asc", col: colName(col) });
const desc = (col: unknown) => ({ dir: "desc", col: colName(col) });
const sql = () => ({ kind: "raw" }) as unknown as Pred;

function matches(row: Row, pred: Pred | undefined): boolean {
  if (!pred) return true;
  switch (pred.kind) {
    case "eq":
      return (row as unknown as Record<string, unknown>)[pred.col] === pred.value;
    case "like": {
      const value = String((row as unknown as Record<string, unknown>)[pred.col] ?? "");
      const needle = pred.pattern.replace(/%/g, "").toLowerCase();
      return value.toLowerCase().includes(needle);
    }
    case "and":
      return pred.conds.every((c) => matches(row, c));
    case "or":
      return pred.conds.some((c) => matches(row, c));
    default:
      return true;
  }
}

/** Minimal drizzle-ish query builder over the in-memory store. */
let failNextSelect: Error | null = null;

function fakeDb() {
  const select = () => ({
    from: () => {
      const run = (pred?: Pred, order?: { dir: string; col: string }[], limit?: number) => {
        if (failNextSelect) {
          const err = failNextSelect;
          failNextSelect = null;
          throw err;
        }
        let rows = store.rows.filter((r) => matches(r, pred));
        if (order && order.length > 0) {
          const { dir, col } = order[0];
          rows = [...rows].sort((a, b) => {
            const av = String((a as unknown as Record<string, unknown>)[col] ?? "");
            const bv = String((b as unknown as Record<string, unknown>)[col] ?? "");
            return dir === "desc" ? bv.localeCompare(av) : av.localeCompare(bv);
          });
        }
        return limit === undefined ? rows : rows.slice(0, limit);
      };
      return {
        where: (pred?: Pred) => ({
          orderBy: (...order: { dir: string; col: string }[]) => ({
            limit: async (n: number) => run(pred, order, n),
          }),
          limit: async (n: number) => run(pred, undefined, n),
        }),
        orderBy: (...order: { dir: string; col: string }[]) => ({
          limit: async (n: number) => run(undefined, order, n),
        }),
      };
    },
  });
  return { select };
}

vi.mock("./queries/connection", () => ({ getDb: () => fakeDb() }));
vi.mock("./quizRouter", () => ({ todayStartBeijing: () => new Date(0) }));
vi.mock("./word-parser", () => ({ parseWordsText: vi.fn() }));
vi.mock("./lookup", () => ({ explainSimply: vi.fn(), lookupWord: vi.fn() }));
vi.mock("drizzle-orm", () => ({ eq, like, and, or, asc, desc, sql }));

const { wordsRouter, buildSearchCondition, buildListOrder, LIST_MAX_ROWS } =
  await import("./wordsRouter");

const caller = wordsRouter.createCaller({} as never);

beforeEach(() => {
  resetStore();
  failNextSelect = null;
});

describe("words.list — 待学词库空搜索", () => {
  it("空搜索串返回全部待学单词（含音标字段、释义与网页原句）", async () => {
    seed({
      word: "resilient",
      pos: "adj.",
      definition: "能复原的；有弹性的",
      exampleSentence: "She is resilient under pressure.",
      sourceUrl: "https://example.com/article",
    });
    seed({ word: "apple", pos: "n.", definition: "苹果" });
    seed({ word: "banana", pos: "n.", definition: "香蕉" });
    seed({ word: "mastered-one", definition: "已掌握", status: "mastered" });

    const rows = await caller.list({ status: "learning", search: "", sort: "alpha" });

    expect(rows).toHaveLength(3);
    expect(rows.map((r) => r.word)).toEqual(["apple", "banana", "resilient"]);
    const resilient = rows.find((r) => r.word === "resilient")!;
    expect(resilient.definition).toBe("能复原的；有弹性的");
    expect(resilient.exampleSentence).toBe("She is resilient under pressure.");
    expect(resilient.sourceUrl).toBe("https://example.com/article");
    expect(resilient.pos).toBe("adj.");
  });

  it("省略 search 或只传空白串时同样返回全量待学列表", async () => {
    seed({ word: "apple", definition: "苹果" });
    seed({ word: "banana", definition: "香蕉" });

    const omitted = await caller.list({ status: "learning", sort: "alpha" });
    const blank = await caller.list({ status: "learning", search: "   ", sort: "alpha" });

    expect(omitted).toHaveLength(2);
    expect(blank).toHaveLength(2);
  });

  it("已掌握单词不会混入待学列表（状态隔离）", async () => {
    seed({ word: "apple", definition: "苹果" });
    seed({ word: "zebra", definition: "斑马", status: "mastered" });

    const learning = await caller.list({ status: "learning", search: "", sort: "alpha" });
    const mastered = await caller.list({ status: "mastered", search: "", sort: "alpha" });

    expect(learning.map((r) => r.word)).toEqual(["apple"]);
    expect(mastered.map((r) => r.word)).toEqual(["zebra"]);
  });
});

describe("words.list — 关键字过滤", () => {
  beforeEach(() => {
    seed({ word: "resilient", pos: "adj.", definition: "能复原的；有弹性的" });
    seed({ word: "apple", pos: "n.", definition: "苹果" });
    seed({ word: "zebra", pos: "n.", definition: "斑马", status: "mastered" });
  });

  it("按英文词形模糊匹配（忽略大小写）", async () => {
    const rows = await caller.list({ status: "learning", search: "RESIL", sort: "alpha" });
    expect(rows.map((r) => r.word)).toEqual(["resilient"]);
  });

  it("按中文释义模糊匹配", async () => {
    const rows = await caller.list({ status: "learning", search: "苹果", sort: "alpha" });
    expect(rows.map((r) => r.word)).toEqual(["apple"]);
  });

  it("关键字不会穿透到已掌握列表", async () => {
    const rows = await caller.list({ status: "learning", search: "斑马", sort: "alpha" });
    expect(rows).toHaveLength(0);
  });

  it("无命中时返回空数组而不是报错", async () => {
    const rows = await caller.list({ status: "learning", search: "zzzz", sort: "alpha" });
    expect(rows).toEqual([]);
  });
});

describe("words.list — 排序与上限", () => {
  it("按最近练习倒序排列", async () => {
    seed({ word: "apple", definition: "苹果", lastPracticedAt: new Date("2024-01-01") });
    seed({ word: "banana", definition: "香蕉", lastPracticedAt: new Date("2024-03-01") });

    const rows = await caller.list({ status: "learning", search: "", sort: "recent" });
    expect(rows.map((r) => r.word)).toEqual(["banana", "apple"]);
  });

  it("列表上限足够覆盖上千条待学单词", async () => {
    expect(LIST_MAX_ROWS).toBeGreaterThanOrEqual(1000);
  });
});

describe("words.list — 查询异常不静默退化", () => {
  it("底层查询报错时抛出带原因的错误，而不是返回空列表", async () => {
    seed({ word: "apple", definition: "苹果" });
    failNextSelect = new Error(
      "Unknown column 'exampleSentence' in 'field list'",
    );

    await expect(
      caller.list({ status: "learning", search: "", sort: "alpha" }),
    ).rejects.toThrow(/词库列表查询失败.*exampleSentence/);
  });

  it("异常恢复后列表仍能正常返回全部待学单词", async () => {
    seed({ word: "apple", definition: "苹果" });
    seed({ word: "banana", definition: "香蕉" });
    failNextSelect = new Error("boom");
    await expect(
      caller.list({ status: "learning", search: "", sort: "alpha" }),
    ).rejects.toThrow();

    const rows = await caller.list({ status: "learning", search: "", sort: "alpha" });
    expect(rows.map((r) => r.word)).toEqual(["apple", "banana"]);
  });
});

describe("buildSearchCondition / buildListOrder", () => {
  it("空串与纯空白不产生过滤条件", () => {
    expect(buildSearchCondition(undefined)).toBeUndefined();
    expect(buildSearchCondition("")).toBeUndefined();
    expect(buildSearchCondition("   ")).toBeUndefined();
  });

  it("非空关键字同时匹配词形与释义", () => {
    const cond = buildSearchCondition("  apple ") as unknown as Pred;
    expect(cond.kind).toBe("or");
    const cols = (cond as { conds: { col: string }[] }).conds.map((c) => c.col);
    expect(cols).toEqual(["word", "definition"]);
  });

  it("排序默认按字母序", () => {
    const order = buildListOrder("alpha") as unknown as { dir: string; col: string }[];
    expect(order[0]).toEqual({ dir: "asc", col: "word" });
  });
});
