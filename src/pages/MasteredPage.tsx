import { useState } from "react";
import { trpc } from "@/providers/trpc";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Search, RotateCcw, Trash2, Trophy } from "lucide-react";

export default function MasteredPage() {
  const [search, setSearch] = useState("");
  const utils = trpc.useUtils();
  const list = trpc.words.list.useQuery({ status: "mastered", search });
  const setStatus = trpc.words.setStatus.useMutation({
    onSuccess: () => {
      utils.words.list.invalidate();
      utils.words.stats.invalidate();
    },
  });
  const remove = trpc.words.remove.useMutation({
    onSuccess: () => {
      utils.words.list.invalidate();
      utils.words.stats.invalidate();
    },
  });

  return (
    <div>
      <div className="relative mb-4">
        <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
        <Input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="搜索已掌握的单词…"
          className="rounded-xl pl-9"
        />
      </div>

      <p className="mb-3 flex items-center gap-1.5 text-xs text-gray-400">
        <Trophy className="h-3.5 w-3.5 text-amber-500" />
        已斩 {list.data?.length ?? 0} 个单词 · 这些词不会出现在每日学习中，可随时恢复
      </p>

      <div className="space-y-2">
        {(list.data ?? []).map((w) => (
          <div
            key={w.id}
            className="flex items-center justify-between rounded-2xl bg-white p-4 shadow-sm ring-1 ring-gray-100"
          >
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="font-bold text-gray-900">{w.word}</span>
                <Badge variant="secondary" className="text-xs">
                  {w.pos}
                </Badge>
                {w.masteredAt && (
                  <span className="text-xs text-gray-300">
                    {new Date(w.masteredAt).toLocaleDateString("zh-CN")} 斩
                  </span>
                )}
              </div>
              <p className="mt-0.5 truncate text-sm text-gray-500">{w.definition}</p>
            </div>
            <div className="ml-3 flex shrink-0 gap-2">
              <Button
                size="sm"
                variant="outline"
                className="border-emerald-300 text-emerald-600 hover:bg-emerald-50"
                disabled={setStatus.isPending}
                onClick={() => setStatus.mutate({ id: w.id, status: "learning" })}
              >
                <RotateCcw className="mr-1 h-3.5 w-3.5" />
                恢复学习
              </Button>
              <Button
                size="sm"
                variant="ghost"
                className="text-gray-300 hover:text-red-500"
                disabled={remove.isPending}
                onClick={() => {
                  if (confirm(`确定彻底删除「${w.word}」吗？`)) remove.mutate({ id: w.id });
                }}
              >
                <Trash2 className="h-4 w-4" />
              </Button>
            </div>
          </div>
        ))}
        {list.data?.length === 0 && (
          <p className="py-16 text-center text-gray-400">
            还没有斩掉的单词，加油！
          </p>
        )}
      </div>
    </div>
  );
}
