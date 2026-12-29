import { useEffect, useState } from "react";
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

  // 切换分段时刷新相关词库查询，避免看到过期数据
  useEffect(() => {
    void utils.words.list.invalidate();
    void utils.words.stats.invalidate();
  }, [active, utils]);

  function select(next: VocabTab) {
    if (next === active) return;
    if (tab === undefined) setInnerTab(next);
    onTabChange?.(next);
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <div
          className="segmented"
          role="tablist"
          aria-label="词库管理分段"
        >
          {VOCAB_TABS.map(({ id, label, icon: Icon }) => (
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
              {label}
            </button>
          ))}
        </div>
      </div>

      <div>
        {active === "learning" && <LibraryPage />}
        {active === "mastered" && <MasteredPage />}
        {active === "import" && <UploadPage />}
      </div>
    </div>
  );
}
