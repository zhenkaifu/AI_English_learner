import { createRouter, publicQuery } from "./middleware";
import { wordsRouter } from "./wordsRouter";
import { quizRouter } from "./quizRouter";
import { essaysRouter } from "./essaysRouter";

export const appRouter = createRouter({
  ping: publicQuery.query(() => ({ ok: true, ts: Date.now() })),
  words: wordsRouter,
  quiz: quizRouter,
  essays: essaysRouter,
});

export type AppRouter = typeof appRouter;
