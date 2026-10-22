import { describe, expect, it } from "vitest";
import {
  MAX_EASE,
  MIN_EASE,
  masteryPercent,
  scheduleNext,
} from "./srs";

const DAY = 24 * 3600_000;
const now = new Date("2026-09-22T12:00:00Z");

describe("scheduleNext", () => {
  it("first correct answer: interval 1 day, ease +10", () => {
    const r = scheduleNext({ intervalDays: 0, ease: 250 }, true, now);
    expect(r.intervalDays).toBe(1);
    expect(r.ease).toBe(260);
    expect(r.dueAt.getTime()).toBe(now.getTime() + DAY);
  });

  it("subsequent correct answers grow the interval by the ease factor", () => {
    const r = scheduleNext({ intervalDays: 3, ease: 250 }, true, now);
    expect(r.intervalDays).toBe(8); // round(3 * 2.5)
    expect(r.dueAt.getTime()).toBe(now.getTime() + 8 * DAY);
  });

  it("ease is capped at MAX_EASE", () => {
    const r = scheduleNext({ intervalDays: 10, ease: MAX_EASE }, true, now);
    expect(r.ease).toBe(MAX_EASE);
  });

  it("wrong answer: relearn in 4 hours, ease −20, interval reset", () => {
    const r = scheduleNext({ intervalDays: 30, ease: 250 }, false, now);
    expect(r.intervalDays).toBe(0);
    expect(r.ease).toBe(230);
    expect(r.dueAt.getTime()).toBe(now.getTime() + 4 * 3600_000);
  });

  it("ease never drops below MIN_EASE", () => {
    const r = scheduleNext({ intervalDays: 5, ease: MIN_EASE }, false, now);
    expect(r.ease).toBe(MIN_EASE);
  });

  it("interval is capped at one year", () => {
    const r = scheduleNext({ intervalDays: 200, ease: 300 }, true, now);
    expect(r.intervalDays).toBe(365);
  });
});

describe("masteryPercent", () => {
  it("is 0 for unpractised words", () => {
    expect(masteryPercent(0, 0)).toBe(0);
  });

  it("blends correct rate with exposure confidence", () => {
    // 3/3 correct but only 3 exposures → 50% confidence
    expect(masteryPercent(3, 3)).toBe(50);
    // 6/6 correct → full confidence
    expect(masteryPercent(6, 6)).toBe(100);
    // 12 seen, 6 correct → rate 0.5, full confidence
    expect(masteryPercent(12, 6)).toBe(50);
  });
});
