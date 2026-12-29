import { useState } from "react";
import { trpc } from "@/providers/trpc";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Search, RotateCcw, Trash2, Trophy } from "lucide-react";

export type MasteredPageProps = {
  /** 嵌入到词库管理分段中渲染：去掉外层标题，搜索与恢复保持单行紧凑 */
  embedded?: boolean;
  /** 恢复学习 / 删除后通知父级联动刷新 */
  onMutated?: () => void;
};

export default function MasteredPage({ embedded = false, onMutated }: MasteredPageProps = {}) {
  const [search, setSearch] = useState("");
  const utils = trpc.useUtils();
  const list = trpc.words.list.useQuery({ status: "mastered", search });
  const invalidate = () => {
    void utils.words.list.invalidate();
    void utils.words.stats.invalidate();
    onMutated?.();
  };
  const setStatus = trpc.words.setStatus.useMutation({ onSuccess: invalidate });
  const remove = trpc.words.remove.useMutation({ onSuccess: invalidate });

  return (
    <div>
      {!embedded && (
        <div className="mb-4 flex items-baseline gap-2">
          <h2 className="text-lg font-bold text-primary-ink">已掌握词库</h2>
          <span className="text-xs text-secondary-ink">
            这些词不会出现在每日学习中，可随时恢复
          </span>
        </div>
      )}

      <div className="relative mb-3">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-secondary-ink" />
        <Input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="搜索已掌握的单词…"
          className="h-9 rounded-xl pl-9"
        />
      </div>

      <p className="mb-3 flex flex-nowrap items-center gap-1.5 text-xs text-secondary-ink">
        <Trophy className="h-3.5 w-3.5 shrink-0 text-[var(--accent-amber)]" />
        <span className="tabular-nums shrink-0">已斩 {list.data?.length ?? 0} 个单词</span>
        {!embedded && (
          <span className="truncate">· 这些词不会出现在每日学习中，可随时恢复</span>
        )}
      </p>

      <div className="space-y-2">
        {(list.data ?? []).map((w) => (
          <div
            key={w.id}
            className="surface-card flex items-center justify-between p-3.5"
          >
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="font-bold text-primary-ink">{w.word}</span>
                <Badge variant="secondary" className="text-xs">
                  {w.pos}
                </Badge>
                {w.masteredAt && (
                  <span className="tabular-nums text-xs text-secondary-ink">
                    {new Date(w.masteredAt).toLocaleDateString("zh-CN")} 斩
                  </span>
                )}
              </div>
              <p className="mt-0.5 truncate text-sm text-secondary-ink">{w.definition}</p>
            </div>
            <div className="ml-3 flex shrink-0 gap-2">
              <Button
                size="sm"
                variant="outline"
                className="h-8 border-[var(--brand-primary)]/40 px-2.5 text-[var(--brand-primary-hover)] hover:bg-[var(--brand-soft)]"
                disabled={setStatus.isPending}
                onClick={() => setStatus.mutate({ id: w.id, status: "learning" })}
              >
                <RotateCcw className="mr-1 h-3.5 w-3.5" />
                恢复学习
              </Button>
              <Button
                size="sm"
                variant="ghost"
                className="h-8 w-8 shrink-0 p-0 text-secondary-ink hover:text-[var(--accent-danger)]"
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
          <p className="py-16 text-center text-secondary-ink">
            还没有斩掉的单词，加油！
          </p>
        )}
      </div>
    </div>
  );
}
