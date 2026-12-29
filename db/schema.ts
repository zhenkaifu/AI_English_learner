import {
  mysqlTable,
  mysqlEnum,
  serial,
  bigint,
  varchar,
  text,
  int,
  json,
  timestamp,
  index,
} from "drizzle-orm/mysql-core";

export const words = mysqlTable(
  "words",
  {
    id: serial("id").primaryKey(),
    word: varchar("word", { length: 128 }).notNull().unique(),
    pos: varchar("pos", { length: 64 }).notNull().default(""),
    definition: text("definition").notNull(),
    /** Original sentence the word was met in (e.g. captured by the browser extension). */
    exampleSentence: text("exampleSentence"),
    /** Link to the page the word came from. */
    sourceUrl: varchar("sourceUrl", { length: 512 }),
    status: mysqlEnum("status", ["learning", "mastered"])
      .notNull()
      .default("learning"),
    timesSeen: int("timesSeen").notNull().default(0),
    timesCorrect: int("timesCorrect").notNull().default(0),
    /** SRS: next due time; null = never scheduled (new word, due now). */
    dueAt: timestamp("dueAt"),
    /** SRS: current interval in days (0 = relearn). */
    intervalDays: int("intervalDays").notNull().default(0),
    /** SRS: ease factor in percent (SM-2 style, 130–300). */
    ease: int("ease").notNull().default(250),
    lastPracticedAt: timestamp("lastPracticedAt"),
    masteredAt: timestamp("masteredAt"),
    createdAt: timestamp("createdAt").notNull().defaultNow(),
    updatedAt: timestamp("updatedAt").notNull().defaultNow().onUpdateNow(),
  },
  (table) => ({
    statusIdx: index("status_idx").on(table.status),
  }),
);

export const questions = mysqlTable(
  "questions",
  {
    id: serial("id").primaryKey(),
    wordId: bigint("wordId", { mode: "number", unsigned: true }).notNull(),
    type: mysqlEnum("type", ["cloze", "word2def", "def2word"]).notNull(),
    prompt: text("prompt").notNull(),
    options: json("options").$type<string[]>().notNull(),
    answerIndex: int("answerIndex").notNull(),
    explanation: text("explanation"),
    source: mysqlEnum("source", ["ai", "fallback"]).notNull().default("ai"),
    createdAt: timestamp("createdAt").notNull().defaultNow(),
  },
  (table) => ({
    wordIdx: index("word_idx").on(table.wordId),
  }),
);

export const essays = mysqlTable(
  "essays",
  {
    id: serial("id").primaryKey(),
    title: varchar("title", { length: 255 }).notNull(),
    /** Essay body; paragraphs separated by blank lines (\n\n). */
    content: text("content").notNull(),
    /** Vocabulary words the essay was built around (for highlighting). */
    targetWords: json("targetWords").$type<string[]>().notNull(),
    source: mysqlEnum("source", ["ai", "fallback"]).notNull().default("ai"),
    createdAt: timestamp("createdAt").notNull().defaultNow(),
  },
);

export const practiceLogs = mysqlTable(
  "practice_logs",
  {
    id: serial("id").primaryKey(),
    wordId: bigint("wordId", { mode: "number", unsigned: true }).notNull(),
    correct: int("correct").notNull().default(1), // 1 = correct/exposed, 0 = wrong
    source: mysqlEnum("source", ["quiz", "reading"]).notNull().default("quiz"),
    createdAt: timestamp("createdAt").notNull().defaultNow(),
  },
  (table) => ({
    createdIdx: index("created_idx").on(table.createdAt),
    wordIdx: index("log_word_idx").on(table.wordId),
  }),
);

export type Word = typeof words.$inferSelect;
export type InsertWord = typeof words.$inferInsert;
export type Question = typeof questions.$inferSelect;
export type InsertQuestion = typeof questions.$inferInsert;
export type Essay = typeof essays.$inferSelect;
export type InsertEssay = typeof essays.$inferInsert;
export type PracticeLog = typeof practiceLogs.$inferSelect;
export type InsertPracticeLog = typeof practiceLogs.$inferInsert;
