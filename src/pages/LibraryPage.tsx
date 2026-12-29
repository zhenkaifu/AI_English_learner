import { useMemo, useState } from "react";
import { trpc } from "@/providers/trpc";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { toast } from "sonner";
import {
  Search,
  Trash2,
  Zap,
  Pencil,
  Download,
  ChevronLeft,
  ChevronRight,
  Quote,
  ExternalLink,
} from "lucide-react";

type WordRow = {
  id: number;
  word: string;
  pos: string;
  definition: string;
  exampleSentence?: string | null;
  sourceUrl?: string | null;
  timesSeen: number;
  timesCorrect: number;
};

type Sort = "alpha" | "mastery" | "recent";

const PAGE_SIZE = 50;

/** 原句摘要：折叠换行并截断，避免长句撑破紧凑列表 */
function summarizeSentence(sentence: string, max = 120): string {
  const flat = sentence.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max)}…` : flat;
}

/** 来源外链的展示域名，解析失败时回退为原始地址 */
function sourceHost(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

export type LibraryPageProps = {
  /** 嵌入到词库管理分段中渲染：去掉冗余页头，筛选栏单行紧凑 */
  embedded?: boolean;
  /** 新增 / 编辑 / 斩词 / 删除后通知父级联动刷新 */
  onMutated?: () => void;
};

/** 与后端 api/srs.ts 相同的掌握度公式：正确率 × 曝光置信度 */
function masteryPercent(timesSeen: number, timesCorrect: number): number {
  if (timesSeen <= 0) return 0;
  return Math.round((timesCorrect / timesSeen) * Math.min(1, timesSeen / 6) * 100);
}

export default function LibraryPage({ embedded = false, onMutated }: LibraryPageProps = {}) {
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<Sort>("alpha");
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [editing, setEditing] = useState<WordRow | null>(null);
  const [editForm, setEditForm] = useState({ word: "", pos: "", definition: "" });

  const utils = trpc.useUtils();
  // 空搜索串不传 search，避免后端把空串当成关键字过滤掉全部单词
  const keyword = search.trim();
  const list = trpc.words.list.useQuery({
    status: "learning",
    ...(keyword ? { search: keyword } : {}),
    sort,
  });
  const stats = trpc.words.stats.useQuery();

  const invalidate = () => {
    void utils.words.list.invalidate();
    void utils.words.stats.invalidate();
    onMutated?.();
  };
  const setStatus = trpc.words.setStatus.useMutation({ onSuccess: invalidate });
  const remove = trpc.words.remove.useMutation({ onSuccess: invalidate });
  const update = trpc.words.update.useMutation({
    onSuccess: () => {
      invalidate();
      setEditing(null);
      toast.success("已保存修改，该词的缓存题目已清除");
    },
    onError: (e) => toast.error("保存失败：" + e.message),
  });
  const bulkSetStatus = trpc.words.bulkSetStatus.useMutation({
    onSuccess: (r) => {
      invalidate();
      setSelected(new Set());
      toast.success(`已斩 ${r.count} 个单词`);
    },
  });
  const bulkRemove = trpc.words.bulkRemove.useMutation({
    onSuccess: (r) => {
      invalidate();
      setSelected(new Set());
      toast.success(`已删除 ${r.count} 个单词`);
    },
  });

  const all = (list.data ?? []) as WordRow[];
  const pageCount = Math.max(1, Math.ceil(all.length / PAGE_SIZE));
  const pageSafe = Math.min(page, pageCount - 1);
  const rows = all.slice(pageSafe * PAGE_SIZE, (pageSafe + 1) * PAGE_SIZE);

  // 顶栏统计（全库待学数）与当前列表条数分开展示，避免「有词却显示 0」的误读
  const totalLearning = stats.data?.learning;
  const listCount = all.length;
  const countLabel = list.isLoading
    ? "正在加载…"
    : list.isError
      ? "加载失败"
      : keyword && totalLearning !== undefined
        ? `匹配 ${listCount} / 待学 ${totalLearning} 个单词`
        : `共 ${listCount} 个待学单词`;
  const emptyText = keyword
    ? `没有匹配「${keyword}」的待学单词`
    : "待学词库还是空的，去「批量导入」添加单词吧";
  // 查询失败时明确报错，绝不静默显示成「0 个单词」
  const errorMessage = list.error?.message || "请检查服务状态后重试";

  const allChecked = rows.length > 0 && rows.every((w) => selected.has(w.id));

  function toggleAll() {
    setSelected((s) => {
      const next = new Set(s);
      if (allChecked) rows.forEach((w) => next.delete(w.id));
      else rows.forEach((w) => next.add(w.id));
      return next;
    });
  }

  function toggleOne(id: number) {
    setSelected((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function openEdit(w: WordRow) {
    setEditing(w);
    setEditForm({ word: w.word, pos: w.pos, definition: w.definition });
  }

  function exportCsv() {
    const header = "word,pos,definition,times_seen,times_correct,mastery\n";
    const body = all
      .map((w) =>
        [
          `"${w.word.replace(/"/g, '""')}"`,
          `"${w.pos.replace(/"/g, '""')}"`,
          `"${w.definition.replace(/"/g, '""')}"`,
          w.timesSeen,
          w.timesCorrect,
          masteryPercent(w.timesSeen, w.timesCorrect),
        ].join(","),
      )
      .join("\n");
    const blob = new Blob(["﻿" + header + body], {
      type: "text/csv;charset=utf-8",
    });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `wordquest-词库-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
    toast.success(`已导出 ${all.length} 个单词`);
  }

  const selectedIds = useMemo(() => [...selected], [selected]);

  return (
    <div>
      {!embedded && (
        <div className="mb-4 flex items-baseline gap-2">
          <h2 className="text-lg font-bold text-primary-ink">待学词库</h2>
          <span className="text-xs text-secondary-ink">
            点「斩」把已掌握的词移出每日学习
          </span>
        </div>
      )}

      {/* 搜索 + 排序 + 导出：单行紧凑，不折行 */}
      <div className="mb-3 flex flex-nowrap items-center gap-2">
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-secondary-ink" />
          <Input
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(0);
            }}
            placeholder="搜索单词…"
            className="h-9 rounded-xl pl-9"
          />
        </div>
        <select
          value={sort}
          aria-label="排序方式"
          onChange={(e) => {
            setSort(e.target.value as Sort);
            setPage(0);
          }}
          className="h-9 shrink-0 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-card)] px-2.5 text-sm text-secondary-ink outline-none focus-visible:border-[var(--brand-primary)]"
        >
          <option value="alpha">按字母</option>
          <option value="mastery">按掌握度</option>
          <option value="recent">按最近练习</option>
        </select>
        <Button
          variant="outline"
          onClick={exportCsv}
          className="h-9 shrink-0 rounded-xl border-[var(--border-subtle)] px-3"
        >
          <Download className="mr-1 h-4 w-4 shrink-0" />
          导出
        </Button>
      </div>

      {/* batch action bar */}
      {selected.size > 0 && (
        <div className="mb-3 flex items-center justify-between rounded-2xl bg-emerald-50 px-4 py-2.5">
          <span className="text-sm font-medium text-emerald-800">
            已选 {selected.size} 个单词
          </span>
          <div className="flex gap-2">
            <Button
              size="sm"
              variant="outline"
              className="border-amber-300 text-amber-600 hover:bg-amber-50"
              disabled={bulkSetStatus.isPending}
              onClick={() => bulkSetStatus.mutate({ ids: selectedIds, status: "mastered" })}
            >
              <Zap className="mr-1 h-3.5 w-3.5" />
              批量斩
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="border-red-300 text-red-500 hover:bg-red-50"
              disabled={bulkRemove.isPending}
              onClick={() => {
                if (confirm(`确定删除选中的 ${selected.size} 个单词吗？`))
                  bulkRemove.mutate({ ids: selectedIds });
              }}
            >
              <Trash2 className="mr-1 h-3.5 w-3.5" />
              批量删
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>
              取消
            </Button>
          </div>
        </div>
      )}

      <div className="mb-3 flex flex-nowrap items-center gap-2 text-xs text-secondary-ink">
        <Checkbox checked={allChecked} onCheckedChange={toggleAll} id="select-all" />
        <label htmlFor="select-all" className="shrink-0">
          全选本页
        </label>
        <span
          className={`tabular-nums shrink-0${list.isError ? " font-medium text-red-600" : ""}`}
        >
          {countLabel}
        </span>
        {!embedded && (
          <span className="truncate">· 点「斩」把已掌握的词移出每日学习</span>
        )}
      </div>

      <div className="space-y-2">
        {!list.isError &&
          rows.map((w) => {
          const mastery = masteryPercent(w.timesSeen, w.timesCorrect);
          return (
            <div
              key={w.id}
              className="surface-card flex items-center justify-between p-3.5"
            >
              <div className="flex min-w-0 items-center gap-3">
                <Checkbox
                  checked={selected.has(w.id)}
                  onCheckedChange={() => toggleOne(w.id)}
                />
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-primary-ink">{w.word}</span>
                    <Badge variant="secondary" className="text-xs">
                      {w.pos}
                    </Badge>
                  </div>
                  <p className="mt-0.5 truncate text-sm text-secondary-ink">{w.definition}</p>
                  {(w.exampleSentence || w.sourceUrl) && (
                    <div className="surface-subtle mt-1.5 flex items-center gap-2 px-2 py-1">
                      {w.exampleSentence && (
                        <p
                          className="min-w-0 flex-1 truncate text-xs italic text-secondary-ink"
                          title={w.exampleSentence}
                        >
                          <Quote className="mr-1 inline h-3 w-3 shrink-0 align-[-2px] text-[var(--brand-primary)]" />
                          {summarizeSentence(w.exampleSentence)}
                        </p>
                      )}
                      {w.sourceUrl && (
                        <a
                          href={w.sourceUrl}
                          target="_blank"
                          rel="noreferrer noopener"
                          title={w.sourceUrl}
                          className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg px-1.5 py-0.5 text-[11px] font-medium text-[var(--brand-primary-hover)] hover:bg-[var(--brand-soft)]"
                        >
                          <ExternalLink className="h-3 w-3 shrink-0" />
                          {sourceHost(w.sourceUrl)}
                        </a>
                      )}
                    </div>
                  )}
                  <div className="mt-1.5 flex items-center gap-2">
                    <div className="h-1.5 w-24 overflow-hidden rounded-full bg-gray-100">
                      <div
                        className={`h-full rounded-full ${
                          mastery >= 80
                            ? "bg-emerald-500"
                            : mastery >= 40
                              ? "bg-amber-400"
                              : "bg-gray-300"
                        }`}
                        style={{ width: `${mastery}%` }}
                      />
                    </div>
                    <span className="tabular-nums text-[10px] text-secondary-ink">
                      {w.timesSeen === 0
                        ? "未练过"
                        : `掌握度 ${mastery}% · ${w.timesCorrect}/${w.timesSeen} 对`}
                    </span>
                  </div>
                </div>
              </div>
              <div className="ml-3 flex shrink-0 gap-2">
                <Button
                  size="sm"
                  variant="ghost"
                  className="text-gray-400 hover:text-emerald-600"
                  onClick={() => openEdit(w)}
                >
                  <Pencil className="h-4 w-4" />
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className="border-amber-300 text-amber-600 hover:bg-amber-50"
                  disabled={setStatus.isPending}
                  onClick={() => setStatus.mutate({ id: w.id, status: "mastered" })}
                >
                  <Zap className="mr-1 h-3.5 w-3.5" />斩
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  className="text-gray-300 hover:text-red-500"
                  disabled={remove.isPending}
                  onClick={() => {
                    if (confirm(`确定删除「${w.word}」吗？`)) remove.mutate({ id: w.id });
                  }}
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
            </div>
          );
        })}
        {list.isLoading ? (
          <p className="py-16 text-center text-secondary-ink">
            正在加载待学单词…
          </p>
        ) : list.isError ? (
          <div className="flex flex-col items-center gap-3 py-16 text-center">
            <p className="text-sm font-medium text-red-600">
              待学词库加载失败：{errorMessage}
            </p>
            <Button
              size="sm"
              variant="outline"
              className="rounded-xl"
              onClick={() => void list.refetch()}
            >
              重试
            </Button>
          </div>
        ) : all.length === 0 ? (
          <p className="py-16 text-center text-secondary-ink">{emptyText}</p>
        ) : null}
      </div>

      {/* pagination */}
      {!list.isError && pageCount > 1 && (
        <div className="mt-4 flex items-center justify-center gap-3">
          <Button
            size="sm"
            variant="outline"
            disabled={pageSafe === 0}
            onClick={() => setPage(pageSafe - 1)}
          >
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <span className="text-sm text-gray-500">
            {pageSafe + 1} / {pageCount}
          </span>
          <Button
            size="sm"
            variant="outline"
            disabled={pageSafe >= pageCount - 1}
            onClick={() => setPage(pageSafe + 1)}
          >
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>
      )}

      {/* edit dialog */}
      <Dialog open={editing !== null} onOpenChange={(o) => !o && setEditing(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>编辑单词</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-gray-500">单词</label>
              <Input
                value={editForm.word}
                onChange={(e) => setEditForm((f) => ({ ...f, word: e.target.value }))}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-gray-500">词性</label>
              <Input
                value={editForm.pos}
                placeholder="如 n. / v. / adj."
                onChange={(e) => setEditForm((f) => ({ ...f, pos: e.target.value }))}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-gray-500">释义</label>
              <Input
                value={editForm.definition}
                onChange={(e) =>
                  setEditForm((f) => ({ ...f, definition: e.target.value }))
                }
              />
            </div>
            <p className="text-xs text-gray-400">
              保存后该词已缓存的题目会被清除，下次学习时重新生成。
            </p>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditing(null)}>
              取消
            </Button>
            <Button
              disabled={
                update.isPending ||
                !editForm.word.trim() ||
                !editForm.definition.trim()
              }
              onClick={() =>
                editing &&
                update.mutate({
                  id: editing.id,
                  word: editForm.word.trim(),
                  pos: editForm.pos.trim(),
                  definition: editForm.definition.trim(),
                })
              }
              className="bg-emerald-500 hover:bg-emerald-600"
            >
              保存
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
