import { chatJson, hasAiConfig } from "./ai";

export type LookupMeaning = { pos: string; definition: string; example?: string };

export type LookupResult = {
  word: string;
  phonetic: string;
  meanings: LookupMeaning[];
  source: "dict" | "ai";
};

/** English headword or short phrase. */
const WORD_RE = /^[A-Za-z](?:[A-Za-z'’\- ]*[A-Za-z])?$/;

// ── Youdao dictionary (fast in China) ─────────────────────────
// One request returns both Collins (learner-friendly, ordered by frequency)
// and WordNet-style ee sections. Collins is preferred.

type YoudaoCollinsTr = {
  pos_entry?: { pos?: string };
  tran?: string;
  exam_sents?: { sent?: { eng_sent?: string }[] };
};
type YoudaoEeTr = {
  tran?: string | { l?: { i?: string } }; // some responses nest the text
  examples?: string[];
};
type YoudaoResponse = {
  input?: string;
  collins?: {
    collins_entries?: {
      entries?: { entry?: { tran_entry?: YoudaoCollinsTr[] }[] };
    }[];
  };
  ee?: { word?: { trs?: { pos?: string; tr?: YoudaoEeTr[] }[]; phone?: string } };
  simple?: { word?: { usphone?: string; ukphone?: string; "return-phrase"?: string }[] };
};

const COLLINS_POS_MAP: Record<string, string> = {
  "N-COUNT": "n.",
  "N-UNCOUNT": "n.",
  "N-PLURAL": "n.",
  "N-SING": "n.",
  N: "n.",
  VERB: "v.",
  V: "v.",
  ADJ: "adj.",
  ADV: "adv.",
  PRON: "pron.",
  PREP: "prep.",
  CONJ: "conj.",
  PHRASE: "phr.",
};

/** Strip <b> tags and the trailing Chinese gloss from a Collins definition. */
function cleanCollinsTran(tran: string): string {
  const noTags = tran.replace(/<\/?b>/g, "");
  // cut at the first CJK character or full-width punctuation
  const cut = noTags.search(/[　-鿿＀-￯]/);
  let out = (cut === -1 ? noTags : noTags.slice(0, cut)).trim();
  // drop a dangling half-width bracket left by the cut: "...soldiers. ("
  out = out.replace(/\s*[(（][^)）]*$/, "").trim();
  if (out && !/[.!?]$/.test(out)) out += ".";
  return out;
}

/** Rough sense-level de-dup: true if two definitions share most content words. */
function sameSense(a: string, b: string): boolean {
  const words = (s: string) =>
    new Set(
      s
        .toLowerCase()
        .replace(/[^a-z\s]/g, " ")
        .split(/\s+/)
        .filter((w) => w.length > 3),
    );
  const wa = words(a);
  const wb = words(b);
  if (wa.size === 0 || wb.size === 0) return false;
  let overlap = 0;
  for (const w of wa) if (wb.has(w)) overlap++;
  return overlap / Math.min(wa.size, wb.size) >= 0.5;
}

function parseCollins(data: YoudaoResponse): LookupMeaning[] {
  const out: LookupMeaning[] = [];
  for (const ce of data.collins?.collins_entries ?? []) {
    for (const entry of ce.entries?.entry ?? []) {
      for (const tr of entry.tran_entry ?? []) {
        const definition = cleanCollinsTran(tr.tran ?? "");
        if (!definition || definition.length < 8) continue;
        const rawPos = (tr.pos_entry?.pos ?? "").toUpperCase();
        const pos = COLLINS_POS_MAP[rawPos] ?? "";
        const example = tr.exam_sents?.sent?.[0]?.eng_sent?.trim() || undefined;
        if (out.some((m) => m.definition === definition)) continue;
        out.push({ pos, definition, example });
        if (out.length >= 4) return out;
      }
    }
  }
  return out;
}

function parseWordNet(data: YoudaoResponse): LookupMeaning[] {
  const out: LookupMeaning[] = [];
  for (const p of data.ee?.word?.trs ?? []) {
    for (const t of (p.tr ?? []).slice(0, 2)) {
      const raw = t.tran;
      const definition = (typeof raw === "string" ? raw : (raw?.l?.i ?? "")).trim();
      if (!definition) continue;
      out.push({
        pos: (p.pos ?? "").trim(),
        definition,
        example: t.examples?.[0],
      });
      if (out.length >= 4) return out;
    }
  }
  return out;
}

async function lookupFromYoudao(word: string): Promise<LookupResult | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6_000);
  try {
    const res = await fetch(
      `https://dict.youdao.com/jsonapi_s?doctype=json&jsonversion=4&q=${encodeURIComponent(word)}`,
      { signal: controller.signal },
    );
    if (!res.ok) return null;
    const data = (await res.json()) as YoudaoResponse;

    // CRITICAL: for words Youdao doesn't know, this endpoint silently returns
    // a RANDOM unrelated word instead of an error. Reject mismatches.
    const returned = (
      data.simple?.word?.[0]?.["return-phrase"] ??
      data.input ??
      ""
    ).toLowerCase();
    if (returned && returned !== word.toLowerCase()) {
      console.warn(`[lookup] Youdao returned "${returned}" for "${word}" — rejecting`);
      return null;
    }

    // Collins first (common senses first, full-sentence simple English),
    // then the WordNet-style ee section, skipping duplicate senses.
    const collins = parseCollins(data);
    const wordnet = parseWordNet(data).filter(
      (m) => !collins.some((c) => sameSense(c.definition, m.definition)),
    );
    const meanings = [...collins, ...wordnet].slice(0, 6);
    if (meanings.length === 0) return null;

    const simple = data.simple?.word?.[0];
    const phonetic = simple?.usphone ?? simple?.ukphone ?? data.ee?.word?.phone ?? "";
    return {
      word: simple?.["return-phrase"] ?? word,
      phonetic: phonetic ? `/${phonetic}/` : "",
      meanings,
      source: "dict",
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// ── DeepSeek fallback (only when the dictionary misses the word) ──

type AiLookupResponse = {
  phonetic?: string;
  meanings?: { pos?: string; definition?: string; example?: string }[];
};

async function lookupFromAi(word: string): Promise<LookupResult | null> {
  if (!hasAiConfig()) return null;
  try {
    const data = await chatJson<AiLookupResponse>({
      system:
        "You are an English dictionary for ESL learners. You output strictly valid JSON only.",
      user: `Give the dictionary entry for the English word or phrase "${word}".
Rules:
- "phonetic": American IPA in slashes, e.g. /ˈæpəl/; "" if unsure.
- "meanings": up to 4 common senses, each with "pos" (n. / v. / adj. / adv. / phr. …) and a SIMPLE English "definition" using only common words (max 12 words), plus an optional short "example" sentence.
- If "${word}" is not a real English word, return {"meanings": []}.
Return ONLY JSON: {"phonetic":"...","meanings":[{"pos":"...","definition":"...","example":"..."}]}`,
      temperature: 0.2,
      maxTokens: 1024,
      timeoutMs: 20_000,
    });
    const meanings = (data.meanings ?? [])
      .filter((m) => m && typeof m.definition === "string" && m.definition.trim())
      .slice(0, 4)
      .map((m) => ({
        pos: (m.pos ?? "").trim().slice(0, 16),
        definition: m.definition!.trim().slice(0, 300),
        example: m.example?.trim().slice(0, 300),
      }));
    if (meanings.length === 0) return null;
    return {
      word,
      phonetic: (data.phonetic ?? "").trim(),
      meanings,
      source: "ai",
    };
  } catch {
    return null;
  }
}

/** Look up a word: Youdao Collins/WordNet first (fast), AI fallback. */
export async function lookupWord(raw: string): Promise<LookupResult | null> {
  const word = raw.trim().replace(/\s+/g, " ").toLowerCase();
  if (!word || word.length > 45 || !WORD_RE.test(word)) return null;
  return (await lookupFromYoudao(word)) ?? (await lookupFromAi(word));
}

/**
 * On-demand "explain it simply" for a looked-up word: one plain-English
 * sentence about the most common everyday meaning. Slow (DeepSeek) — only
 * called when the user explicitly clicks the button.
 */
export async function explainSimply(word: string): Promise<string | null> {
  if (!hasAiConfig()) return null;
  try {
    const data = await chatJson<{ explanation?: string }>({
      system:
        "You explain English words to ESL learners in the simplest possible way. You output strictly valid JSON only.",
      user: `Explain the English word "${word}" in ONE short sentence using only everyday words, describing its MOST COMMON modern meaning first (e.g. for "canteen" the common meaning is a place where people eat, not a water bottle). Optionally add one 6-10 word example after the sentence.
Return ONLY JSON: {"explanation":"..."}`,
      temperature: 0.3,
      maxTokens: 300,
      timeoutMs: 20_000,
    });
    const t = (data.explanation ?? "").trim();
    return t || null;
  } catch {
    return null;
  }
}
