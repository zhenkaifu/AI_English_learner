/**
 * 阶段三「高亮短文」切词算法（纯函数，无 React / DOM 依赖）。
 *
 * 目标：把一篇英文短文按「英文词边界」切成片段，命中本组目标词（含常见词形变化：
 * 复数 / 第三人称单数 / 过去式 / 过去分词 / 进行时 / 比较级 / 最高级 / 副词化）
 * 的片段标记为 hit，并回填它对应的目标词原形，供阅读组件点击查义。
 */

/** 切词后的片段：`hit=false` 为普通文本，`hit=true` 时 `word` 为命中的目标词原形。 */
export type HighlightToken = {
  text: string;
  hit: boolean;
  /** 命中的目标词（词典原形，小写），仅 `hit=true` 时存在。 */
  word?: string;
};

/** 目标词 → 释义/音标 的映射（key 为小写原形）。 */
export type WordDetail = {
  pos?: string;
  definition?: string;
  phonetic?: string;
};

export type WordDetailMap = Record<string, WordDetail>;

/** 允许作为目标词的形态：纯英文单词（可含连字符/撇号，如 well-known、o'clock）。 */
const TARGET_RE = /^[A-Za-z][A-Za-z'-]*$/;

/** 词形变化后缀（按长度倒序尝试，保证最长匹配优先）。 */
const SUFFIXES = [
  "izations",
  "isation",
  "ization",
  "ations",
  "ments",
  "ingly",
  "ation",
  "ities",
  "iest",
  "iers",
  "ying",
  "ies",
  "ied",
  "ier",
  "ing",
  "ers",
  "est",
  "ful",
  "ous",
  "ive",
  "ion",
  "ity",
  "ies",
  "ed",
  "er",
  "es",
  "ly",
  "s",
  "d",
  "y",
  "r",
  "e",
];

function isVowel(ch: string): boolean {
  return /[aeiou]/i.test(ch);
}

/** 去掉重复的尾辅音（runn → run、stopp → stop）。 */
function undouble(stem: string): string {
  if (stem.length >= 3 && /(.)\1$/i.test(stem) && !isVowel(stem[stem.length - 1])) {
    return stem.slice(0, -1);
  }
  return stem;
}

/**
 * 把候选词干还原成词典原形候选集合（用于反查目标词）。
 * 例：running → run；studies → study；happier → happy；stopped → stop。
 */
function stemCandidates(raw: string): string[] {
  const w = raw.toLowerCase();
  const out = new Set<string>([w]);
  const push = (s: string) => {
    if (s.length >= 2) out.add(s);
  };

  for (const suffix of SUFFIXES) {
    if (!w.endsWith(suffix)) continue;
    const base = w.slice(0, w.length - suffix.length);
    if (base.length < 2) continue;
    push(base);
    // 双写尾辅音：running → runn → run
    push(undouble(base));
    // 去 e 还原：making → mak → make；larger → larg → large
    push(base + "e");
    // y ↔ i 互换：studies → studi → study；happier → happi → happy
    if (base.endsWith("i")) push(base.slice(0, -1) + "y");
    // 双写 + 去 e：stopped → stopp → stop（已由 undouble 覆盖），额外补 -ing 的 e 还原
    if (suffix === "ing" || suffix === "ed" || suffix === "er" || suffix === "est") {
      push(undouble(base) + "e");
    }
  }
  return [...out];
}

/** 目标词 → 原形（小写）的规范化索引。 */
function buildTargetIndex(targets: string[]): Map<string, string> {
  const index = new Map<string, string>();
  for (const raw of targets) {
    const t = (raw ?? "").trim();
    if (!TARGET_RE.test(t)) continue;
    const lower = t.toLowerCase();
    if (!index.has(lower)) index.set(lower, lower);
  }
  return index;
}

/** 判断一个英文单词是否命中目标词（含词形变化），命中则返回目标词原形。 */
export function matchTargetWord(word: string, targets: string[]): string | null {
  const index = buildTargetIndex(targets);
  if (index.size === 0) return null;
  const lower = word.toLowerCase();
  const direct = index.get(lower);
  if (direct) return direct;
  for (const candidate of stemCandidates(lower)) {
    const hit = index.get(candidate);
    if (hit) return hit;
  }
  return null;
}

/**
 * 按英文词边界切分短文，命中目标词（含词形变化）的片段标记为 hit。
 *
 * - 词边界：只匹配完整英文单词，`cat` 不会命中 `category`，`art` 不会命中 `start`。
 * - 标点/数字/中文等非字母字符一律作为普通文本片段保留，不参与匹配。
 * - 命中片段保留原文大小写（`Running` 仍显示 `Running`），`word` 回填小写原形。
 */
export function tokenizeEssayWithHighlights(
  content: string,
  targets: string[],
): HighlightToken[] {
  const text = content ?? "";
  if (!text) return [];
  const index = buildTargetIndex(targets ?? []);
  if (index.size === 0) return [{ text, hit: false }];

  const tokens: HighlightToken[] = [];
  // 英文单词（含内部连字符/撇号）与非单词字符交替切分
  const re = /[A-Za-z][A-Za-z'-]*[A-Za-z]|[A-Za-z]/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const word = m[0];
    const matched = matchTargetWord(word, [...index.keys()]);
    if (!matched) continue;
    if (m.index > last) tokens.push({ text: text.slice(last, m.index), hit: false });
    tokens.push({ text: word, hit: true, word: matched });
    last = m.index + word.length;
  }
  if (last < text.length) tokens.push({ text: text.slice(last), hit: false });
  return tokens;
}

/** 短文里实际命中的目标词原形（去重，按首次出现顺序）。 */
export function collectHitWords(tokens: HighlightToken[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const t of tokens) {
    if (!t.hit || !t.word || seen.has(t.word)) continue;
    seen.add(t.word);
    out.push(t.word);
  }
  return out;
}

/** 按空行切段（保留段落顺序，过滤空段）。 */
export function splitParagraphs(content: string): string[] {
  return (content ?? "")
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);
}

/** 取某个目标词的释义信息（大小写不敏感，缺失返回 undefined）。 */
export function lookupWordDetail(
  details: WordDetailMap | undefined,
  word: string | undefined,
): WordDetail | undefined {
  if (!details || !word) return undefined;
  return details[word.toLowerCase()];
}
