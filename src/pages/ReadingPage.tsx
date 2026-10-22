import { useMemo, useState } from "react";
import { trpc } from "@/providers/trpc";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { toast } from "sonner";
import {
  Loader2,
  Sparkles,
  BookOpenText,
  Volume2,
  ChevronLeft,
  PartyPopper,
  History,
  CheckCircle2,
  Zap,
} from "lucide-react";
import { playWordSound } from "@/lib/speech";
import { getLevel, LEVELS, levelPrompt, setLevel, type LevelId } from "@/lib/settings";

type WordDetail = { pos: string; definition: string };
type EssayDetail = {
  id: number;
  title: string;
  content: string;
  targetWords: string[];
  source: "ai" | "fallback";
  createdAt: Date;
  wordDetails: Record<string, WordDetail>;
  wordIds?: number[];
};

type Token = { text: string; hit: boolean; word?: string };

function escapeRegExp(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Allow doubled final consonant (run → running) and y→i (happy → happily). */
function stemPattern(w: string) {
  if (/[^aeiou]y$/i.test(w)) {
    return `${escapeRegExp(w.slice(0, -1))}[yi]`;
  }
  const base = escapeRegExp(w);
  const last = w[w.length - 1];
  return last && /[bcdfghjklmnpqrstvwxz]/i.test(last) && !/(.)\1$/i.test(w)
    ? `${base}${escapeRegExp(last)}?`
    : base;
}

/** Split essay text into plain/highlighted tokens around the target words. */
function tokenize(content: string, targets: string[]): Token[] {
  const words = targets
    .filter((w) => /^[A-Za-z][A-Za-z'-]*$/.test(w))
    .sort((a, b) => b.length - a.length);
  if (words.length === 0) return [{ text: content, hit: false }];
  const re = new RegExp(
    `\\b(${words.map(stemPattern).join("|")})(s|es|ed|d|ing|ly)?\\b`,
    "gi",
  );
  const parts: Token[] = [];
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(content)) !== null) {
    if (m.index > last) parts.push({ text: content.slice(last, m.index), hit: false });
    // normalise the matched stem back to the dictionary form: runn→run, happi→happy
    let stem = m[1].toLowerCase().replace(/(.)\1$/, "$1");
    if (!targets.some((t) => t.toLowerCase() === stem) && /[^aeiou]i$/.test(stem)) {
      stem = stem.slice(0, -1) + "y";
    }
    parts.push({ text: m[0], hit: true, word: stem });
    last = re.lastIndex;
  }
  if (last < content.length) parts.push({ text: content.slice(last), hit: false });
  return parts;
}

function HighlightedParagraph({
  text,
  targets,
  details,
}: {
  text: string;
  targets: string[];
  details: Record<string, WordDetail>;
}) {
  const tokens = useMemo(() => tokenize(text, targets), [text, targets]);
  return (
    <p className="text-[17px] leading-[1.9] text-gray-800">
      {tokens.map((t, i) =>
        !t.hit ? (
          <span key={i}>{t.text}</span>
        ) : (
          <Popover key={i}>
            <PopoverTrigger asChild>
              <button className="mx-0.5 rounded-md bg-emerald-100 px-1 font-semibold text-emerald-800 underline decoration-emerald-400 decoration-dotted underline-offset-4 transition-colors hover:bg-emerald-200">
                {t.text}
              </button>
            </PopoverTrigger>
            <PopoverContent className="w-72" side="top">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="text-base font-bold text-gray-900">{t.text}</p>
                  <p className="text-xs text-gray-400">
                    {details[t.word ?? ""]?.pos || ""}
                  </p>
                </div>
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-8 w-8 shrink-0 text-gray-400 hover:text-emerald-600"
                  onClick={() => playWordSound(t.text)}
                >
                  <Volume2 className="h-4 w-4" />
                </Button>
              </div>
              <p className="mt-2 text-sm leading-relaxed text-gray-700">
                {details[t.word ?? ""]?.definition ?? "（该词不在当前词库中）"}
              </p>
            </PopoverContent>
          </Popover>
        ),
      )}
    </p>
  );
}

export default function ReadingPage({
  onPracticeWords,
}: {
  onPracticeWords?: (wordIds: number[]) => void;
}) {
  const [count, setCount] = useState(15);
  const [theme, setTheme] = useState("");
  const [level, setLevelState] = useState<LevelId>(getLevel());
  const [essay, setEssay] = useState<EssayDetail | null>(null);
  const [finished, setFinished] = useState<number | null>(null);

  const utils = trpc.useUtils();
  const list = trpc.essays.list.useQuery(undefined, {
    enabled: !essay,
  });
  const getEssay = trpc.essays.get.useQuery(
    { id: essay?.id ?? 0 },
    { enabled: Boolean(essay), retry: false },
  );
  const generate = trpc.essays.generate.useMutation({
    onSuccess: async (row) => {
      setFinished(null);
      setEssay({ ...row, wordDetails: {} });
      await utils.essays.list.invalidate();
    },
  });
  const markRead = trpc.essays.markRead.useMutation({
    onSuccess: (r) => {
      setFinished(r.touched);
      utils.words.stats.invalidate();
    },
  });

  const data: EssayDetail | undefined = getEssay.data ?? essay ?? undefined;
  const paragraphs = useMemo(
    () => (data?.content ?? "").split(/\n{2,}/).filter(Boolean),
    [data?.content],
  );

  async function openEssay(id: number) {
    setFinished(null);
    setEssay({ id } as EssayDetail);
  }

  // ── Finished summary ────────────────────────────────────────
  if (data && finished !== null) {
    return (
      <div className="flex flex-col items-center py-10">
        <div className="mb-6 flex h-20 w-20 items-center justify-center rounded-3xl bg-emerald-100">
          <PartyPopper className="h-10 w-10 text-emerald-600" />
        </div>
        <h2 className="mb-2 text-2xl font-bold text-gray-900">读完啦，真棒！</h2>
        <p className="mb-8 text-sm text-gray-500">
          这篇《{data.title}》让你在语境中接触了{" "}
          <b className="text-emerald-600">{finished}</b> 个词库单词。
        </p>
        <div className="flex flex-wrap justify-center gap-3">
          <Button
            size="lg"
            variant="outline"
            onClick={() => {
              setEssay(null);
              setFinished(null);
            }}
            className="rounded-2xl px-6 font-bold"
          >
            返回列表
          </Button>
          {data.wordIds && data.wordIds.length > 0 && onPracticeWords && (
            <Button
              size="lg"
              onClick={() => onPracticeWords(data.wordIds!)}
              className="rounded-2xl bg-amber-500 px-6 font-bold hover:bg-amber-600"
            >
              <Zap className="mr-2 h-5 w-5" />
              练这些词（{data.wordIds.length}）
            </Button>
          )}
          <Button
            size="lg"
            disabled={generate.isPending}
            onClick={() => generate.mutate({ count, theme: theme || undefined, level: levelPrompt(level) })}
            className="rounded-2xl bg-emerald-500 px-6 font-bold hover:bg-emerald-600"
          >
            {generate.isPending ? (
              <Loader2 className="mr-2 h-5 w-5 animate-spin" />
            ) : (
              <Sparkles className="mr-2 h-5 w-5" />
            )}
            再读一篇
          </Button>
        </div>
      </div>
    );
  }

  // ── Reading view ────────────────────────────────────────────
  if (data) {
    if (getEssay.isLoading) {
      return (
        <div className="flex flex-col items-center py-20">
          <Loader2 className="mb-4 h-10 w-10 animate-spin text-emerald-500" />
          <p className="text-gray-500">正在打开文章…</p>
        </div>
      );
    }
    if (getEssay.isError || !getEssay.data) {
      return (
        <div className="flex flex-col items-center py-20 text-center">
          <p className="mb-4 text-gray-500">
            {getEssay.error?.message ?? "文章加载失败"}
          </p>
          <Button variant="outline" onClick={() => setEssay(null)}>
            返回列表
          </Button>
        </div>
      );
    }
    return (
      <div className="mx-auto max-w-2xl">
        <button
          onClick={() => setEssay(null)}
          className="mb-4 flex items-center gap-1 text-sm font-medium text-gray-400 transition-colors hover:text-emerald-600"
        >
          <ChevronLeft className="h-4 w-4" />
          返回
        </button>

        <div className="mb-5">
          <div className="flex items-center gap-2">
            <h2 className="text-2xl font-bold text-gray-900">{data.title}</h2>
            <Badge
              variant="secondary"
              className={
                data.source === "ai"
                  ? "bg-emerald-50 text-emerald-700"
                  : "bg-gray-100 text-gray-500"
              }
            >
              {data.source === "ai" ? "AI 写作" : "本地生成"}
            </Badge>
          </div>
          <p className="mt-1 text-xs text-gray-400">
            点击文中的绿色单词查看释义和发音 · 共 {data.targetWords.length} 个目标词
          </p>
        </div>

        <Card className="mb-5">
          <CardContent className="space-y-5 p-6 sm:p-8">
            {paragraphs.map((p, i) => (
              <HighlightedParagraph
                key={i}
                text={p}
                targets={data.targetWords}
                details={data.wordDetails}
              />
            ))}
          </CardContent>
        </Card>

        <div className="mb-6 flex flex-wrap gap-2">
          {data.targetWords.map((w) => (
            <button
              key={w}
              onClick={() => {
                const d = data.wordDetails[w.toLowerCase()];
                if (d) {
                  toast(
                    <span>
                      <b>{w}</b> <span className="text-gray-400">{d.pos}</span>
                      <br />
                      {d.definition}
                    </span>,
                  );
                  playWordSound(w);
                }
              }}
              className="rounded-full bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-700 ring-1 ring-emerald-200 transition-colors hover:bg-emerald-100"
            >
              {w}
            </button>
          ))}
        </div>

        <Button
          size="lg"
          disabled={markRead.isPending || markRead.isSuccess}
          onClick={() => markRead.mutate({ id: data.id })}
          className="w-full rounded-2xl bg-emerald-500 py-6 text-base font-bold hover:bg-emerald-600"
        >
          {markRead.isPending ? (
            <Loader2 className="mr-2 h-5 w-5 animate-spin" />
          ) : markRead.isSuccess ? (
            <CheckCircle2 className="mr-2 h-5 w-5" />
          ) : (
            <BookOpenText className="mr-2 h-5 w-5" />
          )}
          {markRead.isSuccess ? "已记录本次阅读" : "我读完了"}
        </Button>
      </div>
    );
  }

  // ── Generator / list home ───────────────────────────────────
  return (
    <div className="mx-auto max-w-2xl">
      <div className="flex flex-col items-center py-6 text-center">
        <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-3xl bg-sky-100">
          <BookOpenText className="h-8 w-8 text-sky-600" />
        </div>
        <h2 className="mb-1 text-2xl font-bold text-gray-900">AI 阅读写作</h2>
        <p className="mb-6 max-w-md text-sm text-gray-500">
          AI 用你词库里的单词现场写一篇英语小故事。读故事的过程中点击绿色单词即可查看释义、听发音，
          在真实语境里记住单词。
        </p>

        <Card className="mb-3 w-full">
          <CardContent className="space-y-4 p-5">
            <div className="flex items-center justify-center gap-3">
              <span className="text-sm text-gray-500">每篇用词</span>
              {[10, 15, 20].map((n) => (
                <button
                  key={n}
                  onClick={() => setCount(n)}
                  className={`h-11 w-11 rounded-2xl border-2 text-base font-bold transition-all ${
                    count === n
                      ? "border-sky-500 bg-sky-500 text-white shadow-lg shadow-sky-200"
                      : "border-gray-200 bg-white text-gray-600 hover:border-sky-300"
                  }`}
                >
                  {n}
                </button>
              ))}
              <span className="text-sm text-gray-400">个</span>
            </div>
            <Input
              value={theme}
              onChange={(e) => setTheme(e.target.value)}
              placeholder="可选：指定故事主题，如 travel、friendship、campus…"
              className="rounded-xl"
              maxLength={50}
            />
            <div className="flex items-center justify-center gap-2">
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
            <Button
              size="lg"
              disabled={generate.isPending}
              onClick={() => generate.mutate({ count, theme: theme || undefined, level: levelPrompt(level) })}
              className="w-full rounded-2xl bg-sky-500 py-6 text-base font-bold hover:bg-sky-600"
            >
              {generate.isPending ? (
                <>
                  <Loader2 className="mr-2 h-5 w-5 animate-spin" />
                  AI 正在写作…
                </>
              ) : (
                <>
                  <Sparkles className="mr-2 h-5 w-5" />
                  生成一篇新文章
                </>
              )}
            </Button>
            {generate.isPending && (
              <p className="text-xs text-gray-400">首次生成约需 10-30 秒，请稍候</p>
            )}
            {generate.isError && (
              <p className="text-sm text-red-500">
                生成失败：{generate.error.message}
              </p>
            )}
          </CardContent>
        </Card>

        {list.data && list.data.length > 0 && (
          <div className="w-full">
            <p className="mb-2 mt-4 flex items-center gap-1.5 text-left text-sm font-semibold text-gray-700">
              <History className="h-4 w-4 text-gray-400" />
              读过 / 写过的文章
            </p>
            <div className="space-y-2">
              {list.data.map((e) => (
                <button
                  key={e.id}
                  onClick={() => openEssay(e.id)}
                  className="flex w-full items-center justify-between rounded-2xl bg-white p-4 text-left shadow-sm ring-1 ring-gray-100 transition-all hover:ring-sky-300"
                >
                  <div>
                    <p className="font-semibold text-gray-900">{e.title}</p>
                    <p className="text-xs text-gray-400">
                      {new Date(e.createdAt).toLocaleString("zh-CN", {
                        month: "numeric",
                        day: "numeric",
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                      {" · "}
                      {e.targetWords.length} 个目标词
                      {e.source === "fallback" ? " · 本地生成" : ""}
                    </p>
                  </div>
                  <Badge variant="secondary" className="shrink-0 bg-sky-50 text-sky-700">
                    继续读
                  </Badge>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
