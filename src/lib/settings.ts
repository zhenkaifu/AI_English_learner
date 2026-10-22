// 学习难度设置（localStorage 持久化，影响 AI 出题与写作的语料难度）
export const LEVELS = [
  { id: "junior", label: "中考", en: "Chinese junior-high (CEFR A2)" },
  { id: "senior", label: "高考", en: "Chinese senior-high / Gaokao (CEFR B1)" },
  { id: "cet4", label: "四级", en: "CET-4 (CEFR B1-B2)" },
  { id: "cet6", label: "六级", en: "CET-6 (CEFR B2)" },
  { id: "kaoyan", label: "考研", en: "Chinese postgraduate entrance exam (CEFR B2-C1)" },
  { id: "ielts", label: "托福雅思", en: "IELTS/TOEFL academic (CEFR C1)" },
] as const;

export type LevelId = (typeof LEVELS)[number]["id"];

const LEVEL_KEY = "wq-level";

export function getLevel(): LevelId {
  const v = localStorage.getItem(LEVEL_KEY) as LevelId | null;
  return LEVELS.some((l) => l.id === v) ? (v as LevelId) : "senior";
}

export function setLevel(id: LevelId) {
  localStorage.setItem(LEVEL_KEY, id);
}

/** English description passed to AI prompts. */
export function levelPrompt(id: LevelId): string {
  return LEVELS.find((l) => l.id === id)?.en ?? LEVELS[1].en;
}
