import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  BookOpenText,
  CheckCircle2,
  Loader2,
  RefreshCw,
  Sparkles,
  Volume2,
} from "lucide-react";
import { playWordSound } from "@/lib/speech";
import {
  collectHitWords,
  lookupWordDetail,
  splitParagraphs,
  tokenizeEssayWithHighlights,
  type HighlightToken,
  type WordDetailMap,
} from "./highlight";

/** 阅读阶段展示的短文（与 essays.get / essays.generate 返回结构兼容）。 */
export type ReadingEssay = {
  id: number;
  title: string;
  content: string;
  targetWords: string[];
  source?: "ai" | "fallback" | string;
  wordDetails?: WordDetailMap;
  wordIds?: number[];
};

export type ReadingStageProps = {
  /** 短文数据；为空表示尚未就绪（展示预生成骨架）。 */
  essay?: ReadingEssay | null;
  /** 预生成中：展示骨架屏。 */
  loading?: boolean;
  /** 预生成失败的中文原因；存在时展示错误卡片 + 重试按钮。 */
  error?: string | null;
  /** 点击「重试」重新预生成。 */
  onRetry?: () => void;
  /** 点击「完成本组学习」：上报阅读曝光。 */
  onFinish?: (essay: ReadingEssay) => void | Promise<void>;
  /** 上报进行中（禁用重复点击）。 */
  submitting?: boolean;
  /** 上报失败的中文原因。 */
  submitError?: string | null;
  /** 上报成功后的曝光词数（存在即展示完成态）。 */
  finishedCount?: number | null;
  /** 完成态下的次操作：返回列表 / 重新开始。 */
  onRestart?: () => void;
  /** 完成态下的次操作：去练这些词。 */
  onPracticeWords?: (wordIds: number[]) => void;
};

/** 骨架屏占位行宽（模拟段落排版，避免加载时页面跳动）。 */
const SKELETON_LINES = ["100%", "96%", "88%", "100%", "72%", "94%", "60%"];

function HighlightedParagraph({
  text,
  targets,
  paragraphIndex,
  activeKey,
  onPick,
}: {
  text: string;
  targets: string[];
  paragraphIndex: number;
  activeKey: string | null;
  onPick: (key: string, token: HighlightToken) => void;
}) {
  const tokens = useMemo(() => tokenizeEssayWithHighlights(text, targets), [text, targets]);
  return (
    <p
      className="text-[17px] leading-[1.85]"
      style={{ color: "var(--text-primary)" }}
    >
      {tokens.map((t, i) => {
        if (!t.hit) return <span key={i}>{t.text}</span>;
        const key = `${paragraphIndex}-${i}-${t.word ?? t.text}`;
        const active = activeKey === key;
        return (
          <button
            key={i}
            type="button"
            onClick={() => onPick(key, t)}
            title="点击查看释义与发音"
            className="mx-0.5 rounded-md px-1 font-semibold underline decoration-dotted underline-offset-4 transition-colors"
            style={{
              backgroundColor: active ? "var(--brand-primary)" : "var(--brand-soft)",
              color: active ? "#ffffff" : "var(--brand-primary-hover)",
              textDecorationColor: "var(--brand-primary)",
            }}
          >
            {t.text}
          </button>
        );
      })}
    </p>
  );
}

/** 预生成骨架屏：标题 + 段落占位，保持首屏排版稳定。 */
function ReadingSkeleton() {
  return (
    <section className="surface-card p-6" aria-busy="true" aria-live="polite">
      <div className="mb-5 flex items-center gap-2">
        <Loader2 className="h-4 w-4 animate-spin" style={{ color: "var(--brand-primary)" }} />
        <span className="text-sm font-semibold" style={{ color: "var(--text-secondary)" }}>
          正在为你准备这篇短文…
        </span>
      </div>
      <div
        className="mb-4 h-6 w-2/3 animate-pulse rounded-full"
        style={{ backgroundColor: "var(--surface-subtle)" }}
      />
      <div className="space-y-2.5">
        {SKELETON_LINES.map((w, i) => (
          <div
            key={i}
            className="h-4 animate-pulse rounded-full"
            style={{ width: w, backgroundColor: "var(--surface-subtle)" }}
          />
        ))}
      </div>
    </section>
  );
}

/** 预生成失败：中文错误态 + 重试按钮。 */
function ReadingError({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <section
      className="surface-card flex flex-col items-center gap-3 p-8 text-center"
      role="alert"
    >
      <span
        className="flex h-12 w-12 items-center justify-center rounded-2xl"
        style={{ backgroundColor: "#fef2f2", color: "var(--accent-danger)" }}
      >
        <AlertTriangle className="h-6 w-6" />
      </span>
      <p className="text-base font-bold" style={{ color: "var(--text-primary)" }}>
        短文生成失败
      </p>
      <p className="max-w-md text-sm leading-relaxed" style={{ color: "var(--text-secondary)" }}>
        {message || "网络或模型服务暂时不可用，请稍后重试。"}
      </p>
      {onRetry ? (
        <button
          type="button"
          onClick={onRetry}
          className="btn-brand inline-flex items-center justify-center gap-1.5 px-5 py-2.5 text-sm"
        >
          <RefreshCw className="h-4 w-4" />
          重新生成
        </button>
      ) : null}
    </section>
  );
}

export default function ReadingStage({
  essay,
  loading = false,
  error = null,
  onRetry,
  onFinish,
  submitting = false,
  submitError = null,
  finishedCount = null,
  onRestart,
  onPracticeWords,
}: ReadingStageProps) {
  const [active, setActive] = useState<{ key: string; token: HighlightToken } | null>(null);
  const [activeEssayId, setActiveEssayId] = useState<number | undefined>(essay?.id);
  const [busy, setBusy] = useState(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const content = essay?.content ?? "";
  const targets = useMemo(() => essay?.targetWords ?? [], [essay?.targetWords]);
  const details = essay?.wordDetails ?? {};
  const paragraphs = useMemo(() => splitParagraphs(content), [content]);
  const tokens = useMemo(
    () => tokenizeEssayWithHighlights(content, targets),
    [content, targets],
  );
  const hitWords = useMemo(() => collectHitWords(tokens), [tokens]);
  // 切换短文时重置选中态，避免沿用上一篇的释义卡片（渲染期同步，无需 effect）。
  const essayId = essay?.id;
  if (activeEssayId !== essayId) {
    setActiveEssayId(essayId);
    setActive(null);
  }
  const activeKey = active?.key ?? null;
  const activeToken = active?.token;
  const activeDetail = lookupWordDetail(details, activeToken?.word);

  const handlePick = useCallback((key: string, token: HighlightToken) => {
    setActive((prev) => (prev?.key === key ? null : { key, token }));
    playWordSound(token.text);
  }, []);

  const handleFinish = useCallback(async () => {
    if (!essay || busy || submitting) return;
    setBusy(true);
    try {
      await onFinish?.(essay);
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  }, [essay, busy, submitting, onFinish]);

  // ── 预生成中：骨架屏 ────────────────────────────────────────
  if (loading) return <ReadingSkeleton />;

  // ── 预生成失败：中文错误态 + 重试 ───────────────────────────
  if (error) return <ReadingError message={error} onRetry={onRetry} />;

  // ── 无数据（未开始预生成）──────────────────────────────────
  if (!essay) {
    return (
      <section className="surface-card flex flex-col items-center gap-3 p-8 text-center">
        <span
          className="flex h-12 w-12 items-center justify-center rounded-2xl"
          style={{ backgroundColor: "var(--brand-soft)", color: "var(--brand-primary-hover)" }}
        >
          <BookOpenText className="h-6 w-6" />
        </span>
        <p className="text-base font-bold" style={{ color: "var(--text-primary)" }}>
          还没有可读的短文
        </p>
        <p className="max-w-md text-sm" style={{ color: "var(--text-secondary)" }}>
          点击下方按钮，用本组单词生成一篇英语小故事。
        </p>
        {onRetry ? (
          <button
            type="button"
            onClick={onRetry}
            className="btn-brand inline-flex items-center justify-center gap-1.5 px-5 py-2.5 text-sm"
          >
            <Sparkles className="h-4 w-4" />
            生成短文
          </button>
        ) : null}
      </section>
    );
  }

  // ── 完成态：曝光上报成功 ────────────────────────────────────
  if (finishedCount !== null) {
    return (
      <section className="surface-card flex flex-col items-center gap-3 p-8 text-center">
        <span
          className="flex h-14 w-14 items-center justify-center rounded-2xl"
          style={{ backgroundColor: "var(--brand-soft)", color: "var(--brand-primary-hover)" }}
        >
          <CheckCircle2 className="h-7 w-7" />
        </span>
        <h3 className="text-xl font-bold" style={{ color: "var(--text-primary)" }}>
          读完啦，真棒！
        </h3>
        <p className="text-sm" style={{ color: "var(--text-secondary)" }}>
          这篇《{essay.title}》让你在语境中接触了{" "}
          <b className="tabular-nums" style={{ color: "var(--brand-primary-hover)" }}>
            {finishedCount}
          </b>{" "}
          个词库单词。
        </p>
        <div className="mt-2 flex flex-wrap items-center justify-center gap-3">
          {onRestart ? (
            <button
              type="button"
              onClick={onRestart}
              className="inline-flex items-center justify-center gap-1.5 rounded-[var(--radius-control)] border px-5 py-2.5 text-sm font-semibold transition-colors"
              style={{
                borderColor: "var(--border-subtle)",
                color: "var(--text-primary)",
                backgroundColor: "var(--surface-card)",
              }}
            >
              返回列表
            </button>
          ) : null}
          {essay.wordIds && essay.wordIds.length > 0 && onPracticeWords ? (
            <button
              type="button"
              onClick={() => onPracticeWords(essay.wordIds ?? [])}
              className="btn-brand inline-flex items-center justify-center gap-1.5 px-5 py-2.5 text-sm"
            >
              练这些词（{essay.wordIds.length}）
            </button>
          ) : null}
        </div>
      </section>
    );
  }

  return (
    <section className="surface-card p-6">
      {/* 标题区 */}
      <header className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3
            className="text-xl font-bold leading-snug"
            style={{ color: "var(--text-primary)" }}
          >
            {essay.title}
          </h3>
          <p className="mt-1 text-xs" style={{ color: "var(--text-secondary)" }}>
            点击文中的浅翠绿单词查看释义与发音 · 共{" "}
            <span className="tabular-nums">{targets.length}</span> 个目标词
          </p>
        </div>
        {essay.source === "fallback" ? (
          <span
            className="shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold"
            style={{ backgroundColor: "var(--surface-subtle)", color: "var(--text-secondary)" }}
          >
            本地生成
          </span>
        ) : (
          <span
            className="inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold"
            style={{ backgroundColor: "var(--brand-soft)", color: "var(--brand-primary-hover)" }}
          >
            <Sparkles className="h-3.5 w-3.5" />
            AI 写作
          </span>
        )}
      </header>

      {/* 正文：17px / 1.85 行高，浅翠绿高亮目标词 */}
      <div className="space-y-4">
        {paragraphs.map((p, i) => (
          <HighlightedParagraph
            key={i}
            text={p}
            targets={targets}
            paragraphIndex={i}
            activeKey={activeKey}
            onPick={handlePick}
          />
        ))}
      </div>

      {/* 点击高亮词弹出的释义 / 音标 / 发音卡片 */}
      {activeToken ? (
        <div
          className="mt-5 rounded-[var(--radius-card)] border p-4"
          style={{
            borderColor: "var(--brand-primary)",
            backgroundColor: "var(--brand-soft)",
          }}
        >
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-base font-bold" style={{ color: "var(--text-primary)" }}>
                {activeToken.word ?? activeToken.text}
              </p>
              <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
                {activeDetail?.phonetic ? (
                  <span className="text-sm" style={{ color: "var(--text-secondary)" }}>
                    {activeDetail.phonetic}
                  </span>
                ) : null}
                {activeDetail?.pos ? (
                  <span
                    className="rounded-full px-2 py-0.5 text-xs font-semibold"
                    style={{
                      backgroundColor: "var(--surface-card)",
                      color: "var(--brand-primary-hover)",
                    }}
                  >
                    {activeDetail.pos}
                  </span>
                ) : null}
              </div>
            </div>
            <button
              type="button"
              onClick={() => playWordSound(activeToken.text)}
              aria-label={`播放 ${activeToken.text} 的发音`}
              title="播放发音"
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-colors"
              style={{
                backgroundColor: "var(--surface-card)",
                color: "var(--brand-primary-hover)",
              }}
            >
              <Volume2 className="h-[18px] w-[18px]" />
            </button>
          </div>
          <p className="mt-2 text-sm leading-relaxed" style={{ color: "var(--text-primary)" }}>
            {activeDetail?.definition ?? "（该词不在当前词库中）"}
          </p>
        </div>
      ) : null}

      {/* 本组目标词胶囊 */}
      {targets.length > 0 ? (
        <div className="mt-5 flex flex-wrap gap-2">
          {targets.map((w) => (
            <span
              key={w}
              className="rounded-full px-3 py-1 text-xs font-semibold"
              style={{
                backgroundColor: hitWords.includes(w.toLowerCase())
                  ? "var(--brand-soft)"
                  : "var(--surface-subtle)",
                color: hitWords.includes(w.toLowerCase())
                  ? "var(--brand-primary-hover)"
                  : "var(--text-secondary)",
              }}
            >
              {w}
            </span>
          ))}
        </div>
      ) : null}

      {/* 上报失败：中文错误态 */}
      {submitError ? (
        <p
          className="mt-4 flex items-center gap-1.5 text-sm"
          style={{ color: "var(--accent-danger)" }}
          role="alert"
        >
          <AlertTriangle className="h-4 w-4" />
          曝光上报失败：{submitError}
        </p>
      ) : null}

      {/* 主 CTA：完成本组学习（上报阅读曝光） */}
      <button
        type="button"
        onClick={() => void handleFinish()}
        disabled={busy || submitting}
        className="btn-brand mt-5 inline-flex w-full items-center justify-center gap-2 px-5 py-3 text-base"
      >
        {busy || submitting ? (
          <Loader2 className="h-5 w-5 animate-spin" />
        ) : (
          <BookOpenText className="h-5 w-5" />
        )}
        完成本组学习
      </button>
    </section>
  );
}
