import { useRef, useState } from "react";
import * as XLSX from "xlsx";
import { trpc } from "@/providers/trpc";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import {
  Upload,
  FileSpreadsheet,
  Loader2,
  CheckCircle2,
  ClipboardPaste,
  Sparkles,
  TriangleAlert,
} from "lucide-react";

type ParsedWord = { word: string; pos: string; definition: string };

type ParseOutcome = {
  entries: ParsedWord[];
  rejected: string[];
  source: "ai" | "fallback";
};

/** Find the column index whose header looks like one of the given names. */
function findCol(header: string[], names: string[], fallback: number) {
  const idx = header.findIndex((h) =>
    names.some((n) => h.toLowerCase().includes(n)),
  );
  return idx === -1 ? fallback : idx;
}

const PLACEHOLDER = `每行一个词，格式随意，AI 会自动整理，例如：

abandon  v.  放弃，抛弃
take off  起飞；脱下
ubiquitous
3. resilient  adj.  能复原的；有弹性的`;

export default function UploadPage() {
  const fileRef = useRef<HTMLInputElement>(null);
  const [mode, setMode] = useState<"paste" | "file">("paste");
  const [rawText, setRawText] = useState("");
  const [parsed, setParsed] = useState<ParsedWord[]>([]);
  const [outcome, setOutcome] = useState<ParseOutcome | null>(null);
  const [sourceName, setSourceName] = useState("");
  const [parseError, setParseError] = useState("");
  const [result, setResult] = useState<{ added: number; skipped: number } | null>(null);

  const utils = trpc.useUtils();
  const bulkAdd = trpc.words.bulkAdd.useMutation({
    onSuccess: (res) => {
      setResult(res);
      setParsed([]);
      setOutcome(null);
      setSourceName("");
      utils.words.list.invalidate();
      utils.words.stats.invalidate();
    },
  });
  const aiParse = trpc.words.aiParse.useMutation({
    onSuccess: (res) => {
      setResult(null);
      setOutcome(res);
      setParsed(res.entries);
      setSourceName("粘贴的文本");
      if (res.entries.length === 0) {
        setParseError(
          res.source === "fallback"
            ? "没有识别出「单词 - 释义」格式的内容（AI 未配置时只支持这种格式）"
            : "AI 没有从这段文本里识别出有效的英语单词，请检查内容",
        );
      } else {
        setParseError("");
      }
    },
  });

  async function handleParse() {
    setParseError("");
    setResult(null);
    if (!rawText.trim()) {
      setParseError("请先粘贴一些内容");
      return;
    }
    aiParse.mutate({ text: rawText });
  }

  async function handleFile(file: File) {
    setParseError("");
    setResult(null);
    try {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf);
      const ws = wb.Sheets[wb.SheetNames[0]];
      const rows = XLSX.utils.sheet_to_json<string[]>(ws, { header: 1 });
      if (rows.length < 2) {
        setParseError("表格内容为空");
        return;
      }
      const header = (rows[0] ?? []).map((h) => String(h ?? ""));
      const colWord = findCol(header, ["单词", "word"], 1);
      const colPos = findCol(header, ["词性", "pos"], 2);
      const colDef = findCol(header, ["释义", "definition", "meaning"], 3);

      const out: ParsedWord[] = [];
      const seen = new Set<string>();
      for (const row of rows.slice(1)) {
        const word = String(row[colWord] ?? "").trim();
        const definition = String(row[colDef] ?? "").trim();
        if (!word || !definition) continue;
        const key = word.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({
          word,
          pos: String(row[colPos] ?? "").trim(),
          definition,
        });
      }
      if (out.length === 0) {
        setParseError("没有解析到有效单词，请检查表格列（需包含 单词 / 词性 / 释义）");
        return;
      }
      setParsed(out);
      setOutcome({ entries: out, rejected: [], source: "fallback" });
      setSourceName(file.name);
    } catch {
      setParseError("文件解析失败，请上传 .xlsx / .xls / .csv 文件");
    }
  }

  return (
    <div className="mx-auto max-w-xl">
      {/* Mode switch */}
      <div className="mb-4 flex rounded-2xl bg-gray-100 p-1">
        {(
          [
            { id: "paste", label: "直接粘贴", icon: ClipboardPaste },
            { id: "file", label: "上传表格", icon: FileSpreadsheet },
          ] as const
        ).map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            onClick={() => setMode(id)}
            className={`flex flex-1 items-center justify-center gap-1.5 rounded-xl py-2.5 text-sm font-medium transition-all ${
              mode === id
                ? "bg-white text-emerald-600 shadow-sm"
                : "text-gray-500 hover:text-gray-800"
            }`}
          >
            <Icon className="h-4 w-4" />
            {label}
          </button>
        ))}
      </div>

      {mode === "paste" ? (
        <Card className="mb-4">
          <CardContent className="p-6">
            <h2 className="mb-1 text-lg font-bold text-gray-900">粘贴单词，AI 整理</h2>
            <p className="mb-4 text-sm text-gray-500">
              随手把单词贴进来即可：一行一个，带不带释义、词性、中文都行，
              AI 会统一整理成规范的「单词 + 词性 + 英文释义」，确认后入库。
            </p>
            <Textarea
              value={rawText}
              onChange={(e) => setRawText(e.target.value)}
              placeholder={PLACEHOLDER}
              rows={10}
              className="mb-3 rounded-xl font-mono text-sm"
            />
            <div className="flex items-center justify-between gap-3">
              <span className="text-xs text-gray-400">
                {rawText.trim() ? `${rawText.trim().split(/\r?\n/).filter(Boolean).length} 行` : "最多约 300 个词"}
              </span>
              <Button
                className="rounded-xl bg-emerald-500 font-bold hover:bg-emerald-600"
                disabled={aiParse.isPending || !rawText.trim()}
                onClick={handleParse}
              >
                {aiParse.isPending ? (
                  <>
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    AI 整理中…
                  </>
                ) : (
                  <>
                    <Sparkles className="mr-2 h-4 w-4" />
                    AI 整理
                  </>
                )}
              </Button>
            </div>
            {aiParse.isPending && (
              <p className="mt-3 text-xs text-gray-400">
                内容较多时需要几秒到十几秒，请稍候
              </p>
            )}
            {parseError && <p className="mt-3 text-sm text-red-500">{parseError}</p>}
          </CardContent>
        </Card>
      ) : (
        <Card className="mb-4">
          <CardContent className="p-6">
            <h2 className="mb-1 text-lg font-bold text-gray-900">导入单词表</h2>
            <p className="mb-5 text-sm text-gray-500">
              支持 .xlsx / .xls / .csv，需包含「单词、词性、释义」三列（释义建议用英文，这样 AI
              出的选择题选项更地道）。
            </p>

            <input
              ref={fileRef}
              type="file"
              accept=".xlsx,.xls,.csv"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) handleFile(f);
                e.target.value = "";
              }}
            />
            <button
              onClick={() => fileRef.current?.click()}
              className="flex w-full flex-col items-center rounded-2xl border-2 border-dashed border-gray-200 bg-gray-50 py-10 transition-colors hover:border-emerald-300 hover:bg-emerald-50"
            >
              <FileSpreadsheet className="mb-2 h-8 w-8 text-gray-300" />
              <span className="text-sm font-medium text-gray-500">
                点击选择表格文件
              </span>
            </button>

            {parseError && (
              <p className="mt-3 text-sm text-red-500">{parseError}</p>
            )}
          </CardContent>
        </Card>
      )}

      {parsed.length > 0 && (
        <Card className="mb-4">
          <CardContent className="p-6">
            <p className="mb-3 text-sm font-medium text-gray-700">
              已从 <b>{sourceName}</b> 整理出{" "}
              <b className="text-emerald-600">{parsed.length}</b> 个单词
              {outcome && (
                <Badge
                  variant="secondary"
                  className="ml-2 bg-emerald-50 text-emerald-700"
                >
                  {outcome.source === "ai" ? "AI 整理" : "本地解析"}
                </Badge>
              )}
              ：
            </p>
            <div className="mb-4 max-h-64 space-y-1.5 overflow-y-auto rounded-xl bg-gray-50 p-3">
              {parsed.slice(0, 50).map((w, i) => (
                <div key={i} className="flex items-baseline gap-2 text-sm">
                  <span className="font-bold text-gray-800">{w.word}</span>
                  <Badge variant="secondary" className="text-[10px]">
                    {w.pos || "—"}
                  </Badge>
                  <span className="truncate text-gray-500">{w.definition}</span>
                </div>
              ))}
              {parsed.length > 50 && (
                <p className="pt-1 text-xs text-gray-400">
                  … 以及另外 {parsed.length - 50} 个
                </p>
              )}
            </div>
            {outcome && outcome.rejected.length > 0 && (
              <div className="mb-4 flex items-start gap-2 rounded-xl bg-amber-50 p-3 text-xs text-amber-800">
                <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
                <div>
                  有 {outcome.rejected.length} 行没能识别：
                  {outcome.rejected.slice(0, 5).map((r) => (
                    <span key={r} className="mx-1 font-mono">「{r}」</span>
                  ))}
                  {outcome.rejected.length > 5 && "…"}
                </div>
              </div>
            )}
            <Button
              className="w-full rounded-xl bg-emerald-500 font-bold hover:bg-emerald-600"
              disabled={bulkAdd.isPending}
              onClick={() => bulkAdd.mutate({ words: parsed })}
            >
              {bulkAdd.isPending ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  正在导入…
                </>
              ) : (
                <>
                  <Upload className="mr-2 h-4 w-4" />
                  确认导入 {parsed.length} 个单词
                </>
              )}
            </Button>
            {bulkAdd.isError && (
              <p className="mt-2 text-sm text-red-500">
                导入失败：{bulkAdd.error.message}
              </p>
            )}
          </CardContent>
        </Card>
      )}

      {result && (
        <div className="flex items-start gap-3 rounded-2xl bg-emerald-50 p-4 text-sm text-emerald-800">
          <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-500" />
          <div>
            <p className="font-bold">导入成功！</p>
            <p>
              新增 {result.added} 个单词
              {result.skipped > 0 && `，跳过 ${result.skipped} 个重复单词`}
              。它们已加入待学列表，下次学习时 AI 会自动为它们出题。
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
