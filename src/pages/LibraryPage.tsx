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
} from "lucide-react";

type WordRow = {
  id: number;
  word: string;
  pos: string;
  definition: string;
  timesSeen: number;
  timesCorrect: number;
};

type Sort = "alpha" | "mastery" | "recent";

const PAGE_SIZE = 50;

/** 与后端 api/srs.ts 相同的掌握度公式：正确率 × 曝光置信度 */
function masteryPercent(timesSeen: number, timesCorrect: number): number {
  if (timesSeen <= 0) return 0;
  return Math.round((timesCorrect / timesSeen) * Math.min(1, timesSeen / 6) * 100);
}

export default function LibraryPage() {
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<Sort>("alpha");
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [editing, setEditing] = useState<WordRow | null>(null);
  const [editForm, setEditForm] = useState({ word: "", pos: "", definition: "" });

  const utils = trpc.useUtils();
  const list = trpc.words.list.useQuery({ status: "learning", search, sort });

  const invalidate = () => {
    utils.words.list.invalidate();
    utils.words.stats.invalidate();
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
      <div className="mb-4 flex gap-2">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
          <Input
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(0);
            }}
            placeholder="搜索单词…"
            className="rounded-xl pl-9"
          />
        </div>
        <select
          value={sort}
          onChange={(e) => {
            setSort(e.target.value as Sort);
            setPage(0);
          }}
          className="rounded-xl border border-gray-200 bg-white px-3 text-sm text-gray-600"
        >
          <option value="alpha">按字母</option>
          <option value="mastery">按掌握度</option>
          <option value="recent">按最近练习</option>
        </select>
        <Button variant="outline" onClick={exportCsv} className="rounded-xl">
          <Download className="mr-1 h-4 w-4" />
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

      <p className="mb-3 flex items-center gap-2 text-xs text-gray-400">
        <Checkbox checked={allChecked} onCheckedChange={toggleAll} id="select-all" />
        <label htmlFor="select-all">全选本页</label>
        <span className="ml-2">
          共 {all.length} 个待学单词 · 点「斩」把已掌握的词移出每日学习
        </span>
      </p>

      <div className="space-y-2">
        {rows.map((w) => {
          const mastery = masteryPercent(w.timesSeen, w.timesCorrect);
          return (
            <div
              key={w.id}
              className="flex items-center justify-between rounded-2xl bg-white p-4 shadow-sm ring-1 ring-gray-100"
            >
              <div className="flex min-w-0 items-center gap-3">
                <Checkbox
                  checked={selected.has(w.id)}
                  onCheckedChange={() => toggleOne(w.id)}
                />
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-gray-900">{w.word}</span>
                    <Badge variant="secondary" className="text-xs">
                      {w.pos}
                    </Badge>
                  </div>
                  <p className="mt-0.5 truncate text-sm text-gray-500">{w.definition}</p>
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
                    <span className="text-[10px] text-gray-400">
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
        {all.length === 0 && (
          <p className="py-16 text-center text-gray-400">没有匹配的单词</p>
        )}
      </div>

      {/* pagination */}
      {pageCount > 1 && (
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
