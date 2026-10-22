import { useState } from "react";
import { trpc } from "@/providers/trpc";
import { BookOpen, Library, CheckCircle2, Upload, GraduationCap, BookOpenText, BookMarked } from "lucide-react";
import StudyPage from "./StudyPage";
import LibraryPage from "./LibraryPage";
import MasteredPage from "./MasteredPage";
import UploadPage from "./UploadPage";
import ReadingPage from "./ReadingPage";
import LookupPage from "./LookupPage";
import { getAccent, setAccent, type Accent } from "@/lib/speech";

type Tab = "study" | "lookup" | "reading" | "library" | "mastered" | "upload";

const TABS: { id: Tab; label: string; icon: typeof BookOpen }[] = [
  { id: "study", label: "学习", icon: BookOpen },
  { id: "lookup", label: "查词", icon: BookMarked },
  { id: "reading", label: "阅读", icon: BookOpenText },
  { id: "library", label: "词库", icon: Library },
  { id: "mastered", label: "已掌握", icon: CheckCircle2 },
  { id: "upload", label: "导入", icon: Upload },
];

export default function Home() {
  const [tab, setTab] = useState<Tab>("study");
  const [accent, setAccentState] = useState<Accent>(getAccent());
  const [practiceRequest, setPracticeRequest] = useState<{ wordIds: number[] } | null>(null);
  const stats = trpc.words.stats.useQuery(undefined, {
    refetchInterval: 30_000,
  });

  function practiceWords(wordIds: number[]) {
    setPracticeRequest({ wordIds });
    setTab("study");
  }

  return (
    <div className="min-h-screen bg-gradient-to-b from-emerald-50 via-white to-white">
      {/* Header */}
      <header className="sticky top-0 z-10 border-b bg-white/80 backdrop-blur">
        <div className="mx-auto flex max-w-3xl items-center justify-between px-4 py-3">
          <div className="flex items-center gap-2">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-500 text-white">
              <GraduationCap className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-lg font-bold leading-tight text-gray-900">
                每日背单词
              </h1>
              <p className="text-xs text-gray-500">AI 出题 · 遗忘曲线复习</p>
            </div>
          </div>
          <div className="flex items-center gap-3 text-xs sm:text-sm">
            {stats.data && (
              <>
                <span className="text-gray-500">
                  词库 <b className="text-gray-900">{stats.data.total}</b>
                </span>
                <span className="text-gray-500">
                  待学 <b className="text-emerald-600">{stats.data.learning}</b>
                </span>
                <span className="text-gray-500">
                  已斩 <b className="text-amber-600">{stats.data.mastered}</b>
                </span>
              </>
            )}
            <button
              onClick={() => {
                const next: Accent = accent === "us" ? "uk" : "us";
                setAccent(next);
                setAccentState(next);
              }}
              title="切换发音口音"
              className="rounded-lg bg-gray-100 px-2 py-1 text-xs font-bold text-gray-500 transition-colors hover:bg-gray-200"
            >
              {accent === "us" ? "🇺🇸 美音" : "🇬🇧 英音"}
            </button>
          </div>
        </div>
        {/* Tabs */}
        <nav className="mx-auto flex max-w-3xl px-2">
          {TABS.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              onClick={() => setTab(id)}
              className={`flex flex-1 items-center justify-center gap-1.5 border-b-2 px-2 py-2.5 text-sm font-medium transition-colors ${
                tab === id
                  ? "border-emerald-500 text-emerald-600"
                  : "border-transparent text-gray-500 hover:text-gray-800"
              }`}
            >
              <Icon className="h-4 w-4" />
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
          />
        )}
        {tab === "reading" && <ReadingPage onPracticeWords={practiceWords} />}
        {tab === "lookup" && <LookupPage />}
        {tab === "library" && <LibraryPage />}
        {tab === "mastered" && <MasteredPage />}
        {tab === "upload" && <UploadPage />}
      </main>
    </div>
  );
}
