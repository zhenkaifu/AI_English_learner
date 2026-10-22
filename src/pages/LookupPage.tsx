import { useState } from "react";
import { trpc } from "@/providers/trpc";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { toast } from "sonner";
import {
  Search,
  Volume2,
  Plus,
  CheckCircle2,
  Loader2,
  BookMarked,
  Zap,
  Lightbulb,
} from "lucide-react";
import { playSentenceSound, playWordSound } from "@/lib/speech";

type Meaning = { pos: string; definition: string; example?: string };

export default function LookupPage() {
  const [query, setQuery] = useState("");
  const [term, setTerm] = useState("");
  const [added, setAdded] = useState<Set<string>>(new Set());
  const [aiExplanation, setAiExplanation] = useState<string | null>(null);

  const utils = trpc.useUtils();
  const lookup = trpc.words.lookup.useQuery(
    { word: term },
    { enabled: Boolean(term), retry: false, staleTime: 5 * 60_000 },
  );
  const aiExplain = trpc.words.aiExplain.useMutation({
    onSuccess: (r) => setAiExplanation(r.explanation),
    onError: (e) => toast.error(e.message),
  });
  const bulkAdd = trpc.words.bulkAdd.useMutation({
    onSuccess: (r, vars) => {
      utils.words.stats.invalidate();
      utils.words.list.invalidate();
      if (r.added > 0) {
        const w = vars.words[0];
        setAdded((s) => new Set(s).add(`${w.pos}|${w.definition}`));
        toast.success(`已把「${w.word}」加入词库，会在复习中出现`);
      } else {
        toast.info("这个词已在词库中");
      }
    },
    onError: (e) => toast.error("添加失败：" + e.message),
  });

  function search() {
    const q = query.trim();
    if (!q) return;
    setAdded(new Set());
    setAiExplanation(null);
    setTerm(q);
  }

  const result = lookup.data;
  const existsInLibrary = result?.found && result.existing;

  return (
    <div className="mx-auto max-w-xl">
      <div className="mb-6 flex flex-col items-center text-center">
        <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-3xl bg-violet-100">
          <BookMarked className="h-8 w-8 text-violet-600" />
        </div>
        <h2 className="mb-1 text-2xl font-bold text-gray-900">查单词</h2>
        <p className="max-w-md text-sm text-gray-500">
          看书遇到生词直接搜，一键加入词库，之后自动安排进每日复习。
        </p>
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          search();
        }}
        className="mb-6 flex gap-2"
      >
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="输入英文单词，如 serendipity…"
            className="h-12 rounded-2xl pl-9 text-base"
            autoFocus
            maxLength={45}
          />
        </div>
        <Button
          type="submit"
          size="lg"
          disabled={!query.trim() || lookup.isFetching}
          className="h-12 rounded-2xl bg-violet-500 px-6 font-bold hover:bg-violet-600"
        >
          {lookup.isFetching ? (
            <Loader2 className="h-5 w-5 animate-spin" />
          ) : (
            "查词"
          )}
        </Button>
      </form>

      {lookup.isFetching && (
        <p className="py-10 text-center text-sm text-gray-400">正在查询…</p>
      )}

      {result && !result.found && !lookup.isFetching && (
        <p className="py-10 text-center text-sm text-gray-400">
          没找到「{term}」，检查一下拼写？
        </p>
      )}

      {result?.found && (
        <Card className="overflow-hidden">
          <CardContent className="p-6">
            {/* word header */}
            <div className="mb-4 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <span className="text-2xl font-bold text-gray-900">{result.word}</span>
                {result.phonetic && (
                  <span className="text-sm text-gray-400">{result.phonetic}</span>
                )}
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-8 w-8 text-gray-400 hover:text-violet-600"
                  onClick={() => playWordSound(result.word)}
                >
                  <Volume2 className="h-5 w-5" />
                </Button>
              </div>
              <div className="flex items-center gap-2">
                {result.source !== "ai" ? (
                  <Badge variant="secondary" className="bg-sky-50 text-sky-600">
                    词典释义
                  </Badge>
                ) : (
                  <Badge variant="secondary" className="bg-violet-50 text-violet-600">
                    AI 释义
                  </Badge>
                )}
                {result.existing && (
                  <Badge
                    variant="secondary"
                    className={
                      result.existing.status === "mastered"
                        ? "bg-amber-50 text-amber-600"
                        : "bg-emerald-50 text-emerald-600"
                    }
                  >
                    {result.existing.status === "mastered" ? "已斩过" : "已在词库"}
                  </Badge>
                )}
              </div>
            </div>

            {/* on-demand plain-English explanation */}
            {aiExplanation ? (
              <div className="mb-4 rounded-2xl bg-amber-50 p-4 text-sm leading-relaxed text-amber-900">
                <p className="mb-1 flex items-center gap-1.5 text-xs font-bold text-amber-600">
                  <Lightbulb className="h-3.5 w-3.5" />
                  大白话解释（AI）
                </p>
                {aiExplanation}
              </div>
            ) : (
              <button
                onClick={() => aiExplain.mutate({ word: result.word })}
                disabled={aiExplain.isPending}
                className="mb-4 flex items-center gap-1.5 rounded-xl bg-amber-50 px-3 py-2 text-xs font-bold text-amber-600 transition-colors hover:bg-amber-100 disabled:opacity-60"
              >
                {aiExplain.isPending ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    AI 正在用最简单的话解释…
                  </>
                ) : (
                  <>
                    <Lightbulb className="h-3.5 w-3.5" />
                    释义看不懂？让 AI 用大白话解释
                  </>
                )}
              </button>
            )}

            {/* meanings */}
            <div className="space-y-3">
              {result.meanings.map((m: Meaning) => {
                const key = `${m.pos}|${m.definition}`;
                const isAdded = added.has(key) || Boolean(existsInLibrary);
                return (
                  <div
                    key={key}
                    className="flex items-start justify-between gap-3 rounded-2xl bg-gray-50 p-4"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        {m.pos && (
                          <Badge variant="secondary" className="text-xs">
                            {m.pos}
                          </Badge>
                        )}
                        <p className="text-[15px] font-medium text-gray-800">
                          {m.definition}
                        </p>
                      </div>
                      {m.example && (
                        <button
                          onClick={() => playSentenceSound(m.example!)}
                          className="mt-1.5 flex items-start gap-1.5 text-left text-sm italic text-gray-500 transition-colors hover:text-violet-600"
                          title="朗读例句"
                        >
                          <Volume2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                          {m.example}
                        </button>
                      )}
                    </div>
                    <Button
                      size="sm"
                      variant={isAdded ? "ghost" : "outline"}
                      disabled={isAdded || bulkAdd.isPending}
                      onClick={() =>
                        bulkAdd.mutate({
                          words: [
                            {
                              word: result.word,
                              pos: m.pos,
                              definition: m.definition,
                            },
                          ],
                        })
                      }
                      className={
                        isAdded
                          ? "shrink-0 text-emerald-600"
                          : "shrink-0 border-violet-300 text-violet-600 hover:bg-violet-50"
                      }
                    >
                      {isAdded ? (
                        <>
                          <CheckCircle2 className="mr-1 h-3.5 w-3.5" />
                          已加入
                        </>
                      ) : (
                        <>
                          <Plus className="mr-1 h-3.5 w-3.5" />
                          加入词库
                        </>
                      )}
                    </Button>
                  </div>
                );
              })}
            </div>

            <p className="mt-4 flex items-center gap-1.5 text-xs text-gray-400">
              <Zap className="h-3.5 w-3.5 text-amber-400" />
              加入后会按遗忘曲线出现在「学习」页，第一次学习时 AI 现场出题
            </p>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
