import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Word } from "@db/schema";

const chatJsonMock = vi.fn();
const hasAiConfigMock = vi.fn(() => true);

vi.mock("./ai", () => ({
  chatJson: (params: unknown) => chatJsonMock(params),
  hasAiConfig: () => hasAiConfigMock(),
}));

const {
  repairAndValidate,
  normalizePrompt,
  isPromptDuplicate,
  validateVariantQuestions,
  generateVariantQuestions,
} = await import("./quiz-generator");

const target: Word = {
  id: 1,
  word: "apple",
  pos: "n.",
  definition: "a round fruit",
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

const banana: Word = {
  ...target,
  id: 2,
  word: "banana",
  definition: "a long yellow fruit",
};

beforeEach(() => {
  chatJsonMock.mockReset();
  hasAiConfigMock.mockReturnValue(true);
});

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

describe("normalizePrompt / isPromptDuplicate", () => {
  it("normalises case, punctuation and whitespace", () => {
    expect(normalizePrompt('  I ate an _____ for "breakfast"! ')).toBe(
      "i ate an for breakfast",
    );
  });

  it("flags a prompt that repeats an excluded one regardless of formatting", () => {
    expect(
      isPromptDuplicate("I ate an _____ for breakfast.", [
        "i ate an _____ for breakfast",
      ]),
    ).toBe(true);
    expect(
      isPromptDuplicate("She bought a _____ at the market.", [
        "I ate an _____ for breakfast.",
      ]),
    ).toBe(false);
  });

  it("treats an empty prompt as a duplicate (never usable)", () => {
    expect(isPromptDuplicate("   ", [])).toBe(true);
  });
});

describe("validateVariantQuestions", () => {
  const good = {
    word: "apple",
    type: "cloze",
    prompt: "She bought a _____ at the market.",
    options: ["apple", "chair", "run", "blue"],
    answer: "apple",
    explanation: "An apple is a fruit.",
  };

  it("accepts a fresh, well-formed variant question", () => {
    const out = validateVariantQuestions([good], [target]);
    expect(out).toHaveLength(1);
    expect(out[0].wordId).toBe(1);
    expect(out[0].answerIndex).toBe(0);
    expect(out[0].source).toBe("ai");
  });

  it("drops questions whose prompt duplicates an excluded prompt", () => {
    const out = validateVariantQuestions(
      [good],
      [target],
      ["she bought a _____ at the market"],
    );
    expect(out).toHaveLength(0);
  });

  it("drops questions with fewer than 4 distinct options", () => {
    expect(
      validateVariantQuestions(
        [{ ...good, options: ["apple", "apple", "chair", "run"] }],
        [target],
      ),
    ).toHaveLength(0);
  });

  it("drops questions whose answer is not among the options", () => {
    expect(
      validateVariantQuestions(
        [{ ...good, options: ["chair", "run", "blue", "desk"], answer: "apple" }],
        [target],
      ),
    ).toHaveLength(0);
  });

  it("drops questions for words outside the requested set", () => {
    expect(
      validateVariantQuestions([{ ...good, word: "zebra" }], [target]),
    ).toHaveLength(0);
  });

  it("accepts the nested { word, questions: [...] } shape the prompt asks for", () => {
    const out = validateVariantQuestions(
      [
        {
          word: "apple",
          questions: [
            {
              type: "cloze",
              prompt: "She bought a _____ at the market.",
              options: ["apple", "chair", "run", "blue"],
              answer: "apple",
              explanation: "An apple is a fruit.",
            },
          ],
        },
        {
          word: "banana",
          questions: [
            {
              type: "cloze",
              prompt: "He peeled a _____ for lunch.",
              options: ["banana", "chair", "run", "blue"],
              answer: "banana",
            },
          ],
        },
      ],
      [target, banana],
    );
    expect(out.map((q) => q.wordId)).toEqual([1, 2]);
    expect(out[0].prompt).toBe("She bought a _____ at the market.");
    expect(out[0].answerIndex).toBe(0);
    expect(out[1].prompt).toBe("He peeled a _____ for lunch.");
  });

  it("inherits word/wordId from the parent when nested questions omit them", () => {
    const out = validateVariantQuestions(
      [
        {
          wordId: 2,
          questions: [
            {
              type: "cloze",
              prompt: "He peeled a _____ for lunch.",
              options: ["banana", "chair", "run", "blue"],
              answer: "banana",
            },
          ],
        },
      ],
      [target, banana],
    );
    expect(out).toHaveLength(1);
    expect(out[0].wordId).toBe(2);
  });

  it("unwraps object-wrapped payloads and keeps only valid items", () => {
    const out = validateVariantQuestions(
      {
        questions: [
          good,
          { ...good, prompt: "She bought a _____ at the market." },
          {
            word: "banana",
            type: "cloze",
            prompt: "He peeled a _____ for lunch.",
            options: ["banana", "chair", "run", "blue"],
            answer: "banana",
          },
        ],
      },
      [target, banana],
    );
    expect(out.map((q) => q.wordId)).toEqual([1, 2]);
  });
});

describe("generateVariantQuestions", () => {
  it("returns validated variant questions from the AI", async () => {
    chatJsonMock.mockResolvedValue([
      {
        word: "apple",
        questions: [
          {
            type: "cloze",
            prompt: "She bought a _____ at the market.",
            options: ["apple", "chair", "run", "blue"],
            answer: "apple",
            explanation: "An apple is a fruit.",
          },
        ],
      },
    ]);
    const out = await generateVariantQuestions([target], ["I ate an _____ ."]);
    expect(out).toHaveLength(1);
    expect(out[0].prompt).toBe("She bought a _____ at the market.");
  });

  it("throws a Chinese error when the AI times out", async () => {
    chatJsonMock.mockRejectedValue(new Error("This operation was aborted"));
    await expect(generateVariantQuestions([target], [])).rejects.toThrow(
      /超时/,
    );
  });

  it("throws a Chinese error when the AI call fails", async () => {
    chatJsonMock.mockRejectedValue(new Error("AI request failed: 500"));
    await expect(generateVariantQuestions([target], [])).rejects.toThrow(
      /AI 生成错题变式题失败/,
    );
  });

  it("throws instead of returning an empty list when everything is filtered out", async () => {
    chatJsonMock.mockResolvedValue([
      {
        word: "apple",
        type: "cloze",
        prompt: "I ate an _____ for breakfast.",
        options: ["apple", "chair", "run", "blue"],
        answer: "apple",
      },
    ]);
    await expect(
      generateVariantQuestions([target], ["I ate an _____ for breakfast."]),
    ).rejects.toThrow(/重复|不合法/);
  });

  it("throws a Chinese error when AI is not configured", async () => {
    hasAiConfigMock.mockReturnValue(false);
    await expect(generateVariantQuestions([target], [])).rejects.toThrow(
      /未配置/,
    );
  });
});
