import { readFileSync } from "fs";
import path from "path";
import { getDb } from "../api/queries/connection";
import { words, questions } from "./schema";

type SeedData = {
  words: { word: string; pos: string; definition: string }[];
  questions: {
    word: string;
    type: "cloze" | "word2def" | "def2word";
    prompt: string;
    options: string[];
    answerIndex: number;
    explanation: string;
    source: "ai" | "fallback";
  }[];
};

async function seed() {
  const db = getDb();
  console.log("Seeding database...");

  const existing = await db.select({ id: words.id }).from(words).limit(1);
  if (existing.length > 0) {
    console.log("Words table is not empty — skipping seed.");
    process.exit(0);
  }

  const dataPath = path.resolve(import.meta.dirname, "seed-data.json");
  const data = JSON.parse(readFileSync(dataPath, "utf8")) as SeedData;

  // 1. words
  const CHUNK = 50;
  for (let i = 0; i < data.words.length; i += CHUNK) {
    await db.insert(words).values(data.words.slice(i, i + CHUNK));
  }
  console.log(`Seeded ${data.words.length} words.`);

  // 2. cached questions (map word text -> new id)
  const inserted = await db.select().from(words);
  const idByWord = new Map(inserted.map((w) => [w.word.toLowerCase(), w.id]));
  const qRows = data.questions
    .map((q) => {
      const wordId = idByWord.get(q.word.toLowerCase());
      if (!wordId) return null;
      return {
        wordId,
        type: q.type,
        prompt: q.prompt,
        options: q.options,
        answerIndex: q.answerIndex,
        explanation: q.explanation,
        source: q.source,
      };
    })
    .filter((q): q is NonNullable<typeof q> => q !== null);
  for (let i = 0; i < qRows.length; i += CHUNK) {
    await db.insert(questions).values(qRows.slice(i, i + CHUNK));
  }
  console.log(`Seeded ${qRows.length} cached questions.`);

  console.log("Done.");
  process.exit(0); // close MySQL connection pool
}

seed();
