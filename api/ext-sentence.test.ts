import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

type Extractor = {
  MAX_SELECTION_LENGTH: number;
  MAX_SENTENCE_LENGTH: number;
  isValidEnglishSelection: (text: unknown) => boolean;
  isEditableTarget: (target: unknown) => boolean;
  extractContextSentence: (
    paragraphText: string,
    selection: string,
    options?: { maxLength?: number },
  ) => string;
  collapseWhitespace: (text: unknown) => string;
  splitSentences: (text: string) => { start: number; end: number }[];
};

const root = path.resolve(import.meta.dirname, "..");

/** 以源码方式加载 content script 纯逻辑模块（零构建依赖，直接 eval 到 globalThis）。 */
function loadExtractor(): Extractor {
  const source = readFileSync(path.join(root, "extension/sentence-extractor.js"), "utf8");
  // eslint-disable-next-line @typescript-eslint/no-implied-eval
  new Function(source)();
  const extractor = (globalThis as { WordQuestExtractor?: Extractor }).WordQuestExtractor;
  if (!extractor) throw new Error("extension/sentence-extractor.js 未挂载 globalThis.WordQuestExtractor");
  return extractor;
}

const extractor = loadExtractor();

describe("isValidEnglishSelection —— 划词过滤", () => {
  it("接受英文单词与短语", () => {
    expect(extractor.isValidEnglishSelection("apple")).toBe(true);
    expect(extractor.isValidEnglishSelection("  take off  ")).toBe(true);
    expect(extractor.isValidEnglishSelection("well-known")).toBe(true);
    expect(extractor.isValidEnglishSelection("don't")).toBe(true);
    expect(extractor.isValidEnglishSelection("New York City")).toBe(true);
  });

  it("过滤空白与空值", () => {
    expect(extractor.isValidEnglishSelection("")).toBe(false);
    expect(extractor.isValidEnglishSelection("   ")).toBe(false);
    expect(extractor.isValidEnglishSelection("\n\t")).toBe(false);
    expect(extractor.isValidEnglishSelection(null)).toBe(false);
    expect(extractor.isValidEnglishSelection(undefined)).toBe(false);
  });

  it("过滤非英文选区（中文 / 数字 / 符号）", () => {
    expect(extractor.isValidEnglishSelection("苹果")).toBe(false);
    expect(extractor.isValidEnglishSelection("apple 苹果")).toBe(false);
    expect(extractor.isValidEnglishSelection("2024")).toBe(false);
    expect(extractor.isValidEnglishSelection("hello!")).toBe(false);
    expect(extractor.isValidEnglishSelection("a1")).toBe(false);
    expect(extractor.isValidEnglishSelection("-apple")).toBe(false);
  });

  it("过滤超长选区", () => {
    const long = "word ".repeat(20).trim();
    expect(long.length).toBeGreaterThan(extractor.MAX_SELECTION_LENGTH);
    expect(extractor.isValidEnglishSelection(long)).toBe(false);
    expect(extractor.isValidEnglishSelection("a".repeat(extractor.MAX_SELECTION_LENGTH))).toBe(true);
  });
});

describe("isEditableTarget —— 跳过输入框", () => {
  it("识别 input / textarea / select", () => {
    expect(extractor.isEditableTarget({ tagName: "INPUT" })).toBe(true);
    expect(extractor.isEditableTarget({ tagName: "input" })).toBe(true);
    expect(extractor.isEditableTarget({ tagName: "TEXTAREA" })).toBe(true);
    expect(extractor.isEditableTarget({ tagName: "SELECT" })).toBe(true);
  });

  it("识别 contentEditable 元素", () => {
    expect(extractor.isEditableTarget({ tagName: "DIV", isContentEditable: true })).toBe(true);
    expect(
      extractor.isEditableTarget({
        tagName: "DIV",
        getAttribute: (name: string) => (name === "contenteditable" ? "true" : null),
      }),
    ).toBe(true);
  });

  it("普通正文元素与空值不算可编辑", () => {
    expect(extractor.isEditableTarget({ tagName: "P" })).toBe(false);
    expect(extractor.isEditableTarget({ tagName: "DIV", isContentEditable: false })).toBe(false);
    expect(extractor.isEditableTarget(null)).toBe(false);
    expect(extractor.isEditableTarget(undefined)).toBe(false);
  });
});

describe("extractContextSentence —— 网页原句截取", () => {
  it("截取包含选中词的完整自然句", () => {
    const paragraph =
      "Reading widely helps you think. The quick brown fox jumps over the lazy dog. It was fun.";
    expect(extractor.extractContextSentence(paragraph, "lazy dog")).toBe(
      "The quick brown fox jumps over the lazy dog.",
    );
  });

  it("大小写不敏感匹配选中词", () => {
    const paragraph = "First sentence here. Second Sentence has Apple inside. Third one.";
    expect(extractor.extractContextSentence(paragraph, "apple")).toBe(
      "Second Sentence has Apple inside.",
    );
  });

  it("清理多余空白与换行", () => {
    const paragraph = "  Hello   there,\n\tthe   world  is  big.  Another one. ";
    expect(extractor.extractContextSentence(paragraph, "world")).toBe(
      "Hello there, the world is big.",
    );
  });

  it("不在缩写点号处错误断句", () => {
    const paragraph = "Dr. Smith went home. He was tired.";
    expect(extractor.extractContextSentence(paragraph, "Smith")).toBe("Dr. Smith went home.");
  });

  it("支持中文句界标点", () => {
    const paragraph = "第一句。The selected word sits here。最后一句。";
    expect(extractor.extractContextSentence(paragraph, "selected word")).toBe(
      "The selected word sits here。",
    );
  });

  it("找不到选中词时退化为首句", () => {
    const paragraph = "First sentence is here. Second sentence is there.";
    expect(extractor.extractContextSentence(paragraph, "missing")).toBe(
      "First sentence is here.",
    );
  });

  it("空段落返回空串", () => {
    expect(extractor.extractContextSentence("   ", "apple")).toBe("");
    expect(extractor.extractContextSentence("", "apple")).toBe("");
  });

  it("超长句子按词边界截断并加省略号", () => {
    const paragraph = `${"alpha beta gamma delta ".repeat(20)}target word at the end.`;
    const result = extractor.extractContextSentence(paragraph, "target word");
    expect(result.length).toBeLessThanOrEqual(extractor.MAX_SENTENCE_LENGTH + 1);
    expect(result.endsWith("…")).toBe(true);
    expect(result).not.toMatch(/\s…$/);
  });

  it("支持自定义 maxLength 截断", () => {
    const paragraph = "The quick brown fox jumps over the lazy dog.";
    const result = extractor.extractContextSentence(paragraph, "fox", { maxLength: 20 });
    expect(result.length).toBeLessThanOrEqual(21);
    expect(result.endsWith("…")).toBe(true);
  });
});

describe("extension/manifest.json —— MV3 清单完整性", () => {
  const manifest = JSON.parse(
    readFileSync(path.join(root, "extension/manifest.json"), "utf8"),
  ) as {
    manifest_version: number;
    name: string;
    version: string;
    permissions: string[];
    host_permissions: string[];
    background: { service_worker: string };
    action: { default_popup: string };
    content_scripts: { matches: string[]; js: string[] }[];
  };

  it("声明 manifest_version 3 与基础元信息", () => {
    expect(manifest.manifest_version).toBe(3);
    expect(typeof manifest.name).toBe("string");
    expect(manifest.name.length).toBeGreaterThan(0);
    expect(manifest.version).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it("声明 activeTab 与 storage 权限", () => {
    expect(manifest.permissions).toContain("activeTab");
    expect(manifest.permissions).toContain("storage");
  });

  it("声明 http/https host_permissions", () => {
    expect(manifest.host_permissions).toContain("http://*/*");
    expect(manifest.host_permissions).toContain("https://*/*");
  });

  it("service_worker 指向 background.js", () => {
    expect(manifest.background.service_worker).toBe("background.js");
  });

  it("action.default_popup 指向 popup.html", () => {
    expect(manifest.action.default_popup).toBe("popup.html");
  });

  it("content_scripts 顺序加载 sentence-extractor.js 与 content.js", () => {
    expect(manifest.content_scripts.length).toBeGreaterThan(0);
    const js = manifest.content_scripts[0].js;
    expect(js).toEqual(["sentence-extractor.js", "content.js"]);
    expect(manifest.content_scripts[0].matches).toContain("http://*/*");
    expect(manifest.content_scripts[0].matches).toContain("https://*/*");
  });
});

type BackgroundModule = {
  DEFAULT_API_BASE_URL: string;
  ERROR_MESSAGES: Record<string, string>;
  handleMessage: (message: unknown) => Promise<{
    ok: boolean;
    error?: string;
    status?: number;
    message?: string;
  }>;
};

/** 以 CommonJS 方式加载后台脚本（Node 侧无 chrome.* 时自动跳过监听注册）。 */
function loadBackground(): BackgroundModule {
  const source = readFileSync(path.join(root, "extension/background.js"), "utf8");
  const mod: { exports: BackgroundModule } = { exports: {} as BackgroundModule };
  // eslint-disable-next-line @typescript-eslint/no-implied-eval
  new Function("module", "exports", source)(mod, mod.exports);
  return mod.exports;
}

describe("extension/background.js —— requestJson 中文错误分类", () => {
  const background = loadBackground();
  const originalFetch = globalThis.fetch;
  const originalChrome = (globalThis as { chrome?: unknown }).chrome;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    (globalThis as { chrome?: unknown }).chrome = originalChrome;
  });

  /** 模拟 chrome.storage.sync，使后台脚本指向指定的后端地址。 */
  function mockChromeStorage(apiBaseUrl: string): void {
    (globalThis as { chrome?: unknown }).chrome = {
      storage: {
        sync: {
          get: (defaults: Record<string, unknown>, cb: (items: unknown) => void) => {
            cb({ ...defaults, apiBaseUrl });
          },
        },
      },
    };
  }

  it("本地服务未启动（连接被拒）命中 offline 分类", async () => {
    globalThis.fetch = (() => {
      const error = new Error("Failed to fetch") as Error & { cause?: { code?: string } };
      error.cause = { code: "ECONNREFUSED" };
      return Promise.reject(error);
    }) as typeof fetch;

    const result = await background.handleMessage({ type: "EXT_HEALTH" });
    expect(result.ok).toBe(false);
    expect(result.error).toBe("offline");
    expect(result.message).toContain(background.ERROR_MESSAGES.offline);
  });

  it("非本地地址的网络失败仍归类为 network", async () => {
    mockChromeStorage("https://api.wordquest.example.com");
    globalThis.fetch = (() =>
      Promise.reject(new Error("Failed to fetch"))) as unknown as typeof fetch;

    const result = await background.handleMessage({
      type: "EXT_LOOKUP",
      word: "apple",
    });
    expect(result.ok).toBe(false);
    expect(result.error).toBe("network");
    expect(result.message).toContain(background.ERROR_MESSAGES.network);
  });

  it("后端返回非 JSON 的 502 时给出中文提示并保留 status", async () => {
    globalThis.fetch = (() =>
      Promise.resolve({
        ok: false,
        status: 502,
        json: () => Promise.reject(new Error("Unexpected token < in JSON")),
      })) as unknown as typeof fetch;

    const result = await background.handleMessage({ type: "EXT_HEALTH" });
    expect(result.ok).toBe(false);
    expect(result.error).toBe("http");
    expect(result.status).toBe(502);
    expect(result.message).toContain(background.ERROR_MESSAGES.http);
    expect(result.message).toContain("502");
  });

  it("后端返回 400 且无 message 时使用 bad_request 中文提示", async () => {
    globalThis.fetch = (() =>
      Promise.resolve({
        ok: false,
        status: 400,
        json: () => Promise.resolve({}),
      })) as unknown as typeof fetch;

    const result = await background.handleMessage({
      type: "EXT_ADD_WORD",
      payload: { word: "apple", definition: "苹果" },
    });
    expect(result.ok).toBe(false);
    expect(result.error).toBe("bad_request");
    expect(result.status).toBe(400);
    expect(result.message).toContain(background.ERROR_MESSAGES.bad_request);
    expect(result.message).toContain("400");
  });
});
