/**
 * SM-2 lite spaced-repetition scheduling.
 *
 * - ease is stored as a percent (130–300), starts at 250.
 * - correct: interval grows by the ease factor; ease +10 (max 300).
 * - wrong:   interval resets to relearning (due again in 4 hours); ease −20 (min 130).
 *
 * Pure functions — no DB access, unit-testable.
 */

export const MIN_EASE = 130;
export const MAX_EASE = 300;
export const RELEARN_DELAY_MS = 4 * 3600_000; // wrong answer: see it again in 4h

export type SrsState = {
  intervalDays: number;
  ease: number;
};

export type SrsResult = SrsState & {
  dueAt: Date;
};

const DAY_MS = 24 * 3600_000;

export function scheduleNext(
  state: SrsState,
  correct: boolean,
  now: Date = new Date(),
): SrsResult {
  if (!correct) {
    return {
      intervalDays: 0,
      ease: Math.max(MIN_EASE, state.ease - 20),
      dueAt: new Date(now.getTime() + RELEARN_DELAY_MS),
    };
  }
  const intervalDays =
    state.intervalDays <= 0
      ? 1
      : Math.min(365, Math.round((state.intervalDays * state.ease) / 100));
  return {
    intervalDays,
    ease: Math.min(MAX_EASE, state.ease + 10),
    dueAt: new Date(now.getTime() + intervalDays * DAY_MS),
  };
}

/** Mastery 0–100 for progress bars: correct-rate blended with exposure count. */
export function masteryPercent(timesSeen: number, timesCorrect: number): number {
  if (timesSeen <= 0) return 0;
  const rate = timesCorrect / timesSeen;
  const confidence = Math.min(1, timesSeen / 6); // need ~6 exposures for full confidence
  return Math.round(rate * confidence * 100);
}
