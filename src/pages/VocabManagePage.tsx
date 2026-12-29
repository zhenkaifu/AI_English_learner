import { useCallback, useEffect, useState } from "react";
import { trpc } from "@/providers/trpc";
import { BookOpen, CheckCircle2, Upload } from "lucide-react";
import LibraryPage from "./LibraryPage";
import MasteredPage from "./MasteredPage";
import UploadPage from "./UploadPage";

export type VocabTab = "learning" | "mastered" | "import";

const VOCAB_TABS: {
  id: VocabTab;
  label: string;
  icon: typeof BookOpen;
}[] = [
  { id: "learning", label: "待学词库", icon: BookOpen },
  { id: "mastered", label: "已掌握", icon: CheckCircle2 },
  { id: "import", label: "批量导入", icon: Upload },
];

export type VocabManagePageProps = {
  /** 受控子标签：传入时由父级决定当前分段 */
  tab?: VocabTab;
  /** 初始子标签（非受控模式） */
  initialTab?: VocabTab;
  /** 分段切换回调 */
  onTabChange?: (tab: VocabTab) => void;
};

export default function VocabManagePage({
  tab,
  initialTab = "learning",
  onTabChange,
}: VocabManagePageProps) {
  const [innerTab, setInnerTab] = useState<VocabTab>(initialTab);
  const active = tab ?? innerTab;

  const utils = trpc.useUtils();
  const stats = trpc.words.stats.useQuery(undefined, { refetchInterval: 30_000 });

  /** 跨标签统一刷新：待学 / 已掌握列表 + 统计（含分段实时词数） */
  const invalidateAll = useCallback(() => {
    void utils.words.list.invalidate();
    void utils.words.stats.invalidate();
  }, [utils]);

  // 切换分段时刷新相关词库查询，避免看到过期数据
  useEffect(() => {
    invalidateAll();
  }, [active, invalidateAll]);

  // 斩词 / 恢复待学 / 批量导入后：列表与三标签计数同步刷新
  const handleMutated = useCallback(() => {
    invalidateAll();
  }, [invalidateAll]);

  function select(next: VocabTab) {
    if (next === active) return;
    if (tab === undefined) setInnerTab(next);
    onTabChange?.(next);
  }

  const counts: Record<VocabTab, number | undefined> = {
    learning: stats.data?.learning,
    mastered: stats.data?.mastered,
    import: undefined,
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <div
          className="segmented"
          role="tablist"
          aria-label="词库管理分段"
        >
          {VOCAB_TABS.map(({ id, label, icon: Icon }) => {
            const count = counts[id];
            return (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={active === id}
                data-active={active === id}
                onClick={() => select(id)}
                className="segmented-item"
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span>{label}</span>
                {count !== undefined && (
                  <span className="tabular-nums shrink-0 rounded-full bg-[var(--surface-subtle)] px-1.5 text-[11px] font-semibold leading-5 text-secondary-ink">
                    {count}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      <div>
        {active === "learning" && (
          <LibraryPage embedded onMutated={handleMutated} />
        )}
        {active === "mastered" && (
          <MasteredPage embedded onMutated={handleMutated} />
        )}
        {active === "import" && (
          <UploadPage embedded onMutated={handleMutated} />
        )}
      </div>
    </div>
  );
}
