import { beforeEach, describe, expect, it, vi } from "vitest";
import { Hono } from "hono";

// ── In-memory stand-in for the drizzle db used by api/extRouter.ts ──
type Row = {
  id: number;
  word: string;
  pos: string;
  definition: string;
  exampleSentence: string | null;
  sourceUrl: string | null;
  status: "learning" | "mastered";
  masteredAt: Date | null;
};

const store: { rows: Row[]; nextId: number } = { rows: [], nextId: 1 };

function resetStore() {
  store.rows = [];
  store.nextId = 1;
}

function seed(row: Partial<Row> & { word: string; definition: string }) {
  const full: Row = {
    id: store.nextId++,
    pos: "",
    exampleSentence: null,
    sourceUrl: null,
    status: "learning",
    masteredAt: null,
    ...row,
  };
  store.rows.push(full);
  return full;
}

/** Minimal drizzle-ish query builder over the in-memory store. */
function fakeDb() {
  const select = () => ({
    from: () => ({
      where: (cond: { word?: string; id?: number }) => ({
        limit: async () =>
          store.rows.filter((r) =>
            cond.id !== undefined ? r.id === cond.id : r.word === cond.word,
          ),
      }),
    }),
  });
  // `eq(words.word, x)` / `eq(words.id, n)` → plain predicate object.
  const eq = (_col: unknown, value: unknown) =>
    typeof value === "number" ? { id: value } : { word: value };
  const insert = () => ({
    values: async (v: Partial<Row>) => {
      seed({
        word: v.word!,
        definition: v.definition!,
        pos: v.pos ?? "",
        exampleSentence: v.exampleSentence ?? null,
        sourceUrl: v.sourceUrl ?? null,
        status: v.status ?? "learning",
      });
    },
  });
  const update = () => ({
    set: (patch: Partial<Row>) => ({
      where: async (cond: { id?: number }) => {
        const row = store.rows.find((r) => r.id === cond.id);
        if (row) Object.assign(row, patch);
      },
    }),
  });
  return { select, insert, update, eq };
}

const lookupWordMock = vi.fn();

vi.mock("./queries/connection", () => ({ getDb: () => fakeDb() }));
vi.mock("./lookup", () => ({ lookupWord: (w: string) => lookupWordMock(w) }));
vi.mock("drizzle-orm", () => ({
  eq: (_col: unknown, value: unknown) =>
    typeof value === "number" ? { id: value } : { word: value },
}));

const { extRouter } = await import("./extRouter");

/** Mirror of the /api/ext/* CORS middleware mounted in api/boot.ts. */
function buildApp() {
  const app = new Hono();
  app.use("/api/ext/*", async (c, next) => {
    const cors = {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
      "Access-Control-Max-Age": "86400",
    };
    if (c.req.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: cors });
    }
    await next();
    for (const [k, v] of Object.entries(cors)) c.res.headers.set(k, v);
  });
  app.route("/api/ext", extRouter);
  return app;
}

const app = buildApp();

/** Loosely typed JSON body for assertions. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;
const json = async (res: Response): Promise<Json> => (await res.json()) as Json;

const post = (body: unknown) =>
  app.request("/api/ext/words", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

beforeEach(() => {
  resetStore();
  lookupWordMock.mockReset();
});

describe("CORS", () => {
  it("answers preflight for /api/ext/* with permissive headers", async () => {
    const res = await app.request("/api/ext/words", { method: "OPTIONS" });
    expect(res.status).toBe(204);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(res.headers.get("Access-Control-Allow-Methods")).toContain("POST");
    expect(res.headers.get("Access-Control-Allow-Methods")).toContain("GET");
  });

  it("adds CORS headers to normal responses", async () => {
    const res = await app.request("/api/ext/health");
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("*");
  });
});

describe("GET /api/ext/health", () => {
  it("reports service identity and a timestamp", async () => {
    const res = await app.request("/api/ext/health");
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.ok).toBe(true);
    expect(body.service).toBe("wordquest");
    expect(typeof body.timestamp).toBe("string");
    expect(Number.isNaN(Date.parse(body.timestamp))).toBe(false);
  });
});

describe("GET /api/ext/lookup", () => {
  it("returns meanings plus library state for a known word", async () => {
    const row = seed({
      word: "resilient",
      definition: "able to recover quickly",
      exampleSentence: "She is resilient.",
      status: "mastered",
    });
    lookupWordMock.mockResolvedValue({
      word: "resilient",
      phonetic: "/rɪˈzɪliənt/",
      meanings: [{ pos: "adj.", definition: "able to recover quickly" }],
      source: "dict",
    });

    const res = await app.request("/api/ext/lookup?word=Resilient");
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(lookupWordMock).toHaveBeenCalledWith("resilient");
    expect(body.meanings).toHaveLength(1);
    expect(body.inLibrary).toBe(true);
    expect(body.status).toBe("mastered");
    expect(body.wordId).toBe(row.id);
    expect(body.exampleSentence).toBe("She is resilient.");
  });

  it("reports a word that is not in the library yet", async () => {
    lookupWordMock.mockResolvedValue({
      word: "serendipity",
      phonetic: "",
      meanings: [{ pos: "n.", definition: "a happy accident" }],
      source: "ai",
    });
    const res = await app.request("/api/ext/lookup?word=serendipity");
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.inLibrary).toBe(false);
    expect(body.status).toBeNull();
    expect(body.wordId).toBeNull();
    expect(body.exampleSentence).toBeNull();
  });

  it("returns 404 with a Chinese message when the word is unknown", async () => {
    lookupWordMock.mockResolvedValue(null);
    const res = await app.request("/api/ext/lookup?word=zzzzqqq");
    expect(res.status).toBe(404);
    const body = await json(res);
    expect(body.ok).toBe(false);
    expect(body.message).toContain("未找到");
  });

  it("rejects a missing or invalid word with 400 and a Chinese message", async () => {
    const missing = await app.request("/api/ext/lookup");
    expect(missing.status).toBe(400);
    expect((await json(missing)).message).toMatch(/word/);

    const invalid = await app.request("/api/ext/lookup?word=123");
    expect(invalid.status).toBe(400);
    expect((await json(invalid)).message).toContain("英文");
    expect(lookupWordMock).not.toHaveBeenCalled();
  });
});

describe("POST /api/ext/words", () => {
  it("creates a new learning word with sentence and source url", async () => {
    const res = await post({
      word: "Ubiquitous",
      pos: "adj.",
      definition: "present everywhere",
      exampleSentence: "Phones are ubiquitous.",
      sourceUrl: "https://example.com/article",
    });
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.action).toBe("created");
    expect(body.word.word).toBe("ubiquitous");
    expect(body.word.status).toBe("learning");
    expect(body.word.exampleSentence).toBe("Phones are ubiquitous.");
    expect(body.word.sourceUrl).toBe("https://example.com/article");
    expect(store.rows).toHaveLength(1);
  });

  it("reports 'exists' when nothing needs changing", async () => {
    seed({
      word: "ubiquitous",
      definition: "present everywhere",
      exampleSentence: "Phones are ubiquitous.",
    });
    const res = await post({
      word: "ubiquitous",
      definition: "present everywhere",
      exampleSentence: "Another sentence.",
    });
    expect(res.status).toBe(200);
    expect((await json(res)).action).toBe("exists");
    expect(store.rows[0].exampleSentence).toBe("Phones are ubiquitous.");
  });

  it("fills in a missing example sentence on an existing word", async () => {
    const row = seed({ word: "ubiquitous", definition: "present everywhere" });
    const res = await post({
      word: "ubiquitous",
      definition: "present everywhere",
      exampleSentence: "Phones are ubiquitous.",
      sourceUrl: "https://example.com/a",
    });
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.action).toBe("updated");
    expect(body.word.exampleSentence).toBe("Phones are ubiquitous.");
    expect(body.word.sourceUrl).toBe("https://example.com/a");
    expect(row.id).toBe(body.word.id);
  });

  it("restores a mastered word back to learning when asked", async () => {
    seed({
      word: "ubiquitous",
      definition: "present everywhere",
      status: "mastered",
      masteredAt: new Date(),
    });
    const res = await post({
      word: "ubiquitous",
      definition: "present everywhere",
      restoreToLearning: true,
    });
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.action).toBe("restored");
    expect(body.word.status).toBe("learning");
    expect(body.word.masteredAt).toBeNull();
  });

  it("does not restore a mastered word unless restoreToLearning is set", async () => {
    seed({ word: "ubiquitous", definition: "present everywhere", status: "mastered" });
    const res = await post({ word: "ubiquitous", definition: "present everywhere" });
    expect((await json(res)).action).toBe("exists");
    expect(store.rows[0].status).toBe("mastered");
  });

  it("rejects invalid payloads with 400 and a Chinese message", async () => {
    const noDefinition = await post({ word: "apple" });
    expect(noDefinition.status).toBe(400);
    expect((await json(noDefinition)).message).toContain("definition");

    const badWord = await post({ word: "苹果", definition: "a fruit" });
    expect(badWord.status).toBe(400);
    expect((await json(badWord)).message).toContain("英文");

    const longUrl = await post({
      word: "apple",
      definition: "a fruit",
      sourceUrl: `https://example.com/${"a".repeat(600)}`,
    });
    expect(longUrl.status).toBe(400);
    expect((await json(longUrl)).message).toContain("sourceUrl");

    const badJson = await post("{not json");
    expect(badJson.status).toBe(400);
    expect((await json(badJson)).message).toContain("JSON");

    expect(store.rows).toHaveLength(0);
  });
});
