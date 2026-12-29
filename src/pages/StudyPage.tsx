import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { trpc } from "@/providers/trpc";
import {
  CheckCircle2,
  Keyboard,
  Loader2,
  PartyPopper,
  Play,
  RotateCcw,
  Sparkles,
  Upload,
} from "lucide-react";
import PreviewCard, { type PreviewWord } from "@/components/study/PreviewCard";
import QuizStage, { type QuizQuestion, type QuizWord } from "@/components/study/QuizStage";
import ReadingStage, { type ReadingEssay } from "@/components/study/ReadingStage";
import type { WordDetailMap } from "@/components/study/highlight";
import { getLevel, LEVELS, levelPrompt, setLevel, type LevelId } from "@/lib/settings";

/** 整组学习六阶段状态机：初识 → 测验 → 错题强化 → 高亮阅读 → 战报。 */
type StudyStage = "setup" | "preview" | "quiz" | "mistake_drill" | "reading" | "summary";

/** 本组可选词数（不折行胶囊）。 */
const SIZE_OPTIONS = [10, 15, 20] as const;
type GroupSize = (typeof SIZE_OPTIONS)[number];

/** 初识阶段展示的单词（quiz.startSession 返回结构 + 语境例句）。 */
type SessionWord = PreviewWord & {
  exampleSentence?: string | null;
  sourceUrl?: string | null;
};

type QuizItem = { word: QuizWord; q: QuizQuestion };

/** 战报数据：测验 + 错题强化 + 阅读曝光。 */
type Report = {
  correct: number;
  wrong: number;
  variantCorrect: number;
  mastered: number;
  readWords: number;
};

const EMPTY_REPORT: Report = {
  correct: 0,
  wrong: 0,
  variantCorrect: 0,
  mastered: 0,
  readWords: 0,
};

/** 预生成短文的错误文案（中文、可操作）。 */
function essayErrorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message.trim() : "";
  return raw || "短文生成失败，请重试。";
}

export default function StudyPage({
  practiceRequest,
  onPracticeConsumed,
  onNavigateToImport,
}: {
  practiceRequest?: { wordIds: number[] } | null;
  onPracticeConsumed?: () => void;
  /** 空词库时跳转到「词库管理 → 批量导入」。 */
  onNavigateToImport?: () => void;
}) {
  const [stage, setStage] = useState<StudyStage>("setup");
  const [size, setSize] = useState<GroupSize>(15);
  const [level, setLevelState] = useState<LevelId>(getLevel());

  const [session, setSession] = useState<SessionWord[]>([]);
  const [previewIdx, setPreviewIdx] = useState(0);
  const [items, setItems] = useState<QuizItem[]>([]);
  const [quizLoading, setQuizLoading] = useState(false);
  const [quizError, setQuizError] = useState<string | null>(null);
  const [report, setReport] = useState<Report>(EMPTY_REPORT);

  const [essay, setEssay] = useState<ReadingEssay | null>(null);
  const [essayLoading, setEssayLoading] = useState(false);
  const [essayError, setEssayError] = useState<string | null>(null);
  const [marking, setMarking] = useState(false);
  const [markError, setMarkError] = useState<string | null>(null);

  const utils = trpc.useUtils();
  const statsQuery = trpc.words.stats.useQuery();
  const startSession = trpc.quiz.startSession.useMutation();
  const generateEssay = trpc.essays.generate.useMutation();
  const markRead = trpc.essays.markRead.useMutation();
  const setStatus = trpc.words.setStatus.useMutation({
    onSuccess: () => {
      void utils.words.stats.invalidate();
      void utils.words.list.invalidate();
    },
  });

  /** 预生成请求标识：切换本组/重试时递增，丢弃在途过期响应。 */
  const essayReqRef = useRef(0);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const due = statsQuery.data?.dueNow ?? 0;
  const total = statsQuery.data?.total ?? 0;
  const mastered = statsQuery.data?.mastered ?? 0;
  const practiced = statsQuery.data?.practicedToday ?? 0;
  const emptyLibrary = Boolean(statsQuery.data) && total === 0;
  const nothingDue = Boolean(statsQuery.data) && total > 0 && due === 0;
  const groupSize = Math.min(size, Math.max(due, 1));

  /** 后台预生成短文：锁定本组未斩 wordIds，失败时保留中文错误态供重试。 */
  const pregenerateEssay = useCallback(
    async (wordIds: number[]) => {
      const reqId = ++essayReqRef.current;
      setEssay(null);
      setEssayError(null);
      if (wordIds.length === 0) {
        setEssayLoading(false);
        return;
      }
      setEssayLoading(true);
      try {
        const res = await generateEssay.mutateAsync({
          count: Math.min(Math.max(wordIds.length, 5), 40),
          wordIds,
          level: levelPrompt(level),
        });
        if (!mountedRef.current || reqId !== essayReqRef.current) return;
        const details: WordDetailMap = {};
        for (const d of res.targetWordDetails ?? []) {
          details[d.word.toLowerCase()] = {
            pos: d.pos || undefined,
            definition: d.definition,
            phonetic: d.phonetic || undefined,
          };
        }
        setEssay({
          id: res.id,
          title: res.title,
          content: res.content,
          targetWords: res.targetWords,
          source: res.source,
          wordDetails: details,
          wordIds: (res.targetWordDetails ?? []).map((d) => d.id),
        });
      } catch (err) {
        if (!mountedRef.current || reqId !== essayReqRef.current) return;
        setEssayError(essayErrorMessage(err));
      } finally {
        if (mountedRef.current && reqId === essayReqRef.current) setEssayLoading(false);
      }
    },
    [generateEssay, level],
  );

  /** 开始一组：拉取到期单词 → 进入初识阶段。 */
  const begin = useCallback(
    async (opts?: { wordIds?: number[] }) => {
      setReport(EMPTY_REPORT);
      setPreviewIdx(0);
      setItems([]);
      setQuizError(null);
      setQuizLoading(false);
      setEssay(null);
      setEssayError(null);
      setEssayLoading(false);
      setMarkError(null);
      essayReqRef.current += 1;
      try {
        const res = await startSession.mutateAsync({
          count: size,
          mode: "due",
          wordIds: opts?.wordIds,
          level: levelPrompt(level),
        });
        if (!mountedRef.current) return;
        const words = res.words as SessionWord[];
        setSession(words);
        setStage(words.length > 0 ? "preview" : "setup");
      } catch {
        // 错误文案由 startSession.error 呈现，停留在 setup 阶段。
        setStage("setup");
      }
    },
    [size, level, startSession],
  );

  // 阅读页交回一批词：直接开一组
  useEffect(() => {
    if (practiceRequest && practiceRequest.wordIds.length > 0) {
      onPracticeConsumed?.();
      const timer = setTimeout(() => void begin({ wordIds: practiceRequest.wordIds }), 0);
      return () => clearTimeout(timer);
    }
  }, [practiceRequest, onPracticeConsumed, begin]);

  /** 初识阶段：斩掉一个词（本组内移除，不再进入测验）。 */
  const handleMaster = useCallback(
    async (word: PreviewWord) => {
      try {
        await setStatus.mutateAsync({ id: word.id, status: "mastered" });
        setSession((prev) => prev.filter((w) => w.id !== word.id));
        setReport((r) => ({ ...r, mastered: r.mastered + 1 }));
      } catch {
        // 标熟失败：保留该词在本组，用户可继续初识。
      }
    },
    [setStatus],
  );

  /** 进入测验：锁定未斩 wordIds，后台预调 essays.generate。 */
  const enterQuiz = useCallback(async () => {
    const wordIds = session.map((w) => w.id);
    setStage("quiz");
    setQuizError(null);
    setQuizLoading(true);
    void pregenerateEssay(wordIds);
    try {
      const flat: QuizItem[] = [];
      for (const w of session) {
        const qs = await utils.quiz.forWord.fetch({ wordId: w.id });
        for (const q of qs.slice(0, 2)) {
          flat.push({
            word: { id: w.id, word: w.word, pos: w.pos ?? null, definition: w.definition },
            q: q as QuizQuestion,
          });
        }
      }
      if (!mountedRef.current) return;
      setItems(flat);
      if (flat.length === 0) setQuizError("本组题目生成失败，请重试。");
    } catch (err) {
      if (!mountedRef.current) return;
      setItems([]);
      const raw = err instanceof Error ? err.message.trim() : "";
      setQuizError(raw ? `题目加载失败：${raw}` : "题目加载失败，请重试。");
    } finally {
      if (mountedRef.current) setQuizLoading(false);
    }
  }, [session, pregenerateEssay, utils.quiz.forWord]);

  /** 初识阶段：下一个词；本组初识完毕即进入测验并后台预生成短文。 */
  const handlePreviewNext = useCallback(() => {
    if (previewIdx + 1 < session.length) {
      setPreviewIdx(previewIdx + 1);
      return;
    }
    void enterQuiz();
  }, [previewIdx, session.length, enterQuiz]);

  /**
   * 测验通关：QuizStage 内部已含「错题变式强化」轮，
   * 因此通关即视为错题强化完成，直接无缝接入高亮阅读。
   */
  const handleQuizFinish = useCallback(
    (summary: { correct: number; wrong: number; variantCorrect: number }) => {
      setReport((r) => ({
        ...r,
        correct: summary.correct,
        wrong: summary.wrong,
        variantCorrect: summary.variantCorrect,
      }));
      setStage("reading");
    },
    [],
  );

  /** 阅读完成：上报曝光 → 战报。 */
  const handleReadingFinish = useCallback(
    async (finished: ReadingEssay) => {
      setMarkError(null);
      setMarking(true);
      try {
        const res = await markRead.mutateAsync({ id: finished.id });
        if (!mountedRef.current) return;
        setReport((r) => ({ ...r, readWords: res.touched }));
        setStage("summary");
      } catch (err) {
        if (!mountedRef.current) return;
        setMarkError(essayErrorMessage(err));
      } finally {
        if (mountedRef.current) setMarking(false);
      }
    },
    [markRead],
  );

  /** 再来一组：回到 setup 重新选词数。 */
  const restart = useCallback(() => {
    essayReqRef.current += 1;
    setSession([]);
    setItems([]);
    setQuizError(null);
    setQuizLoading(false);
    setEssay(null);
    setEssayError(null);
    setEssayLoading(false);
    setMarkError(null);
    setReport(EMPTY_REPORT);
    setPreviewIdx(0);
    setStage("setup");
  }, []);

  const previewWord = session[previewIdx];
  /** 本组未斩 wordIds：短文预生成与重试都锁定这一批词。 */
  const groupWordIds = useMemo(() => session.map((w) => w.id), [session]);

  // ── ① setup：到期摘要 + 词数胶囊 + 主 CTA ────────────────────
  if (stage === "setup") {
    return (
      <div className="mx-auto flex w-full max-w-2xl flex-col items-center">
        <div className="surface-card w-full p-6">
          <div className="mb-5 flex items-center gap-3">
            <span
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl"
              style={{ backgroundColor: "var(--brand-soft)", color: "var(--brand-primary-hover)" }}
            >
              <Sparkles className="h-6 w-6" />
            </span>
            <div className="min-w-0">
              <h2 className="text-xl font-bold leading-tight" style={{ color: "var(--text-primary)" }}>
                开始今日学习
              </h2>
              <p className="mt-0.5 text-sm" style={{ color: "var(--text-secondary)" }}>
                初识 → 测验 → 错题强化 → 高亮阅读，一组词走完整个闭环。
              </p>
            </div>
          </div>

          {/* 到期摘要 */}
          <div className="mb-5 grid grid-cols-3 gap-3">
            <div className="surface-subtle flex flex-col gap-1 p-3">
              <span className="text-xs" style={{ color: "var(--text-secondary)" }}>
                今日到期
              </span>
              <span
                className="tabular-nums text-2xl font-bold leading-none"
                style={{ color: "var(--brand-primary-hover)" }}
              >
                {statsQuery.data ? due : "…"}
              </span>
            </div>
            <div className="surface-subtle flex flex-col gap-1 p-3">
              <span className="text-xs" style={{ color: "var(--text-secondary)" }}>
                今日已练
              </span>
              <span
                className="tabular-nums text-2xl font-bold leading-none"
                style={{ color: "var(--text-primary)" }}
              >
                {statsQuery.data ? practiced : "…"}
              </span>
            </div>
            <div className="surface-subtle flex flex-col gap-1 p-3">
              <span className="text-xs" style={{ color: "var(--text-secondary)" }}>
                已斩
              </span>
              <span
                className="tabular-nums text-2xl font-bold leading-none"
                style={{ color: "var(--accent-amber)" }}
              >
                {statsQuery.data ? mastered : "…"}
              </span>
            </div>
          </div>

          {/* 空词库：一键跳批量导入 */}
          {emptyLibrary ? (
            <div
              className="surface-subtle flex flex-col items-start gap-3 p-4"
              role="status"
            >
              <p className="text-sm font-semibold" style={{ color: "var(--text-primary)" }}>
                词库还是空的
              </p>
              <p className="text-sm" style={{ color: "var(--text-secondary)" }}>
                先导入一批单词，才能开始今天的学习。
              </p>
              <button
                type="button"
                onClick={() => onNavigateToImport?.()}
                className="btn-brand inline-flex items-center justify-center gap-1.5 px-5 py-2.5 text-sm"
              >
                <Upload className="h-4 w-4" />
                去批量导入
              </button>
            </div>
          ) : (
            <>
              {/* 词数胶囊：不折行 */}
              <div className="mb-4 flex flex-wrap items-center gap-2">
                <span className="text-xs font-semibold" style={{ color: "var(--text-secondary)" }}>
                  本组词数
                </span>
                <div className="segmented" role="group" aria-label="本组词数">
                  {SIZE_OPTIONS.map((n) => (
                    <button
                      key={n}
                      type="button"
                      aria-pressed={size === n}
                      data-active={size === n}
                      onClick={() => setSize(n)}
                      className="segmented-item whitespace-nowrap tabular-nums"
                    >
                      {n} 词
                    </button>
                  ))}
                </div>
              </div>

              {/* 难度：单行紧凑 */}
              <div className="mb-5 flex flex-wrap items-center gap-2">
                <span className="text-xs font-semibold" style={{ color: "var(--text-secondary)" }}>
                  难度
                </span>
                <div className="segmented" role="group" aria-label="难度">
                  {LEVELS.map((l) => (
                    <button
                      key={l.id}
                      type="button"
                      aria-pressed={level === l.id}
                      data-active={level === l.id}
                      onClick={() => {
                        setLevelState(l.id);
                        setLevel(l.id);
                      }}
                      className="segmented-item whitespace-nowrap"
                    >
                      {l.label}
                    </button>
                  ))}
                </div>
              </div>

              {nothingDue ? (
                <div className="surface-subtle flex flex-col items-start gap-2 p-4">
                  <p className="text-sm font-semibold" style={{ color: "var(--text-primary)" }}>
                    今天没有到期单词
                  </p>
                  <p className="text-sm" style={{ color: "var(--text-secondary)" }}>
                    按遗忘曲线，下一批单词还没到复习时间，明天再来吧。
                  </p>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => void begin()}
                  disabled={startSession.isPending || !statsQuery.data}
                  className="btn-brand inline-flex w-full items-center justify-center gap-2 px-6 py-3.5 text-base"
                >
                  {startSession.isPending ? (
                    <Loader2 className="h-5 w-5 animate-spin" />
                  ) : (
                    <Play className="h-5 w-5" />
                  )}
                  {startSession.isPending
                    ? "正在准备本组单词…"
                    : `开始学习（${groupSize} 词）`}
                </button>
              )}

              {startSession.isError ? (
                <p
                  className="mt-3 flex items-center gap-1.5 text-sm"
                  style={{ color: "var(--accent-danger)" }}
                  role="alert"
                >
                  <RotateCcw className="h-4 w-4" />
                  取词失败，请重试：{startSession.error.message}
                </p>
              ) : null}

              <p
                className="mt-4 flex items-center gap-1.5 text-xs"
                style={{ color: "var(--text-secondary)" }}
              >
                <Keyboard className="h-3.5 w-3.5" />
                初识 Enter 下一个 / S 斩词，测验 1-4 作答
              </p>
            </>
          )}
        </div>
      </div>
    );
  }

  // ── ② preview：初识本组单词 ─────────────────────────────────
  if (stage === "preview") {
    if (!previewWord) {
      return (
        <div className="mx-auto flex w-full max-w-2xl flex-col items-center gap-3 py-16 text-center">
          <Loader2 className="h-8 w-8 animate-spin" style={{ color: "var(--brand-primary)" }} />
          <p className="text-sm" style={{ color: "var(--text-secondary)" }}>
            正在准备本组单词…
          </p>
        </div>
      );
    }
    return (
      <PreviewCard
        word={previewWord}
        index={previewIdx + 1}
        total={session.length}
        onNext={handlePreviewNext}
        onMaster={handleMaster}
        onAllMastered={() => void enterQuiz()}
        mastering={setStatus.isPending}
      />
    );
  }

  // ── ③ quiz：首轮测验（后台预生成短文）───────────────────────
  if (stage === "quiz") {
    if (items.length === 0) {
      if (quizError && !quizLoading) {
        return (
          <div className="mx-auto flex w-full max-w-2xl flex-col items-center gap-3 py-16 text-center">
            <p className="text-sm" style={{ color: "var(--accent-danger)" }} role="alert">
              {quizError}
            </p>
            <button
              type="button"
              onClick={() => void enterQuiz()}
              className="btn-brand inline-flex items-center justify-center gap-1.5 px-5 py-2.5 text-sm"
            >
              <RotateCcw className="h-4 w-4" />
              重试
            </button>
          </div>
        );
      }
      return (
        <div className="mx-auto flex w-full max-w-2xl flex-col items-center gap-3 py-16 text-center">
          <Loader2 className="h-8 w-8 animate-spin" style={{ color: "var(--brand-primary)" }} />
          <p className="text-sm" style={{ color: "var(--text-secondary)" }}>
            正在加载本组题目…
          </p>
        </div>
      );
    }
    return (
      <QuizStage
        items={items}
        level={levelPrompt(level)}
        onFinish={handleQuizFinish}
      />
    );
  }

  // ── ④ mistake_drill / ⑤ reading：错题强化由 QuizStage 变式轮承担，
  //     通关后无缝接入高亮短文阅读 ─────────────────────────────
  if (stage === "mistake_drill" || stage === "reading") {
    return (
      <ReadingStage
        essay={essay}
        loading={essayLoading}
        error={essayError}
        onRetry={() => void pregenerateEssay(groupWordIds)}
        onFinish={handleReadingFinish}
        submitting={marking}
        submitError={markError}
      />
    );
  }

  // ── ⑥ summary：学习战报 ─────────────────────────────────────
  const answered = report.correct + report.wrong;
  const accuracy = answered ? Math.round((report.correct / answered) * 100) : 0;
  const metrics: { label: string; value: string; color: string }[] = [
    { label: "正确率", value: `${accuracy}%`, color: "var(--brand-primary-hover)" },
    { label: "答题数", value: String(answered), color: "var(--text-primary)" },
    { label: "错题强化", value: String(report.variantCorrect), color: "var(--brand-primary-hover)" },
    { label: "斩掉单词", value: String(report.mastered), color: "var(--accent-amber)" },
    { label: "阅读曝光", value: String(report.readWords), color: "var(--brand-primary-hover)" },
  ];

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col items-center">
      <div className="surface-card w-full p-6">
        <div className="mb-5 flex items-center gap-3">
          <span
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl"
            style={{ backgroundColor: "var(--brand-soft)", color: "var(--brand-primary-hover)" }}
          >
            <PartyPopper className="h-6 w-6" />
          </span>
          <div className="min-w-0">
            <h2 className="text-xl font-bold leading-tight" style={{ color: "var(--text-primary)" }}>
              本组学习完成！
            </h2>
            <p className="mt-0.5 text-sm" style={{ color: "var(--text-secondary)" }}>
              这一组词已经走完初识、测验、错题强化与高亮阅读。
            </p>
          </div>
        </div>

        <div className="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-3">
          {metrics.map((m) => (
            <div key={m.label} className="surface-subtle flex flex-col gap-1 p-3">
              <span className="text-xs" style={{ color: "var(--text-secondary)" }}>
                {m.label}
              </span>
              <span
                className="tabular-nums text-2xl font-bold leading-none"
                style={{ color: m.color }}
              >
                {m.value}
              </span>
            </div>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={restart}
            className="btn-brand inline-flex flex-1 items-center justify-center gap-1.5 px-5 py-3 text-sm"
          >
            <RotateCcw className="h-4 w-4" />
            再来一组
          </button>
          {onNavigateToImport ? (
            <button
              type="button"
              onClick={() => onNavigateToImport()}
              className="inline-flex items-center justify-center gap-1.5 rounded-[var(--radius-control)] border px-4 py-3 text-sm font-semibold transition-colors"
              style={{
                borderColor: "var(--border-subtle)",
                color: "var(--text-primary)",
                backgroundColor: "var(--surface-card)",
              }}
            >
              <Upload className="h-4 w-4" />
              去导入新词
            </button>
          ) : null}
        </div>

        <p
          className="mt-4 flex items-center gap-1.5 text-xs"
          style={{ color: "var(--text-secondary)" }}
        >
          <CheckCircle2 className="h-3.5 w-3.5" />
          <span className="tabular-nums">
            已斩 {report.mastered} 词 · 阅读曝光 {report.readWords} 词
          </span>
        </p>
      </div>
    </div>
  );
}

