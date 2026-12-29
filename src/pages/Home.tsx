import { useState } from "react";
import { trpc } from "@/providers/trpc";
import { BookOpen, BookMarked, Library, GraduationCap, Puzzle } from "lucide-react";
import StudyPage from "./StudyPage";
import ExtensionGuideDialog from "@/components/ExtensionGuideDialog";
import LookupPage from "./LookupPage";
import VocabManagePage, { type VocabTab } from "./VocabManagePage";
import { getAccent, setAccent, type Accent } from "@/lib/speech";
import "@/App.css";

type Tab = "study" | "lookup" | "vocab";

const TABS: { id: Tab; label: string; icon: typeof BookOpen }[] = [
  { id: "study", label: "学习", icon: BookOpen },
  { id: "lookup", label: "查词", icon: BookMarked },
  { id: "vocab", label: "词库管理", icon: Library },
];

export default function Home() {
  const [tab, setTab] = useState<Tab>("study");
  const [vocabTab, setVocabTab] = useState<VocabTab>("learning");
  const [accent, setAccentState] = useState<Accent>(getAccent());
  const [practiceRequest, setPracticeRequest] = useState<{ wordIds: number[] } | null>(null);
  const [extGuideOpen, setExtGuideOpen] = useState(false);
  const stats = trpc.words.stats.useQuery(undefined, {
    refetchInterval: 30_000,
  });

  return (
    <div className="app-canvas">
      {/* Header */}
      <header
        className="sticky top-0 z-10 backdrop-blur"
        style={{
          backgroundColor: "rgba(255, 255, 255, 0.86)",
          borderBottom: "1px solid var(--border-subtle)",
        }}
      >
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-3 px-4 py-3">
          <div className="flex min-w-0 items-center gap-2">
            <div
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-white"
              style={{ backgroundColor: "var(--brand-primary)" }}
            >
              <GraduationCap className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <h1
                className="truncate text-lg font-bold leading-tight"
                style={{ color: "var(--text-primary)" }}
              >
                每日背单词
              </h1>
              <p className="truncate text-xs" style={{ color: "var(--text-secondary)" }}>
                AI 出题 · 遗忘曲线复习
              </p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2 sm:gap-3">
            {stats.data && (
              <div className="flex items-center gap-2 text-xs sm:gap-3 sm:text-sm">
                <span className="stat-chip">
                  词库 <b>{stats.data.total}</b>
                </span>
                <span className="stat-chip">
                  待学 <b style={{ color: "var(--brand-primary-hover)" }}>{stats.data.learning}</b>
                </span>
                <span className="stat-chip">
                  已斩 <b style={{ color: "var(--accent-amber)" }}>{stats.data.mastered}</b>
                </span>
              </div>
            )}
            <button
              type="button"
              onClick={() => setExtGuideOpen(true)}
              title="划词插件引导与连通检测"
              aria-haspopup="dialog"
              className="ext-entry-btn whitespace-nowrap"
            >
              <Puzzle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              插件
            </button>
            <button
              onClick={() => {
                const next: Accent = accent === "us" ? "uk" : "us";
                setAccent(next);
                setAccentState(next);
              }}
              title="切换发音口音"
              className="whitespace-nowrap rounded-lg px-2 py-1 text-xs font-bold transition-colors"
              style={{
                backgroundColor: "var(--surface-subtle)",
                border: "1px solid var(--border-subtle)",
                color: "var(--text-secondary)",
              }}
            >
              {accent === "us" ? "🇺🇸 美音" : "🇬🇧 英音"}
            </button>
          </div>
        </div>
        {/* Tabs：学习 / 查词 / 词库管理 三入口 */}
        <nav className="mx-auto flex max-w-3xl px-2" role="tablist" aria-label="主导航">
          {TABS.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              role="tab"
              aria-selected={tab === id}
              data-active={tab === id}
              onClick={() => setTab(id)}
              className="nav-tab"
            >
              <Icon className="h-4 w-4 shrink-0" />
              {label}
            </button>
          ))}
        </nav>
      </header>

      <main className="mx-auto max-w-3xl px-4 py-6">
        {tab === "study" && (
          <StudyPage
            practiceRequest={practiceRequest}
            onPracticeConsumed={() => setPracticeRequest(null)}
            onNavigateToImport={() => {
              setVocabTab("import");
              setTab("vocab");
            }}
          />
        )}
        {tab === "lookup" && <LookupPage />}
        {tab === "vocab" && (
          <VocabManagePage tab={vocabTab} onTabChange={setVocabTab} />
        )}
      </main>

      <ExtensionGuideDialog open={extGuideOpen} onOpenChange={setExtGuideOpen} />
    </div>
  );
}
