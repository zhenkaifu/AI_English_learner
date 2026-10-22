import { describe, expect, it } from "vitest";
import { parseFallback } from "./word-parser";
import { wordAppears, wordPattern } from "./essay-generator";

describe("parseFallback", () => {
  it("parses 'word - meaning' lines", () => {
    const r = parseFallback(["apple - a round fruit", "run: to move fast"]);
    expect(r.source).toBe("fallback");
    expect(r.entries).toEqual([
      { word: "apple", pos: "", definition: "a round fruit" },
      { word: "run", pos: "", definition: "to move fast" },
    ]);
  });

  it("strips bullets and numbering", () => {
    const r = parseFallback(["1. apple - a fruit", "- banana - a yellow fruit"]);
    expect(r.entries.map((e) => e.word)).toEqual(["apple", "banana"]);
  });

  it("reports bare words as rejected", () => {
    const r = parseFallback(["apple", "banana - a fruit"]);
    expect(r.rejected).toEqual(["apple"]);
    expect(r.entries.map((e) => e.word)).toEqual(["banana"]);
  });

  it("de-dupes case-insensitively and lowercases", () => {
    const r = parseFallback(["Apple - one", "apple - two"]);
    expect(r.entries).toHaveLength(1);
    expect(r.entries[0].definition).toBe("one");
  });

  it("rejects non-English headwords", () => {
    const r = parseFallback(["苹果 - apple", "123 - number"]);
    expect(r.entries).toHaveLength(0);
  });
});

describe("wordAppears / wordPattern", () => {
  it("matches exact words with word boundaries", () => {
    expect(wordAppears("apple", "I ate an apple.")).toBe(true);
    expect(wordAppears("apple", "pineapple is tropical")).toBe(false);
  });

  it("matches common inflections", () => {
    expect(wordAppears("run", "He runs fast")).toBe(true);
    expect(wordAppears("run", "He is running")).toBe(true);
    expect(wordAppears("walk", "She walked home")).toBe(true);
    expect(wordAppears("happy", "Live happily")).toBe(true);
  });

  it("is case-insensitive", () => {
    expect(wordPattern("apple").test("An APPLE a day")).toBe(true);
  });
});
