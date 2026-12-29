import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Loader2,
  Puzzle,
  RefreshCw,
  XCircle,
} from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

/** 后端健康检查地址（与 extension/README.md 中「测试连接」一致）。 */
const HEALTH_ENDPOINT = "/api/ext/health";
/** 单次连通检测超时时间（毫秒）。 */
const HEALTH_TIMEOUT_MS = 6000;

type HealthState = "checking" | "ready" | "error";

interface HealthResult {
  state: HealthState;
  /** 中文排查提示，仅在 error 态展示。 */
  message?: string;
}

interface Step {
  title: string;
  detail: string;
}

/** Chrome / Edge 三步加载步骤，严格对齐 extension/README.md。 */
const CHROME_STEPS: Step[] = [
  {
    title: "打开扩展管理页",
    detail: "打开 chrome://extensions/，打开右上角「开发者模式」开关。",
  },
  {
    title: "加载已解压的扩展程序",
    detail: "点击「加载已解压的扩展程序」，选择本仓库的 extension 目录。",
  },
  {
    title: "固定到工具栏",
    detail:
      "点击工具栏的拼图图标，把「WordQuest 划词助手」固定（Pin）到工具栏，即可看到 ON 徽标。",
  },
];

const EDGE_STEPS: Step[] = [
  {
    title: "打开扩展管理页",
    detail: "打开 edge://extensions/，打开左侧「开发人员模式」开关。",
  },
  {
    title: "加载解压缩的扩展",
    detail: "点击「加载解压缩的扩展」，选择本仓库的 extension 目录。",
  },
  {
    title: "在工具栏中显示",
    detail: "点击工具栏「扩展」图标，把「WordQuest 划词助手」设为「在工具栏中显示」。",
  },
];

/** 使用提示：网页划词 + Popup 控制面板。 */
const USAGE_TIPS: string[] = [
  "在任意网页划选英文单词或短语，浮层会一键查词并加入 WordQuest 生词本，自动记录网页原句。",
  "点击工具栏扩展图标打开控制面板：划词总开关、当前网站屏蔽、后端服务地址三段设置。",
  "后端服务地址默认 http://localhost:3000，可改为线上地址（必须以 http:// 或 https:// 开头），点击「测试连接」验证连通性。",
  "修改 extension/ 下任意文件后，回到扩展管理页点击该扩展卡片上的「刷新 / 重新加载」即可生效。",
];

/** 常见问题自查，对齐 extension/README.md「常见连通排查」。 */
const FAQ_ITEMS: { symptom: string; cause: string; fix: string }[] = [
  {
    symptom: "提示「服务未启动」",
    cause: "后端未运行，或端口不是 3000",
    fix: "在仓库根目录启动后端服务，确认端口与面板地址一致",
  },
  {
    symptom: "提示「地址无效或请求失败」",
    cause: "地址写错、域名不可达、HTTPS 证书异常",
    fix: "检查地址拼写与协议，浏览器直接访问 {地址}/api/ext/health 验证",
  },
  {
    symptom: "提示「请求超时」",
    cause: "后端响应过慢或网络不通",
    fix: "稍后重试，或检查代理 / 防火墙设置",
  },
  {
    symptom: "划词无反应",
    cause: "总开关关闭，或当前站点被屏蔽",
    fix: "打开面板确认总开关为「启用划词」，并检查当前站点是否已屏蔽",
  },
  {
    symptom: "面板显示「非网页」",
    cause: "当前标签页是 chrome:// 等内部页面",
    fix: "切换到普通 http/https 网页后再操作",
  },
  {
    symptom: "修改代码后无变化",
    cause: "扩展未重新加载",
    fix: "在扩展管理页点击该扩展的「刷新 / 重新加载」",
  },
];

export interface ExtensionGuideDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export default function ExtensionGuideDialog({
  open,
  onOpenChange,
}: ExtensionGuideDialogProps) {
  const [health, setHealth] = useState<HealthResult>({ state: "checking" });
  const [copied, setCopied] = useState(false);
  const requestIdRef = useRef(0);
  const copyTimerRef = useRef<number | null>(null);

  const checkHealth = useCallback(async (markChecking = true) => {
    const requestId = ++requestIdRef.current;
    if (markChecking) setHealth({ state: "checking" });

    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), HEALTH_TIMEOUT_MS);

    try {
      const res = await fetch(HEALTH_ENDPOINT, {
        method: "GET",
        headers: { Accept: "application/json" },
        signal: controller.signal,
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const data: unknown = await res.json();
      const ok =
        typeof data === "object" && data !== null && (data as { ok?: unknown }).ok === true;
      if (!ok) {
        throw new Error("响应格式异常");
      }
      if (requestId === requestIdRef.current) {
        setHealth({ state: "ready" });
      }
    } catch (err) {
      if (requestId !== requestIdRef.current) return;
      const aborted = err instanceof DOMException && err.name === "AbortError";
      setHealth({
        state: "error",
        message: aborted
          ? "请求超时：后端响应过慢或网络不通，请稍后重试，或检查代理 / 防火墙设置。"
          : "地址无效或请求失败：请确认后端服务已启动（默认 http://localhost:3000），并在浏览器直接访问 /api/ext/health 验证。",
      });
    } finally {
      window.clearTimeout(timer);
    }
  }, []);

  // 打开弹窗时自动检测一次连通状态（异步触发，避免在 effect 内同步 setState）
  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => {
      void checkHealth(false);
    }, 0);
    return () => {
      window.clearTimeout(timer);
      requestIdRef.current += 1;
    };
  }, [open, checkHealth]);

  useEffect(
    () => () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    },
    [],
  );

  const handleCopy = useCallback(async (text: string) => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const el = document.createElement("textarea");
        el.value = text;
        el.style.position = "fixed";
        el.style.opacity = "0";
        document.body.appendChild(el);
        el.select();
        document.execCommand("copy");
        document.body.removeChild(el);
      }
      setCopied(true);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  }, []);

  const statusLabel =
    health.state === "checking"
      ? "检测中…"
      : health.state === "ready"
        ? "插件接口已就绪"
        : "未连通";

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="ext-dialog">
        <DialogHeader className="ext-dialog-header">
          <div className="ext-dialog-title-row">
            <span className="ext-dialog-badge" aria-hidden="true">
              <Puzzle className="h-4 w-4" />
            </span>
            <div className="ext-dialog-heading">
              <DialogTitle className="ext-dialog-title">划词插件引导</DialogTitle>
              <DialogDescription className="ext-dialog-desc">
                在任意网页划选英文单词，一键查词并加入 WordQuest 生词本。
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        {/* 连通状态胶囊 + 手动重试 */}
        <div className="ext-status-bar">
          <span className="ext-status-pill" data-state={health.state} role="status">
            {health.state === "checking" && (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            )}
            {health.state === "ready" && <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />}
            {health.state === "error" && <XCircle className="h-3.5 w-3.5" aria-hidden="true" />}
            {statusLabel}
          </span>
          <button
            type="button"
            className="ext-retry-btn"
            onClick={() => void checkHealth()}
            disabled={health.state === "checking"}
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            重新检测
          </button>
        </div>

        {health.state === "error" && health.message && (
          <p className="ext-status-error" role="alert">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{health.message}</span>
          </p>
        )}

        {/* 滚动内容区：三步加载 / 使用提示 / 常见问题自查 */}
        <div className="ext-scroll">
          <section className="ext-section">
            <h3 className="ext-section-title">一、三步加载（Chrome）</h3>
            <div className="ext-address-row">
              <code className="ext-address">chrome://extensions/</code>
              <button
                type="button"
                className="ext-copy-btn"
                onClick={() => void handleCopy("chrome://extensions/")}
              >
                {copied ? (
                  <Check className="h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                {copied ? "已复制" : "复制地址"}
              </button>
            </div>
            <ol className="ext-steps">
              {CHROME_STEPS.map((step, index) => (
                <li key={step.title} className="ext-step">
                  <span className="ext-step-index" aria-hidden="true">
                    {index + 1}
                  </span>
                  <div className="ext-step-body">
                    <p className="ext-step-title">{step.title}</p>
                    <p className="ext-step-detail">{step.detail}</p>
                  </div>
                </li>
              ))}
            </ol>
          </section>

          <section className="ext-section">
            <h3 className="ext-section-title">二、三步加载（Edge）</h3>
            <ol className="ext-steps">
              {EDGE_STEPS.map((step, index) => (
                <li key={step.title} className="ext-step">
                  <span className="ext-step-index" aria-hidden="true">
                    {index + 1}
                  </span>
                  <div className="ext-step-body">
                    <p className="ext-step-title">{step.title}</p>
                    <p className="ext-step-detail">{step.detail}</p>
                  </div>
                </li>
              ))}
            </ol>
          </section>

          <section className="ext-section">
            <h3 className="ext-section-title">三、使用提示</h3>
            <ul className="ext-tips">
              {USAGE_TIPS.map((tip) => (
                <li key={tip} className="ext-tip">
                  {tip}
                </li>
              ))}
            </ul>
          </section>

          <section className="ext-section">
            <h3 className="ext-section-title">四、常见问题自查</h3>
            <ul className="ext-faq">
              {FAQ_ITEMS.map((item) => (
                <li key={item.symptom} className="ext-faq-item">
                  <p className="ext-faq-symptom">{item.symptom}</p>
                  <p className="ext-faq-line">
                    <span className="ext-faq-label">可能原因</span>
                    {item.cause}
                  </p>
                  <p className="ext-faq-line">
                    <span className="ext-faq-label">处理方式</span>
                    {item.fix}
                  </p>
                </li>
              ))}
            </ul>
          </section>
        </div>
      </DialogContent>
    </Dialog>
  );
}
