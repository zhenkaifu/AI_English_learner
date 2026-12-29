import { useRef, useState } from "react";
import * as XLSX from "xlsx";
import { toast } from "sonner";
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

export type UploadPageProps = {
  /** 嵌入到词库管理分段中渲染：去掉冗余标题，保留批量导入与 AI 解析 */
  embedded?: boolean;
  /** 导入成功后通知父级联动刷新 */
  onMutated?: () => void;
};

export default function UploadPage({ embedded = false, onMutated }: UploadPageProps = {}) {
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
      setRawText("");
      void utils.words.list.invalidate();
      void utils.words.stats.invalidate();
      onMutated?.();
      toast.success(
        res.skipped > 0
          ? `导入完成：新增 ${res.added} 个单词，跳过 ${res.skipped} 个重复单词`
          : `导入完成：新增 ${res.added} 个单词`,
      );
    },
    onError: (e) => {
      setParseError(`导入失败：${e.message}`);
      toast.error(`导入失败：${e.message}`);
    },
  });
  const aiParse = trpc.words.aiParse.useMutation({
    onSuccess: (res) => {
      setResult(null);
      setOutcome(res);
      setParsed(res.entries);
      setSourceName("粘贴的文本");
      if (res.entries.length === 0) {
        const msg =
          res.source === "fallback"
            ? "没有识别出「单词 - 释义」格式的内容（AI 未配置时只支持这种格式）"
            : "AI 没有从这段文本里识别出有效的英语单词，请检查内容";
        setParseError(msg);
        toast.error(msg);
      } else {
        setParseError("");
        toast.success(
          `AI 整理完成：识别出 ${res.entries.length} 个单词` +
            (res.rejected.length > 0 ? `，${res.rejected.length} 行未能识别` : "") +
            "，请确认后导入",
        );
      }
    },
    onError: (e) => {
      const msg = `AI 整理失败：${e.message}`;
      setParseError(msg);
      toast.error(msg);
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
      setParseError("");
      toast.success(`已从「${file.name}」解析出 ${out.length} 个单词，请确认后导入`);
    } catch {
      const msg = "文件解析失败，请上传 .xlsx / .xls / .csv 文件";
      setParseError(msg);
      toast.error(msg);
    }
  }

  return (
    <div className={embedded ? "w-full" : "mx-auto max-w-xl"}>
      {!embedded && (
        <div className="mb-4 flex items-baseline gap-2">
          <h2 className="text-lg font-bold text-primary-ink">批量导入</h2>
          <span className="text-xs text-secondary-ink">
            粘贴文本由 AI 整理，或上传表格文件，确认后入库
          </span>
        </div>
      )}

      {/* Mode switch */}
      <div className="surface-subtle mb-4 flex flex-nowrap gap-1 p-1">
        {(
          [
            { id: "paste", label: "直接粘贴", icon: ClipboardPaste },
            { id: "file", label: "上传表格", icon: FileSpreadsheet },
          ] as const
        ).map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            aria-pressed={mode === id}
            data-active={mode === id}
            onClick={() => setMode(id)}
            className={`flex flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-[calc(var(--radius-control)-4px)] px-3 py-2 text-sm font-semibold transition-colors ${
              mode === id
                ? "bg-[var(--surface-card)] text-[var(--brand-primary-hover)] shadow-sm"
                : "text-secondary-ink hover:text-primary-ink"
            }`}
          >
            <Icon className="h-4 w-4 shrink-0" />
            {label}
          </button>
        ))}
      </div>

      {mode === "paste" ? (
        <Card className="mb-4">
          <CardContent className="p-6">
            {!embedded && (
              <h2 className="mb-1 text-lg font-bold text-primary-ink">粘贴单词，AI 整理</h2>
            )}
            <p className="mb-4 text-sm text-secondary-ink">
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
            <div className="flex flex-nowrap items-center justify-between gap-3">
              <span className="tabular-nums shrink-0 text-xs text-secondary-ink">
                {rawText.trim() ? `${rawText.trim().split(/\r?\n/).filter(Boolean).length} 行` : "最多约 300 个词"}
              </span>
              <Button
                className="btn-brand shrink-0 rounded-xl"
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
              <p className="mt-3 text-xs text-secondary-ink">
                内容较多时需要几秒到十几秒，请稍候
              </p>
            )}
            {parseError && (
              <p className="mt-3 text-sm text-[var(--accent-danger)]">{parseError}</p>
            )}
          </CardContent>
        </Card>
      ) : (
        <Card className="mb-4">
          <CardContent className="p-6">
            {!embedded && (
              <h2 className="mb-1 text-lg font-bold text-primary-ink">导入单词表</h2>
            )}
            <p className="mb-5 text-sm text-secondary-ink">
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
              type="button"
              onClick={() => fileRef.current?.click()}
              className="flex w-full flex-col items-center rounded-[var(--radius-card)] border border-dashed border-[var(--border-subtle)] bg-[var(--surface-subtle)] py-10 transition-colors hover:border-[var(--brand-primary)] hover:bg-[var(--brand-soft)]"
            >
              <FileSpreadsheet className="mb-2 h-8 w-8 text-secondary-ink" />
              <span className="text-sm font-medium text-secondary-ink">
                点击选择表格文件
              </span>
            </button>

            {parseError && (
              <p className="mt-3 text-sm text-[var(--accent-danger)]">{parseError}</p>
            )}
          </CardContent>
        </Card>
      )}

      {parsed.length > 0 && (
        <Card className="mb-4">
          <CardContent className="p-6">
            <p className="mb-3 flex flex-nowrap items-center gap-1.5 text-sm font-medium text-primary-ink">
              <span className="min-w-0 truncate">
                已从 <b>{sourceName}</b> 整理出
              </span>
              <b className="tabular-nums shrink-0 text-[var(--brand-primary-hover)]">
                {parsed.length}
              </b>
              <span className="shrink-0">个单词</span>
              {outcome && (
                <Badge
                  variant="secondary"
                  className="shrink-0 bg-[var(--brand-soft)] text-[var(--brand-primary-hover)]"
                >
                  {outcome.source === "ai" ? "AI 整理" : "本地解析"}
                </Badge>
              )}
            </p>
            <div className="surface-subtle mb-4 max-h-64 space-y-1.5 overflow-y-auto p-3">
              {parsed.slice(0, 50).map((w, i) => (
                <div key={i} className="flex items-baseline gap-2 text-sm">
                  <span className="font-bold text-primary-ink">{w.word}</span>
                  <Badge variant="secondary" className="shrink-0 text-[10px]">
                    {w.pos || "—"}
                  </Badge>
                  <span className="truncate text-secondary-ink">{w.definition}</span>
                </div>
              ))}
              {parsed.length > 50 && (
                <p className="tabular-nums pt-1 text-xs text-secondary-ink">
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
              className="btn-brand w-full rounded-xl"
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
              <p className="mt-2 text-sm text-[var(--accent-danger)]">
                导入失败：{bulkAdd.error.message}
              </p>
            )}
          </CardContent>
        </Card>
      )}

      {result && (
        <div className="surface-card flex items-start gap-3 p-4 text-sm text-primary-ink">
          <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-[var(--brand-primary)]" />
          <div className="min-w-0">
            <p className="font-bold">导入成功！</p>
            <p className="mt-0.5 flex flex-wrap items-baseline gap-x-1.5 text-secondary-ink">
              <span className="tabular-nums shrink-0">
                新增 <b className="text-[var(--brand-primary-hover)]">{result.added}</b> 个单词
              </span>
              {result.skipped > 0 && (
                <span className="tabular-nums shrink-0">
                  · 跳过 <b className="text-[var(--accent-amber)]">{result.skipped}</b> 个重复单词
                </span>
              )}
              <span>· 已加入待学列表，下次学习时 AI 会自动为它们出题。</span>
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
