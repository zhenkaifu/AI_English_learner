import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronRight,
  Keyboard,
  Loader2,
  RefreshCw,
  Sparkles,
  Volume2,
  XCircle,
} from "lucide-react";
import { trpc } from "@/providers/trpc";
import { playSentenceSound, playWordSound } from "@/lib/speech";

/** 选择题（首轮题库题 / 变式题共用结构）。 */
export type QuizQuestion = {
  id?: number;
  wordId?: number;
  type: "cloze" | "word2def" | "def2word";
  prompt: string;
  options: string[];
  answerIndex: number;
  explanation?: string;
  source?: "ai" | "fallback";
};

/** 测验阶段涉及的单词（与 quiz.startSession 返回的 words 结构兼容）。 */
export type QuizWord = {
  id: number;
  word: string;
  pos?: string | null;
  definition: string;
};

export type QuizStageProps = {
  /** 首轮题目队列（每题带所属单词）。 */
  items: Array<{ word: QuizWord; q: QuizQuestion }>;
  /** 首轮全部答完（含变式强化）后回调，交给父组件结算。 */
  onFinish: (summary: { correct: number; wrong: number; variantCorrect: number }) => void;
  /** 难度档位，透传给 AI 变式出题。 */
  level?: string;
  /** 变式题生成超时（毫秒），超时后展示中文错误卡片。 */
  variantTimeoutMs?: number;
};

const TYPE_LABEL: Record<QuizQuestion["type"], string> = {
  cloze: "选词填空",
  word2def: "看词选义",
  def2word: "看义选词",
};

const OPTION_KEYS = ["1", "2", "3", "4"];
const OPTION_ALPHA = ["a", "b", "c", "d"];

type VariantState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready" };

export default function QuizStage({
  items,
  onFinish,
  level,
  variantTimeoutMs = 90_000,
}: QuizStageProps) {
  const utils = trpc.useUtils();
  const record = trpc.quiz.recordResult.useMutation({
    onSuccess: () => {
      utils.words.stats.invalidate();
      utils.words.activity.invalidate();
    },
  });
  const generateVariant = trpc.quiz.generateVariant.useMutation();

  const [idx, setIdx] = useState(0);
  const [picked, setPicked] = useState<number | null>(null);
  const [stats, setStats] = useState({ correct: 0, wrong: 0, variantCorrect: 0 });
  const [wrongWordIds, setWrongWordIds] = useState<number[]>([]);
  const [excludePrompts, setExcludePrompts] = useState<string[]>([]);
  const [variantItems, setVariantItems] = useState<Array<{ word: QuizWord; q: QuizQuestion }>>([]);
  const [variant, setVariant] = useState<VariantState>({ status: "idle" });
  const [round, setRound] = useState<1 | 2>(1);

  const wordById = useMemo(() => {
    const map = new Map<number, QuizWord>();
    for (const it of items) map.set(it.word.id, it.word);
    return map;
  }, [items]);

  const queue = round === 1 ? items : variantItems;
  const current = queue[idx];
  const total = queue.length;
  const progress = total ? Math.round((idx / total) * 100) : 0;

  // 同步镜像最新统计/错词，避免 next() 读到本次渲染闭包中的旧值（最后一题结果丢失）。
  const statsRef = useRef(stats);
  const wrongIdsRef = useRef<number[]>(wrongWordIds);
  const excludePromptsRef = useRef<string[]>(excludePrompts);

  // 请求标识：每次发起变式请求/降级/结束时递增，用于丢弃在途过期响应（防竞态覆盖）。
  const requestIdRef = useRef(0);
  const finishedRef = useRef(false);
  const finish = useCallback(
    (s: { correct: number; wrong: number; variantCorrect: number }) => {
      if (finishedRef.current) return;
      finishedRef.current = true;
      onFinish(s);
    },
    [onFinish],
  );

  /** 首轮结束：收集错词与已出题干，调用 AI 生成变式新题。 */
  const requestVariant = useCallback(
    async (wordIds: number[], prompts: string[]) => {
      if (wordIds.length === 0) return;
      const requestId = ++requestIdRef.current;
      setVariant({ status: "loading" });
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const timeout = new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new Error("AI 出题超时，请稍后重试或改用本地题库。")),
            variantTimeoutMs,
          );
        });
        const res = await Promise.race([
          generateVariant.mutateAsync({ wordIds, excludePrompts: prompts, level }),
          timeout,
        ]);
        // 过期响应（已被重试/降级/结束取代）直接丢弃，避免覆盖当前状态。
        if (requestId !== requestIdRef.current || finishedRef.current) return;
        const next: Array<{ word: QuizWord; q: QuizQuestion }> = [];
        for (const q of res.questions) {
          const word = wordById.get(q.wordId);
          if (!word) continue;
          next.push({
            word,
            q: {
              wordId: q.wordId,
              type: q.type,
              prompt: q.prompt,
              options: q.options,
              answerIndex: q.answerIndex,
              explanation: q.explanation,
              source: q.source,
            },
          });
        }
        if (next.length === 0) {
          throw new Error("AI 未能生成有效的变式题，请重试或改用本地题库。");
        }
        setVariantItems(next);
        setIdx(0);
        setPicked(null);
        setRound(2);
        setVariant({ status: "ready" });
      } catch (err) {
        if (requestId !== requestIdRef.current || finishedRef.current) return;
        const message =
          err instanceof Error && err.message
            ? err.message
            : "AI 变式出题失败，请重试或改用本地题库。";
        setVariant({ status: "error", message });
      } finally {
        if (timer) clearTimeout(timer);
      }
    },
    [generateVariant, level, variantTimeoutMs, wordById],
  );

  /** 降级：用本地题库（首轮错题原题）继续强化。 */
  const useLocalBank = useCallback(() => {
    // 使在途的 AI 请求失效，防止其稍后返回覆盖本地题库队列。
    requestIdRef.current += 1;
    const local = items.filter((it) => wrongWordIds.includes(it.word.id));
    setVariantItems(local);
    setIdx(0);
    setPicked(null);
    setRound(2);
    setVariant({ status: "ready" });
  }, [items, wrongWordIds]);

  const pick = useCallback(
    (i: number) => {
      if (picked !== null || !current) return;
      const q = current.q;
      if (i < 0 || i >= q.options.length) return;
      setPicked(i);
      const correct = i === q.answerIndex;
      record.mutate({ wordId: current.word.id, correct });
      const nextStats = {
        correct: statsRef.current.correct + (correct ? 1 : 0),
        wrong: statsRef.current.wrong + (correct ? 0 : 1),
        variantCorrect: statsRef.current.variantCorrect + (round === 2 && correct ? 1 : 0),
      };
      statsRef.current = nextStats;
      setStats(nextStats);
      if (round === 1) {
        if (!correct && !wrongIdsRef.current.includes(current.word.id)) {
          wrongIdsRef.current = [...wrongIdsRef.current, current.word.id];
          setWrongWordIds(wrongIdsRef.current);
        }
        if (!excludePromptsRef.current.includes(q.prompt)) {
          excludePromptsRef.current = [...excludePromptsRef.current, q.prompt];
          setExcludePrompts(excludePromptsRef.current);
        }
      }
    },
    [current, picked, record, round],
  );

  const next = useCallback(() => {
    if (!current) return;
    setPicked(null);
    if (idx + 1 < total) {
      setIdx(idx + 1);
      return;
    }
    const latestStats = statsRef.current;
    if (round === 1) {
      const wrongIds = wrongIdsRef.current;
      if (wrongIds.length > 0) {
        void requestVariant(wrongIds, excludePromptsRef.current);
      } else {
        finish(latestStats);
      }
      return;
    }
    finish(latestStats);
  }, [current, idx, total, round, requestVariant, finish]);

  // ── 快捷键：1-4 / A-D 作答，Enter / 空格 下一题 ──
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (total === 0 || variant.status === "loading" || variant.status === "error") return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;

      if (picked === null) {
        const num = OPTION_KEYS.indexOf(e.key);
        const alpha = OPTION_ALPHA.indexOf(e.key.toLowerCase());
        const i = num !== -1 ? num : alpha;
        if (i !== -1) {
          e.preventDefault();
          pick(i);
        }
      } else if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        next();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [total, variant.status, picked, pick, next]);

  // ── 变式题加载态 ──
  if (variant.status === "loading") {
    return (
      <section className="surface-card mx-auto w-full max-w-2xl p-8 text-center">
        <Loader2
          className="mx-auto mb-4 h-9 w-9 animate-spin"
          style={{ color: "var(--brand-primary)" }}
        />
        <h3 className="mb-2 text-lg font-bold" style={{ color: "var(--text-primary)" }}>
          正在为 {wrongWordIds.length} 个错词生成新语境变式题…
        </h3>
        <p className="text-sm" style={{ color: "var(--text-secondary)" }}>
          DeepSeek 正在换一个全新语境重新出题，通常需要 10-30 秒，请稍候。
        </p>
      </section>
    );
  }

  // ── 变式题失败：中文错误卡片 + 重试 / 本地降级 ──
  if (variant.status === "error") {
    return (
      <section className="surface-card mx-auto w-full max-w-2xl p-6">
        <div className="mb-4 flex items-start gap-3">
          <span
            className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full"
            style={{ backgroundColor: "#fef2f2", color: "var(--accent-danger)" }}
          >
            <AlertTriangle className="h-5 w-5" />
          </span>
          <div>
            <h3 className="mb-1 text-base font-bold" style={{ color: "var(--text-primary)" }}>
              AI 变式出题失败
            </h3>
            <p className="text-sm leading-relaxed" style={{ color: "var(--text-secondary)" }}>
              {variant.message}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => void requestVariant(wrongWordIds, excludePrompts)}
            className="btn-brand inline-flex flex-1 items-center justify-center gap-1.5 px-5 py-3 text-sm"
          >
            <RefreshCw className="h-4 w-4" />
            重试 AI 换新题
          </button>
          <button
            type="button"
            onClick={useLocalBank}
            className="inline-flex items-center justify-center gap-1.5 rounded-[var(--radius-control)] border px-4 py-3 text-sm font-semibold transition-colors"
            style={{
              borderColor: "var(--border-subtle)",
              color: "var(--text-primary)",
              backgroundColor: "var(--surface-card)",
            }}
          >
            降级使用本地题库
          </button>
        </div>
      </section>
    );
  }

  if (!current) {
    return (
      <section className="surface-card mx-auto w-full max-w-2xl p-8 text-center">
        <p className="mb-4 text-sm" style={{ color: "var(--text-secondary)" }}>
          本组没有可作答的题目。
        </p>
        <button
          type="button"
          onClick={() => finish(stats)}
          className="btn-brand inline-flex items-center justify-center px-5 py-3 text-sm"
        >
          查看结果
        </button>
      </section>
    );
  }

  const q = current.q;
  const isCorrect = picked !== null && picked === q.answerIndex;

  return (
    <section className="mx-auto w-full max-w-2xl">
      {/* 进度条 + 计数 */}
      <header className="mb-4 flex items-center gap-3">
        <div
          className="h-2 flex-1 overflow-hidden rounded-full"
          style={{ backgroundColor: "var(--surface-subtle)" }}
          role="progressbar"
          aria-valuenow={progress}
          aria-valuemin={0}
          aria-valuemax={100}
        >
          <div
            className="h-full rounded-full transition-[width] duration-300"
            style={{ width: `${progress}%`, backgroundColor: "var(--brand-primary)" }}
          />
        </div>
        <span
          className="tabular-nums text-xs font-semibold"
          style={{ color: "var(--text-secondary)" }}
        >
          {idx + 1} / {total}
        </span>
      </header>

      {/* 轮次 + 单词条 */}
      <div className="surface-card mb-4 flex flex-wrap items-center justify-between gap-3 p-4">
        <div className="flex items-center gap-2">
          <span className="text-xl font-bold" style={{ color: "var(--text-primary)" }}>
            {current.word.word}
          </span>
          <button
            type="button"
            onClick={() => playWordSound(current.word.word)}
            aria-label={`播放 ${current.word.word} 的发音`}
            title="播放发音"
            className="inline-flex h-8 w-8 items-center justify-center rounded-full transition-colors"
            style={{ backgroundColor: "var(--brand-soft)", color: "var(--brand-primary-hover)" }}
          >
            <Volume2 className="h-4 w-4" />
          </button>
          {current.word.pos ? (
            <span className="text-sm" style={{ color: "var(--text-secondary)" }}>
              {current.word.pos}
            </span>
          ) : null}
        </div>
        <div className="flex items-center gap-2">
          {round === 2 ? (
            <span
              className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold"
              style={{ backgroundColor: "var(--brand-soft)", color: "var(--brand-primary-hover)" }}
            >
              <Sparkles className="h-3.5 w-3.5" />
              错题变式强化
            </span>
          ) : null}
          {q.source === "fallback" ? (
            <span
              className="rounded-full px-2.5 py-1 text-xs font-semibold"
              style={{ backgroundColor: "var(--surface-subtle)", color: "var(--text-secondary)" }}
            >
              本地题库
            </span>
          ) : null}
          <span
            className="rounded-full px-2.5 py-1 text-xs font-semibold"
            style={{ backgroundColor: "var(--brand-soft)", color: "var(--brand-primary-hover)" }}
          >
            {TYPE_LABEL[q.type]}
          </span>
        </div>
      </div>

      {/* 题干 */}
      <div className="surface-card mb-4 p-6">
        <div className="mb-2 flex items-center justify-between">
          <p
            className="text-xs font-semibold uppercase tracking-wide"
            style={{ color: "var(--text-secondary)" }}
          >
            {q.type === "cloze" ? "Complete the sentence" : "Choose the best answer"}
          </p>
          <button
            type="button"
            onClick={() => playSentenceSound(q.prompt)}
            aria-label="朗读题干"
            title="朗读题干"
            className="inline-flex h-7 w-7 items-center justify-center rounded-full transition-colors"
            style={{ color: "var(--text-secondary)" }}
          >
            <Volume2 className="h-4 w-4" />
          </button>
        </div>
        <p className="text-lg font-medium leading-relaxed" style={{ color: "var(--text-primary)" }}>
          {q.prompt}
        </p>
      </div>

      {/* 选项 */}
      <div className="space-y-2.5">
        {q.options.map((opt, i) => {
          const isAnswer = i === q.answerIndex;
          const isPicked = picked === i;
          let borderColor = "var(--border-subtle)";
          let bg = "var(--surface-card)";
          let color = "var(--text-primary)";
          if (picked === null) {
            borderColor = "var(--border-subtle)";
          } else if (isAnswer) {
            borderColor = "var(--brand-primary)";
            bg = "var(--brand-soft)";
            color = "var(--brand-primary-hover)";
          } else if (isPicked) {
            borderColor = "var(--accent-danger)";
            bg = "#fef2f2";
            color = "var(--accent-danger)";
          } else {
            color = "var(--text-secondary)";
          }
          return (
            <button
              key={i}
              type="button"
              onClick={() => pick(i)}
              disabled={picked !== null}
              className="flex w-full items-center gap-3 rounded-[var(--radius-control)] border px-4 py-3 text-left text-[15px] font-medium transition-colors disabled:cursor-default"
              style={{ borderColor, backgroundColor: bg, color }}
            >
              <span
                className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold"
                style={{ backgroundColor: "var(--surface-subtle)", color: "var(--text-secondary)" }}
              >
                {String.fromCharCode(65 + i)}
              </span>
              <span className="flex-1">{opt}</span>
              {picked !== null && isAnswer ? (
                <CheckCircle2 className="h-5 w-5 shrink-0" style={{ color: "var(--brand-primary)" }} />
              ) : null}
              {picked !== null && isPicked && !isAnswer ? (
                <XCircle className="h-5 w-5 shrink-0" style={{ color: "var(--accent-danger)" }} />
              ) : null}
            </button>
          );
        })}
      </div>

      {/* 即时反馈 + 解析 */}
      {picked !== null ? (
        <div
          className="mt-4 rounded-[var(--radius-card)] border p-4 text-sm leading-relaxed"
          style={{
            borderColor: isCorrect ? "var(--brand-primary)" : "var(--accent-danger)",
            backgroundColor: isCorrect ? "var(--brand-soft)" : "#fef2f2",
          }}
        >
          <p
            className="mb-1 font-bold"
            style={{ color: isCorrect ? "var(--brand-primary-hover)" : "var(--accent-danger)" }}
          >
            {isCorrect
              ? "✓ 回答正确"
              : `✗ 正确答案：${q.options[q.answerIndex]}${
                  round === 1 ? "（稍后进入错题变式强化）" : ""
                }`}
          </p>
          <p style={{ color: "var(--text-primary)" }}>
            <b>{current.word.word}</b>
            {current.word.pos ? ` (${current.word.pos})` : ""} — {current.word.definition}
          </p>
          {q.explanation ? (
            <p className="mt-1" style={{ color: "var(--text-secondary)" }}>
              {q.explanation}
            </p>
          ) : null}
          <div className="mt-3 flex items-center justify-between gap-3">
            <span
              className="flex items-center gap-1.5 text-xs"
              style={{ color: "var(--text-secondary)" }}
            >
              <Keyboard className="h-3.5 w-3.5" />
              Enter 下一题
            </span>
            <button
              type="button"
              onClick={next}
              className="btn-brand inline-flex items-center justify-center gap-1 px-5 py-2.5 text-sm"
            >
              {idx + 1 >= total ? "查看结果" : "下一题"}
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      ) : (
        <p
          className="mt-4 flex items-center gap-1.5 text-xs"
          style={{ color: "var(--text-secondary)" }}
        >
          <Keyboard className="h-3.5 w-3.5" />
          快捷键：1-4 / A-D 作答，Enter 下一题
        </p>
      )}
    </section>
  );
}
