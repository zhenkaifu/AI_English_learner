import { describe, expect, it } from "vitest";
import { repairAndValidate } from "./quiz-generator";
import type { Word } from "@db/schema";

const target: Word = {
  id: 1,
  word: "apple",
  pos: "n.",
  definition: "a round fruit",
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

describe("repairAndValidate", () => {
  it("accepts a well-formed cloze question", () => {
    const r = repairAndValidate(
      {
        type: "cloze",
        prompt: "I ate an _____ for breakfast.",
        options: ["apple", "banana", "chair", "run"],
        answer: "apple",
        explanation: "An apple is a fruit.",
      },
      target,
    );
    expect(r).not.toBeNull();
    expect(r!.answerIndex).toBe(0);
    expect(r!.source).toBe("ai");
    expect(r!.wordId).toBe(1);
  });

  it("repairs when the AI's answer text is missing but the canonical word is present", () => {
    const r = repairAndValidate(
      {
        type: "cloze",
        prompt: "I ate an _____ .",
        options: ["Apple", "banana", "chair", "run"], // case differs
        answer: "an apple", // AI gave a wrong answer string
        explanation: "",
      },
      target,
    );
    expect(r).not.toBeNull();
    expect(r!.options[r!.answerIndex].toLowerCase()).toBe("apple");
  });

  it("replaces a random option when neither answer nor canonical text is present", () => {
    const r = repairAndValidate(
      {
        type: "word2def",
        prompt: 'What does "apple" mean?',
        options: ["x1", "x2", "x3", "x4"],
        answer: "not there",
      },
      target,
    );
    expect(r).not.toBeNull();
    expect(r!.options).toContain(target.definition);
    expect(r!.options[r!.answerIndex]).toBe(target.definition);
  });

  it("rejects unknown question types", () => {
    expect(
      repairAndValidate(
        { type: "def2word", prompt: "p", options: ["a", "b", "c", "d"], answer: "a" },
        target,
      ),
    ).toBeNull();
  });

  it("rejects when options cannot be made unique-4", () => {
    expect(
      repairAndValidate(
        { type: "cloze", prompt: "p", options: ["a", "a", "b"], answer: "a" },
        target,
      ),
    ).toBeNull();
  });

  it("rejects malformed payloads", () => {
    expect(
      repairAndValidate(
        { type: "cloze", prompt: 123 as unknown as string, options: ["a", "b", "c", "d"], answer: "a" },
        target,
      ),
    ).toBeNull();
  });
});
