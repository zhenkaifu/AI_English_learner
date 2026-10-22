import { useCallback, useEffect, useRef, useState } from "react";
import { trpc } from "@/providers/trpc";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Badge } from "@/components/ui/badge";
import Heatmap from "@/components/Heatmap";
import {
  Loader2,
  Sparkles,
  CheckCircle2,
  XCircle,
  ChevronRight,
  PartyPopper,
  Zap,
  Volume2,
  Flame,
  RotateCcw,
  Keyboard,
} from "lucide-react";
import { playSentenceSound, playWordSound } from "@/lib/speech";
import { getLevel, LEVELS, levelPrompt, setLevel, type LevelId } from "@/lib/settings";

type SessionWord = { id: number; word: string; pos: string; definition: string };

type QuizItem = {
  id: number;
  type: "cloze" | "word2def" | "def2word";
  prompt: string;
  options: string[];
  answerIndex: number;
  explanation: string;
  source: "ai" | "fallback";
};

type FlatItem = { word: SessionWord; q: QuizItem; retried?: boolean };

const TYPE_LABEL: Record<QuizItem["type"], string> = {
  cloze: "选词填空",
  word2def: "看词选义",
  def2word: "看义选词",
};

export default function StudyPage({
  practiceRequest,
  onPracticeConsumed,
}: {
  practiceRequest?: { wordIds: number[] } | null;
  onPracticeConsumed?: () => void;
}) {
  const [size, setSize] = useState(20);
  const [mode, setMode] = useState<"due" | "mistakes">("due");
  const [level, setLevelState] = useState<LevelId>(getLevel());
  const [session, setSession] = useState<SessionWord[] | null>(null);
  const [queue, setQueue] = useState<FlatItem[]>([]);
  const [idx, setIdx] = useState(0);
  const [picked, setPicked] = useState<number | null>(null);
  const [stats, setStats] = useState({ correct: 0, wrong: 0, mastered: 0 });
  const [loadingQ, setLoadingQ] = useState(false);
  const [done, setDone] = useState(false);

  const utils = trpc.useUtils();
  const statsQuery = trpc.words.stats.useQuery();
  const activityQuery = trpc.words.activity.useQuery({ days: 119 });
  const startSession = trpc.quiz.startSession.useMutation();
  const record = trpc.quiz.recordResult.useMutation({
    onSuccess: () => {
      utils.words.stats.invalidate();
      utils.words.activity.invalidate();
    },
  });
  const setStatus = trpc.words.setStatus.useMutation({
    onSuccess: () => {
      utils.words.stats.invalidate();
      utils.words.list.invalidate();
    },
  });

  // Start a session: fetch words, then load each word's questions
  const begin = useCallback(
    async (opts?: { wordIds?: number[] }) => {
      setDone(false);
      setStats({ correct: 0, wrong: 0, mastered: 0 });
      setIdx(0);
      setPicked(null);
      const res = await startSession.mutateAsync({
        size,
        mode,
        wordIds: opts?.wordIds,
        level: levelPrompt(level),
      });
      setSession(res.words);
      setLoadingQ(true);
      try {
        const flat: FlatItem[] = [];
        for (const w of res.words) {
          const qs = await utils.quiz.forWord.fetch({ wordId: w.id });
          for (const q of qs.slice(0, 2)) flat.push({ word: w, q: q as QuizItem });
        }
        setQueue(flat);
      } finally {
        setLoadingQ(false);
      }
    },
    [size, mode, level, startSession, utils.quiz.forWord],
  );

  // Reading page handed us a set of words to practise
  useEffect(() => {
    if (practiceRequest && practiceRequest.wordIds.length > 0) {
      onPracticeConsumed?.();
      void begin({ wordIds: practiceRequest.wordIds });
    }
  }, [practiceRequest, onPracticeConsumed, begin]);

  const current: FlatItem | undefined = queue[idx];
  const progress = queue.length ? Math.round((idx / queue.length) * 100) : 0;

  function pick(i: number) {
    if (picked !== null || !current) return;
    setPicked(i);
    const correct = i === current.q.answerIndex;
    record.mutate({ wordId: current.word.id, correct });
    setStats((s) => ({
      ...s,
      correct: s.correct + (correct ? 1 : 0),
      wrong: s.wrong + (correct ? 0 : 1),
    }));
    // 答错的题在本组末尾重出一次，加深印象
    if (!correct && !current.retried) {
      setQueue((q) => [...q, { ...current, retried: true }]);
    }
  }

  const next = useCallback(() => {
    setPicked(null);
    if (idx + 1 >= queue.length) setDone(true);
    else setIdx(idx + 1);
  }, [idx, queue.length]);

  function masterCurrentWord() {
    if (!current) return;
    const wid = current.word.id;
    setStatus.mutate({ id: wid, status: "mastered" });
    setStats((s) => ({ ...s, mastered: s.mastered + 1 }));
    // drop remaining queue items for this word
    const rest = queue.filter((it, i) => i <= idx || it.word.id !== wid);
    setQueue(rest);
    setPicked(null);
    if (idx + 1 >= rest.length) setDone(true);
    else setIdx(idx + 1);
  }

  // ── Keyboard shortcuts: 1-4 / A-D to answer, Enter for next ──
  const stateRef = useRef({ picked, queueLen: queue.length, session, done, loadingQ });
  stateRef.current = { picked, queueLen: queue.length, session, done, loadingQ };
  const pickRef = useRef(pick);
  pickRef.current = pick;
  const nextRef = useRef(next);
  nextRef.current = next;

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const s = stateRef.current;
      if (!s.session || s.done || s.loadingQ || s.queueLen === 0) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;

      if (s.picked === null) {
        const num = ["1", "2", "3", "4"].indexOf(e.key);
        const alpha = ["a", "b", "c", "d"].indexOf(e.key.toLowerCase());
        const i = num !== -1 ? num : alpha;
        if (i !== -1) {
          e.preventDefault();
          pickRef.current(i);
        }
      } else if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        nextRef.current();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // ── Setup screen ────────────────────────────────────────────
  if (!session) {
    const due = statsQuery.data?.dueNow;
    const mistakes = statsQuery.data?.mistakeWords ?? 0;
    const practiced = statsQuery.data?.practicedToday ?? 0;
    const streak = activityQuery.data?.streak ?? 0;
    const pool = mode === "due" ? (due ?? 0) : mistakes;
    const effectiveSize = Math.min(size, pool);
    const nothingDue = statsQuery.data && pool === 0;

    return (
      <div className="flex flex-col items-center py-10">
        <div className="mb-6 flex h-20 w-20 items-center justify-center rounded-3xl bg-emerald-100">
          <Sparkles className="h-10 w-10 text-emerald-600" />
        </div>
        <h2 className="mb-2 text-2xl font-bold text-gray-900">开始今日学习</h2>
        <p className="mb-6 max-w-md text-center text-sm text-gray-500">
          按遗忘曲线安排复习：答对的词间隔越来越长，答错的词很快回来。
          斩掉的词永不出现。
        </p>

        {statsQuery.data && (
          <div className="mb-6 flex gap-3 text-center">
            <div className="rounded-2xl bg-white px-5 py-3 shadow-sm ring-1 ring-gray-100">
              <div className="text-xl font-bold text-emerald-600">{due}</div>
              <div className="text-xs text-gray-500">今日到期</div>
            </div>
            <div className="rounded-2xl bg-white px-5 py-3 shadow-sm ring-1 ring-gray-100">
              <div className="text-xl font-bold text-gray-900">{practiced}</div>
              <div className="text-xs text-gray-500">今日已练</div>
            </div>
            <div className="rounded-2xl bg-white px-5 py-3 shadow-sm ring-1 ring-gray-100">
              <div className="text-xl font-bold text-amber-600">{statsQuery.data.mastered}</div>
              <div className="text-xs text-gray-500">已斩</div>
            </div>
            <div className="rounded-2xl bg-white px-5 py-3 shadow-sm ring-1 ring-gray-100">
              <div className="flex items-center justify-center gap-1 text-xl font-bold text-orange-500">
                <Flame className="h-5 w-5" />
                {streak}
              </div>
              <div className="text-xs text-gray-500">连续打卡</div>
            </div>
          </div>
        )}

        {activityQuery.data && (
          <div className="mb-8 w-full max-w-xl rounded-2xl bg-white p-4 shadow-sm ring-1 ring-gray-100">
            <p className="mb-2 text-xs font-medium text-gray-500">近 17 周打卡</p>
            <Heatmap days={activityQuery.data.days} />
          </div>
        )}

        {/* mode */}
        <div className="mb-6 flex gap-2">
          <button
            onClick={() => setMode("due")}
            className={`rounded-2xl border-2 px-5 py-2.5 text-sm font-bold transition-all ${
              mode === "due"
                ? "border-emerald-500 bg-emerald-500 text-white shadow-lg shadow-emerald-200"
                : "border-gray-200 bg-white text-gray-600 hover:border-emerald-300"
            }`}
          >
            今日复习（{due ?? "…"}）
          </button>
          <button
            onClick={() => setMode("mistakes")}
            className={`flex items-center gap-1.5 rounded-2xl border-2 px-5 py-2.5 text-sm font-bold transition-all ${
              mode === "mistakes"
                ? "border-red-400 bg-red-400 text-white shadow-lg shadow-red-200"
                : "border-gray-200 bg-white text-gray-600 hover:border-red-300"
            }`}
          >
            <RotateCcw className="h-4 w-4" />
            错题复习（{mistakes}）
          </button>
        </div>

        {/* level */}
        <div className="mb-8 flex items-center gap-2">
          <span className="text-xs text-gray-400">难度</span>
          {LEVELS.map((l) => (
            <button
              key={l.id}
              onClick={() => {
                setLevelState(l.id);
                setLevel(l.id);
              }}
              className={`rounded-xl px-3 py-1.5 text-xs font-bold transition-all ${
                level === l.id
                  ? "bg-gray-900 text-white"
                  : "bg-white text-gray-500 ring-1 ring-gray-200 hover:ring-gray-400"
              }`}
            >
              {l.label}
            </button>
          ))}
        </div>

        {nothingDue ? (
          <div className="flex flex-col items-center rounded-3xl bg-emerald-50 px-10 py-8 text-center">
            <PartyPopper className="mb-3 h-10 w-10 text-emerald-500" />
            <p className="text-lg font-bold text-gray-900">
              {mode === "due" ? "今日任务全部完成！" : "没有错题，太棒了！"}
            </p>
            <p className="mt-1 text-sm text-gray-500">
              {mode === "due"
                ? "到期的单词都练过了，答错的词几小时后会回来找你。"
                : "所有单词都答对过，继续保持！"}
            </p>
          </div>
        ) : (
          <>
            <div className="mb-8 flex gap-3">
              {[20, 30, 40].map((n) => (
                <button
                  key={n}
                  onClick={() => setSize(n)}
                  className={`h-14 w-14 rounded-2xl border-2 text-lg font-bold transition-all ${
                    size === n
                      ? "border-emerald-500 bg-emerald-500 text-white shadow-lg shadow-emerald-200"
                      : "border-gray-200 bg-white text-gray-600 hover:border-emerald-300"
                  }`}
                >
                  {n}
                </button>
              ))}
            </div>

            <Button
              size="lg"
              disabled={startSession.isPending || effectiveSize < 1}
              onClick={() => begin()}
              className="h-12 rounded-2xl bg-emerald-500 px-10 text-base font-bold hover:bg-emerald-600"
            >
              {startSession.isPending ? (
                <>
                  <Loader2 className="mr-2 h-5 w-5 animate-spin" />
                  AI 正在出题…
                </>
              ) : (
                <>
                  <Zap className="mr-2 h-5 w-5" />
                  开始学习（{effectiveSize} 词）
                </>
              )}
            </Button>
            {pool > 0 && effectiveSize < size && (
              <p className="mt-3 text-xs text-gray-400">
                当前只有 {pool} 个词可练，本组按 {effectiveSize} 个出
              </p>
            )}
            {startSession.isPending && (
              <p className="mt-3 text-xs text-gray-400">
                首次学习新词时 AI 现场出题，约需 10-30 秒，请稍候
              </p>
            )}
            {startSession.isError && (
              <p className="mt-3 text-sm text-red-500">
                出题失败，请重试：{startSession.error.message}
              </p>
            )}
            <p className="mt-4 flex items-center gap-1 text-xs text-gray-300">
              <Keyboard className="h-3.5 w-3.5" />
              答题时可用 1-4 / A-D 选择，Enter 下一题
            </p>
          </>
        )}
      </div>
    );
  }

  // ── Loading questions ───────────────────────────────────────
  if (loadingQ) {
    return (
      <div className="flex flex-col items-center py-20">
        <Loader2 className="mb-4 h-10 w-10 animate-spin text-emerald-500" />
        <p className="text-gray-500">正在加载题目…</p>
      </div>
    );
  }

  // ── Empty ───────────────────────────────────────────────────
  if (queue.length === 0) {
    return (
      <div className="flex flex-col items-center py-20 text-center">
        <p className="mb-4 text-gray-500">词库里没有待学的单词了，去「导入」添加一些吧！</p>
        <Button variant="outline" onClick={() => setSession(null)}>
          返回
        </Button>
      </div>
    );
  }

  // ── Summary screen ──────────────────────────────────────────
  if (done) {
    const total = stats.correct + stats.wrong;
    const pct = total ? Math.round((stats.correct / total) * 100) : 0;
    return (
      <div className="flex flex-col items-center py-10">
        <div className="mb-6 flex h-20 w-20 items-center justify-center rounded-3xl bg-amber-100">
          <PartyPopper className="h-10 w-10 text-amber-600" />
        </div>
        <h2 className="mb-6 text-2xl font-bold text-gray-900">本组完成！</h2>
        <div className="mb-8 grid w-full max-w-sm grid-cols-3 gap-3">
          <Card>
            <CardContent className="p-4 text-center">
              <div className="text-2xl font-bold text-emerald-600">{pct}%</div>
              <div className="text-xs text-gray-500">正确率</div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-4 text-center">
              <div className="text-2xl font-bold text-gray-900">{total}</div>
              <div className="text-xs text-gray-500">答题数</div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-4 text-center">
              <div className="text-2xl font-bold text-amber-600">{stats.mastered}</div>
              <div className="text-xs text-gray-500">斩掉单词</div>
            </CardContent>
          </Card>
        </div>
        <Button
          size="lg"
          onClick={() => setSession(null)}
          className="rounded-2xl bg-emerald-500 px-10 font-bold hover:bg-emerald-600"
        >
          再来一组
        </Button>
      </div>
    );
  }

  // ── Question screen ─────────────────────────────────────────
  const q = current.q;
  return (
    <div className="mx-auto max-w-xl">
      {/* progress */}
      <div className="mb-4 flex items-center gap-3">
        <Progress value={progress} className="h-2 flex-1" />
        <span className="text-xs font-medium text-gray-400">
          {idx + 1}/{queue.length}
        </span>
      </div>

      {/* word banner */}
      <div className="mb-4 flex items-center justify-between rounded-2xl bg-white p-4 shadow-sm ring-1 ring-gray-100">
        <div className="flex items-center gap-2">
          <span className="text-xl font-bold text-gray-900">{current.word.word}</span>
          <Button
            variant="ghost"
            size="icon"
            className="h-8 w-8 text-gray-400 hover:text-emerald-600"
            onClick={() => playWordSound(current.word.word)}
          >
            <Volume2 className="h-5 w-5" />
          </Button>
          <span className="text-sm text-gray-400">{current.word.pos}</span>
        </div>
        <div className="flex items-center gap-2">
          {q.source === "fallback" && (
            <Badge variant="secondary" className="bg-gray-100 text-gray-500">
              离线题
            </Badge>
          )}
          <Badge variant="secondary" className="bg-emerald-50 text-emerald-700">
            {TYPE_LABEL[q.type]}
          </Badge>
          <Button
            size="sm"
            variant="outline"
            onClick={masterCurrentWord}
            className="border-amber-300 text-amber-600 hover:bg-amber-50"
          >
            斩 · 已掌握
          </Button>
        </div>
      </div>

      {/* question card */}
      <Card className="mb-4 overflow-hidden">
        <CardContent className="p-6">
          <div className="mb-1 flex items-center justify-between">
            <p className="text-xs font-medium uppercase tracking-wide text-gray-400">
              {q.type === "cloze" ? "Complete the sentence" : "Choose the best answer"}
            </p>
            <Button
              variant="ghost"
              size="icon"
              className="h-7 w-7 text-gray-300 hover:text-emerald-600"
              title="朗读句子"
              onClick={() => playSentenceSound(q.prompt)}
            >
              <Volume2 className="h-4 w-4" />
            </Button>
          </div>
          <p className="text-lg font-medium leading-relaxed text-gray-900">
            {q.prompt}
          </p>
        </CardContent>
      </Card>

      {/* options */}
      <div className="space-y-2.5">
        {q.options.map((opt, i) => {
          const isAnswer = i === q.answerIndex;
          const isPicked = picked === i;
          let cls =
            "w-full rounded-2xl border-2 bg-white p-4 text-left text-[15px] font-medium transition-all ";
          if (picked === null) {
            cls += "border-gray-200 text-gray-800 hover:border-emerald-400 hover:bg-emerald-50";
          } else if (isAnswer) {
            cls += "border-emerald-500 bg-emerald-50 text-emerald-800";
          } else if (isPicked) {
            cls += "border-red-400 bg-red-50 text-red-700";
          } else {
            cls += "border-gray-100 bg-gray-50 text-gray-400";
          }
          return (
            <button key={i} onClick={() => pick(i)} className={cls} disabled={picked !== null}>
              <span className="mr-3 inline-flex h-6 w-6 items-center justify-center rounded-full bg-gray-100 text-xs font-bold text-gray-500">
                {String.fromCharCode(65 + i)}
              </span>
              {opt}
              {picked !== null && isAnswer && (
                <CheckCircle2 className="ml-2 inline h-5 w-5 text-emerald-500" />
              )}
              {picked !== null && isPicked && !isAnswer && (
                <XCircle className="ml-2 inline h-5 w-5 text-red-400" />
              )}
            </button>
          );
        })}
      </div>

      {/* feedback */}
      {picked !== null && (
        <div
          className={`mt-4 rounded-2xl p-4 text-sm leading-relaxed ${
            picked === q.answerIndex
              ? "bg-emerald-50 text-emerald-800"
              : "bg-red-50 text-red-800"
          }`}
        >
          <p className="mb-1 font-bold">
            {picked === q.answerIndex
              ? "✓ 回答正确"
              : "✗ 正确答案：" + q.options[q.answerIndex] + "（本题稍后会再出一次）"}
          </p>
          <p className="text-gray-700">
            <b>{current.word.word}</b> ({current.word.pos}) — {current.word.definition}
          </p>
          {q.explanation && <p className="mt-1 text-gray-600">{q.explanation}</p>}
          <div className="mt-3 text-right">
            <Button
              onClick={next}
              className="rounded-xl bg-emerald-500 font-bold hover:bg-emerald-600"
            >
              {idx + 1 >= queue.length ? "查看结果" : "下一题"}
              <ChevronRight className="ml-1 h-4 w-4" />
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
