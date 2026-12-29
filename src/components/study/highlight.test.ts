import { describe, expect, it } from "vitest";
import {
  collectHitWords,
  lookupWordDetail,
  matchTargetWord,
  splitParagraphs,
  tokenizeEssayWithHighlights,
  type HighlightToken,
} from "./highlight";

/** 把 token 列表压成便于断言的 [text, word|null] 形式。 */
function flat(tokens: HighlightToken[]): Array<[string, string | null]> {
  return tokens.map((t) => [t.text, t.hit ? (t.word ?? null) : null]);
}

/** 所有命中片段（原文形态）。 */
function hits(tokens: HighlightToken[]): string[] {
  return tokens.filter((t) => t.hit).map((t) => t.text);
}

describe("tokenizeEssayWithHighlights · 基础切分", () => {
  it("空文本返回空数组", () => {
    expect(tokenizeEssayWithHighlights("", ["apple"])).toEqual([]);
  });

  it("没有目标词时整段作为普通文本返回", () => {
    expect(tokenizeEssayWithHighlights("Hello world.", [])).toEqual([
      { text: "Hello world.", hit: false },
    ]);
  });

  it("目标词列表全是非法形态时整段作为普通文本返回", () => {
    expect(tokenizeEssayWithHighlights("Hello world.", ["", "123", "中文", "a b"])).toEqual([
      { text: "Hello world.", hit: false },
    ]);
  });

  it("切分后所有片段拼回原文，不丢字符", () => {
    const text = "The resilient student kept running, and she was happier than before!";
    const tokens = tokenizeEssayWithHighlights(text, ["resilient", "run", "happy"]);
    expect(tokens.map((t) => t.text).join("")).toBe(text);
  });

  it("命中片段保留原文大小写，word 回填小写原形", () => {
    const tokens = tokenizeEssayWithHighlights("Resilient people adapt.", ["resilient"]);
    expect(flat(tokens)).toEqual([
      ["Resilient", "resilient"],
      [" people adapt.", null],
    ]);
  });

  it("同一目标词多次出现全部命中", () => {
    const tokens = tokenizeEssayWithHighlights("run, run and run again", ["run"]);
    expect(hits(tokens)).toEqual(["run", "run", "run"]);
  });
});

describe("tokenizeEssayWithHighlights · 词形变化", () => {
  it("复数 / 第三人称单数 -s / -es", () => {
    expect(hits(tokenizeEssayWithHighlights("Two apples and one box.", ["apple", "box"]))).toEqual([
      "apples",
      "box",
    ]);
    expect(hits(tokenizeEssayWithHighlights("She watches birds.", ["watch", "bird"]))).toEqual([
      "watches",
      "birds",
    ]);
  });

  it("辅音 + y 结尾：studies / studied / studying 命中 study", () => {
    const tokens = tokenizeEssayWithHighlights(
      "He studies hard. She studied late. They are studying now.",
      ["study"],
    );
    expect(hits(tokens)).toEqual(["studies", "studied", "studying"]);
    expect(tokens.filter((t) => t.hit).every((t) => t.word === "study")).toBe(true);
  });

  it("过去式 / 过去分词 -ed / -d", () => {
    expect(hits(tokenizeEssayWithHighlights("She smiled and laughed.", ["smile", "laugh"]))).toEqual(
      ["smiled", "laughed"],
    );
  });

  it("进行时 -ing（含去 e 与双写尾辅音）", () => {
    expect(
      hits(tokenizeEssayWithHighlights("He is making it and running fast.", ["make", "run"])),
    ).toEqual(["making", "running"]);
  });

  it("双写尾辅音过去式：stopped / planned 命中 stop / plan", () => {
    expect(
      hits(tokenizeEssayWithHighlights("They stopped and planned a trip.", ["stop", "plan"])),
    ).toEqual(["stopped", "planned"]);
  });

  it("比较级 / 最高级：happier / happiest 命中 happy", () => {
    const tokens = tokenizeEssayWithHighlights("She is happier and the happiest of all.", [
      "happy",
    ]);
    expect(hits(tokens)).toEqual(["happier", "happiest"]);
    expect(tokens.filter((t) => t.hit).every((t) => t.word === "happy")).toBe(true);
  });

  it("比较级 -er / -est：larger / largest 命中 large", () => {
    expect(
      hits(tokenizeEssayWithHighlights("A larger room, the largest one.", ["large"])),
    ).toEqual(["larger", "largest"]);
  });

  it("副词化 -ly：quickly 命中 quick", () => {
    expect(hits(tokenizeEssayWithHighlights("He ran quickly.", ["quick"]))).toEqual(["quickly"]);
  });

  it("名词复数 -ies：cities 命中 city", () => {
    expect(hits(tokenizeEssayWithHighlights("Big cities never sleep.", ["city"]))).toEqual([
      "cities",
    ]);
  });

  it("原形本身也命中（不依赖后缀）", () => {
    expect(hits(tokenizeEssayWithHighlights("I run every day.", ["run"]))).toEqual(["run"]);
  });
});

describe("tokenizeEssayWithHighlights · 词边界与标点", () => {
  it("不命中更长单词的前缀/后缀（cat ≠ category，art ≠ start）", () => {
    const tokens = tokenizeEssayWithHighlights("The category starts here.", ["cat", "art"]);
    expect(hits(tokens)).toEqual([]);
    expect(tokens).toEqual([{ text: "The category starts here.", hit: false }]);
  });

  it("标点紧邻时仍准确命中", () => {
    const tokens = tokenizeEssayWithHighlights(
      '"Resilient," she said (quietly). Resilient!',
      ["resilient", "quiet"],
    );
    expect(hits(tokens)).toEqual(["Resilient", "quietly", "Resilient"]);
    expect(tokens.map((t) => t.text).join("")).toBe(
      '"Resilient," she said (quietly). Resilient!',
    );
  });

  it("句首、句尾、换行处的目标词都能命中", () => {
    const tokens = tokenizeEssayWithHighlights("run\nrun. run", ["run"]);
    expect(hits(tokens)).toEqual(["run", "run", "run"]);
  });

  it("数字与目标词相邻时按词边界处理", () => {
    const tokens = tokenizeEssayWithHighlights("3 apples, 2 bananas", ["apple"]);
    expect(hits(tokens)).toEqual(["apples"]);
  });

  it("带连字符/撇号的目标词按整体匹配", () => {
    const tokens = tokenizeEssayWithHighlights("A well-known writer's story.", ["well-known"]);
    expect(hits(tokens)).toEqual(["well-known"]);
  });

  it("目标词大小写混写也能命中", () => {
    const tokens = tokenizeEssayWithHighlights("Resilient people.", ["ReSiLient"]);
    expect(flat(tokens)).toEqual([
      ["Resilient", "resilient"],
      [" people.", null],
    ]);
  });

  it("长词优先：同时配置 run 与 running 时命中更长的目标词", () => {
    const tokens = tokenizeEssayWithHighlights("He is running.", ["run", "running"]);
    expect(tokens.filter((t) => t.hit).map((t) => t.word)).toEqual(["running"]);
  });
});

describe("matchTargetWord", () => {
  it("命中原形与词形变化", () => {
    expect(matchTargetWord("run", ["run"])).toBe("run");
    expect(matchTargetWord("running", ["run"])).toBe("run");
    expect(matchTargetWord("studies", ["study"])).toBe("study");
    expect(matchTargetWord("happiest", ["happy"])).toBe("happy");
  });

  it("未命中返回 null", () => {
    expect(matchTargetWord("category", ["cat"])).toBeNull();
    expect(matchTargetWord("", ["run"])).toBeNull();
    expect(matchTargetWord("run", [])).toBeNull();
  });
});

describe("collectHitWords / splitParagraphs / lookupWordDetail", () => {
  it("collectHitWords 去重并按首次出现顺序返回原形", () => {
    const tokens = tokenizeEssayWithHighlights(
      "Running is fun. She runs. Happy days, happier nights.",
      ["run", "happy"],
    );
    expect(collectHitWords(tokens)).toEqual(["run", "happy"]);
  });

  it("splitParagraphs 按空行切段并过滤空段", () => {
    expect(splitParagraphs("A\n\nB\n\n\nC\n")).toEqual(["A", "B", "C"]);
    expect(splitParagraphs("")).toEqual([]);
  });

  it("lookupWordDetail 大小写不敏感，缺失返回 undefined", () => {
    const details = { resilient: { pos: "adj.", definition: "able to recover", phonetic: "/rɪˈzɪliənt/" } };
    expect(lookupWordDetail(details, "Resilient")).toEqual(details.resilient);
    expect(lookupWordDetail(details, "unknown")).toBeUndefined();
    expect(lookupWordDetail(undefined, "resilient")).toBeUndefined();
    expect(lookupWordDetail(details, undefined)).toBeUndefined();
  });
});
