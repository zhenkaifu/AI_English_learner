import { useCallback, useEffect, useState } from "react";
import { Check, ChevronRight, Globe, Loader2, Scissors, Volume2 } from "lucide-react";
import { playSentenceSound, playWordSound } from "@/lib/speech";

/** 初识阶段展示的单词（与 quiz.startSession 返回的 words 结构兼容）。 */
export type PreviewWord = {
  id: number;
  word: string;
  pos?: string | null;
  definition: string;
  /** 语境例句：优先网页原句，其次题库例句，最后词典兜底句。 */
  example?: string | null;
  /** 网页原句来源地址，存在时标注「来自浏览网页」。 */
  sourceUrl?: string | null;
  /** 音标（可选，缺失时不占位）。 */
  phonetic?: string | null;
};

export type PreviewCardProps = {
  word: PreviewWord;
  /** 当前序号（从 1 开始），用于顶部计数。 */
  index: number;
  /** 本组总词数。 */
  total: number;
  /** 点击「记住了，下一个」：进入下一个词。 */
  onNext: () => void;
  /** 点击「太熟了，斩掉」：调用标熟接口并移除本组该词。 */
  onMaster: (word: PreviewWord) => void | Promise<void>;
  /** 本组全部斩完时通知父组件直达结算。 */
  onAllMastered?: () => void;
  /** 标熟请求进行中（禁用重复点击）。 */
  mastering?: boolean;
};

export default function PreviewCard({
  word,
  index,
  total,
  onNext,
  onMaster,
  onAllMastered,
  mastering = false,
}: PreviewCardProps) {
  const [busy, setBusy] = useState(false);
  const safeTotal = Math.max(total, 1);
  const safeIndex = Math.min(Math.max(index, 1), safeTotal);
  const progress = Math.round((safeIndex / safeTotal) * 100);
  const example = (word.example ?? "").trim();
  const fromWeb = Boolean((word.sourceUrl ?? "").trim());

  const handleMaster = useCallback(async () => {
    if (busy || mastering) return;
    setBusy(true);
    try {
      await onMaster(word);
      // 本组只剩这一个词时，斩掉即全斩，直达结算。
      if (safeTotal <= 1) onAllMastered?.();
    } finally {
      setBusy(false);
    }
  }, [busy, mastering, onMaster, word, safeTotal, onAllMastered]);

  // 快捷键：Enter / ArrowRight 记住了，下一个；S 斩词。
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;
      if (e.key === "Enter" || e.key === "ArrowRight") {
        e.preventDefault();
        onNext();
      } else if (e.key.toLowerCase() === "s") {
        e.preventDefault();
        void handleMaster();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onNext, handleMaster]);

  return (
    <section className="surface-card mx-auto w-full max-w-2xl p-6">
      {/* 顶部进度条 + 计数（等宽数字，避免黏连） */}
      <header className="mb-5 flex items-center gap-3">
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
          {safeIndex} / {safeTotal}
        </span>
      </header>

      {/* 单词 + 音标/词性 + 发音 */}
      <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-2">
        <h2
          className="text-[30px] font-bold leading-tight"
          style={{ color: "var(--text-primary)" }}
        >
          {word.word}
        </h2>
        <button
          type="button"
          onClick={() => playWordSound(word.word)}
          aria-label={`播放 ${word.word} 的发音`}
          title="播放发音"
          className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-colors"
          style={{ backgroundColor: "var(--brand-soft)", color: "var(--brand-primary-hover)" }}
        >
          <Volume2 className="h-[18px] w-[18px]" />
        </button>
        {word.phonetic ? (
          <span className="text-sm" style={{ color: "var(--text-secondary)" }}>
            {word.phonetic}
          </span>
        ) : null}
        {word.pos ? (
          <span
            className="rounded-full px-2.5 py-1 text-xs font-semibold"
            style={{ backgroundColor: "var(--brand-soft)", color: "var(--brand-primary-hover)" }}
          >
            {word.pos}
          </span>
        ) : null}
      </div>

      {/* 英文释义 */}
      <p
        className="mb-4 text-base leading-relaxed"
        style={{ color: "var(--text-primary)" }}
      >
        {word.definition}
      </p>

      {/* 语境例句：优先网页原句 */}
      {example ? (
        <div className="surface-subtle mb-5 p-4">
          <div className="mb-2 flex items-center justify-between gap-2">
            <span
              className="text-[11px] font-semibold uppercase tracking-wide"
              style={{ color: "var(--text-secondary)" }}
            >
              语境例句
            </span>
            <div className="flex items-center gap-2">
              {fromWeb ? (
                <span
                  className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold"
                  style={{ backgroundColor: "var(--brand-soft)", color: "var(--brand-primary-hover)" }}
                >
                  <Globe className="h-3 w-3" />
                  来自浏览网页
                </span>
              ) : null}
              <button
                type="button"
                onClick={() => playSentenceSound(example)}
                aria-label="朗读例句"
                title="朗读例句"
                className="inline-flex h-7 w-7 items-center justify-center rounded-full transition-colors"
                style={{ color: "var(--text-secondary)" }}
              >
                <Volume2 className="h-4 w-4" />
              </button>
            </div>
          </div>
          <p className="text-[15px] leading-relaxed" style={{ color: "var(--text-primary)" }}>
            {example}
          </p>
        </div>
      ) : null}

      {/* 操作区：1 个主 CTA + 1 个次操作 */}
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={onNext}
          className="btn-brand inline-flex flex-1 items-center justify-center gap-1.5 px-5 py-3 text-sm"
        >
          记住了，下一个
          <ChevronRight className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={() => void handleMaster()}
          disabled={busy || mastering}
          className="inline-flex items-center justify-center gap-1.5 rounded-[var(--radius-control)] border px-4 py-3 text-sm font-semibold transition-colors disabled:opacity-55"
          style={{
            borderColor: "var(--border-subtle)",
            color: "var(--accent-amber)",
            backgroundColor: "var(--surface-card)",
          }}
        >
          {busy || mastering ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Scissors className="h-4 w-4" />
          )}
          太熟了，斩掉
        </button>
      </div>

      <p
        className="mt-3 flex items-center gap-1.5 text-xs"
        style={{ color: "var(--text-secondary)" }}
      >
        <Check className="h-3.5 w-3.5" />
        快捷键：Enter / → 下一个，S 斩词
      </p>
    </section>
  );
}
