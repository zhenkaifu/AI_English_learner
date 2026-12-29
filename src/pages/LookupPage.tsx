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
      <div className="mb-4 flex items-center gap-3">
        <div
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl"
          style={{ backgroundColor: "var(--brand-soft)", color: "var(--brand-primary-hover)" }}
        >
          <BookMarked className="h-5 w-5" />
        </div>
        <div className="min-w-0">
          <h2 className="text-xl font-bold leading-tight" style={{ color: "var(--text-primary)" }}>
            查单词
          </h2>
          <p className="truncate text-xs" style={{ color: "var(--text-secondary)" }}>
            看书遇到生词直接搜，一键加入词库，之后自动安排进每日复习。
          </p>
        </div>
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          search();
        }}
        className="lookup-bar mb-5"
      >
        <div className="relative min-w-0 flex-1">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2"
            style={{ color: "var(--text-secondary)" }}
          />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="输入英文单词，如 serendipity…"
            className="h-11 w-full rounded-xl pl-9 text-base"
            style={{
              backgroundColor: "var(--surface-card)",
              borderColor: "var(--border-subtle)",
              color: "var(--text-primary)",
            }}
            autoFocus
            maxLength={45}
          />
        </div>
        <Button
          type="submit"
          size="lg"
          disabled={!query.trim() || lookup.isFetching}
          className="btn-brand h-11 shrink-0 whitespace-nowrap px-5"
        >
          {lookup.isFetching ? (
            <Loader2 className="h-5 w-5 animate-spin" />
          ) : (
            "查词"
          )}
        </Button>
      </form>

      {lookup.isFetching && (
        <div
          className="surface-subtle flex items-center justify-center gap-2 py-8 text-sm"
          style={{ color: "var(--text-secondary)" }}
        >
          <Loader2 className="h-4 w-4 animate-spin" />
          正在查询…
        </div>
      )}

      {lookup.isError && !lookup.isFetching && (
        <div
          className="surface-subtle flex flex-col items-center gap-2 py-8 text-sm"
          style={{ color: "var(--accent-danger)" }}
        >
          <p>查询失败：{lookup.error.message}</p>
          <Button
            size="sm"
            variant="outline"
            className="whitespace-nowrap"
            onClick={() => lookup.refetch()}
          >
            重试
          </Button>
        </div>
      )}

      {result && !result.found && !lookup.isFetching && (
        <div
          className="surface-subtle flex flex-col items-center gap-1 py-8 text-center text-sm"
          style={{ color: "var(--text-secondary)" }}
        >
          <p>没找到「{term}」，检查一下拼写？</p>
          <p className="text-xs">换个拼写或试试原形，例如 serendipity。</p>
        </div>
      )}

      {result?.found && (
        <Card className="surface-card overflow-hidden">
          <CardContent className="p-5">
            {/* word header */}
            <div className="mb-4 flex items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-2">
                <span
                  className="truncate text-2xl font-bold"
                  style={{ color: "var(--text-primary)" }}
                >
                  {result.word}
                </span>
                {result.phonetic && (
                  <span className="truncate text-sm" style={{ color: "var(--text-secondary)" }}>
                    {result.phonetic}
                  </span>
                )}
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-8 w-8 shrink-0"
                  style={{ color: "var(--text-secondary)" }}
                  onClick={() => playWordSound(result.word)}
                  title="朗读单词"
                >
                  <Volume2 className="h-5 w-5" />
                </Button>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {result.source !== "ai" ? (
                  <Badge
                    variant="secondary"
                    className="whitespace-nowrap"
                    style={{ backgroundColor: "var(--surface-subtle)", color: "var(--text-secondary)" }}
                  >
                    词典释义
                  </Badge>
                ) : (
                  <Badge
                    variant="secondary"
                    className="whitespace-nowrap"
                    style={{ backgroundColor: "var(--brand-soft)", color: "var(--brand-primary-hover)" }}
                  >
                    AI 释义
                  </Badge>
                )}
                {result.existing && (
                  <Badge
                    variant="secondary"
                    className="whitespace-nowrap"
                    style={
                      result.existing.status === "mastered"
                        ? { backgroundColor: "#FEF3C7", color: "var(--accent-amber)" }
                        : { backgroundColor: "var(--brand-soft)", color: "var(--brand-primary-hover)" }
                    }
                  >
                    {result.existing.status === "mastered" ? "已斩过" : "已在词库"}
                  </Badge>
                )}
              </div>
            </div>

            {/* on-demand plain-English explanation */}
            {aiExplanation ? (
              <div
                className="mb-4 rounded-xl p-4 text-sm leading-relaxed"
                style={{ backgroundColor: "#FFFBEB", color: "#78350F" }}
              >
                <p
                  className="mb-1 flex items-center gap-1.5 text-xs font-bold"
                  style={{ color: "var(--accent-amber)" }}
                >
                  <Lightbulb className="h-3.5 w-3.5" />
                  大白话解释（AI）
                </p>
                {aiExplanation}
              </div>
            ) : (
              <button
                onClick={() => aiExplain.mutate({ word: result.word })}
                disabled={aiExplain.isPending}
                className="mb-4 flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold transition-colors disabled:opacity-60"
                style={{ backgroundColor: "#FFFBEB", color: "var(--accent-amber)" }}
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
            <div className="space-y-2.5">
              {result.meanings.map((m: Meaning) => {
                const key = `${m.pos}|${m.definition}`;
                const isAdded = added.has(key) || Boolean(existsInLibrary);
                return (
                  <div
                    key={key}
                    className="surface-subtle flex items-start justify-between gap-3 p-3.5"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        {m.pos && (
                          <Badge variant="secondary" className="shrink-0 text-xs">
                            {m.pos}
                          </Badge>
                        )}
                        <p
                          className="text-[15px] font-medium"
                          style={{ color: "var(--text-primary)" }}
                        >
                          {m.definition}
                        </p>
                      </div>
                      {m.example && (
                        <button
                          onClick={() => playSentenceSound(m.example!)}
                          className="mt-1.5 flex items-start gap-1.5 text-left text-sm italic transition-colors"
                          style={{ color: "var(--text-secondary)" }}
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
                      className="shrink-0 whitespace-nowrap"
                      style={
                        isAdded
                          ? { color: "var(--brand-primary-hover)" }
                          : {
                              borderColor: "var(--brand-primary)",
                              color: "var(--brand-primary-hover)",
                            }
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

            <p
              className="mt-4 flex items-center gap-1.5 text-xs"
              style={{ color: "var(--text-secondary)" }}
            >
              <Zap className="h-3.5 w-3.5 shrink-0" style={{ color: "var(--accent-amber)" }} />
              加入后会按遗忘曲线出现在「学习」页，第一次学习时 AI 现场出题
            </p>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
