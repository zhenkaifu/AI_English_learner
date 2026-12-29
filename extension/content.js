/**
 * WordQuest 划词助手 —— 网页划词轻触发器与 Shadow DOM 悬浮查词卡。
 *
 * 零构建依赖：与 sentence-extractor.js 一样以 IIFE 形式运行，
 * 通过 globalThis.WordQuestExtractor 复用划词过滤与原句提取逻辑。
 *
 * 职责：
 *  1. 读取并监听 chrome.storage.sync 的 enabled / blockedDomains，关闭或被屏蔽时彻底静默；
 *  2. 监听 mouseup / keyup，校验合法英文词或短语，在选区右上角渲染 28x28px 翠绿触发图标；
 *  3. 点击图标后发 EXT_LOOKUP 加载词性、音标、释义、发音与网页原句，按入库状态渲染按钮；
 *  4. 一键「加入学习」/「移回待学」，后端失败展示中文错误与「重试」。
 */
(function initWordQuestContent(root) {
  "use strict";

  var ROOT_ID = "wordquest-ext-root";
  var TRIGGER_SIZE = 28;
  var VIEWPORT_MARGIN = 8;
  var CARD_WIDTH = 320;
  var CARD_MAX_HEIGHT = 320;
  var CARD_GAP = 8;
  var MAX_CONTEXT_CHARS = 600;

  /** 与 src/index.css 的 :root Design Tokens 保持一致（Shadow DOM 内无法继承宿主变量）。 */
  var TOKENS = {
    surfaceCard: "#FFFFFF",
    surfaceSubtle: "#F8FAFC",
    borderSubtle: "#E2E8F0",
    brandPrimary: "#10B981",
    brandPrimaryHover: "#059669",
    brandSoft: "#ECFDF5",
    accentAmber: "#D97706",
    accentDanger: "#EF4444",
    textPrimary: "#0F172A",
    textSecondary: "#64748B",
  };

  /** 28x28px 触发图标：固定显式宽高的内联 SVG（放大镜 + 加号）。 */
  var TRIGGER_SVG =
    '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16" ' +
    'fill="none" stroke="#FFFFFF" stroke-width="1.6" stroke-linecap="round" ' +
    'stroke-linejoin="round" aria-hidden="true" focusable="false">' +
    '<circle cx="7" cy="7" r="4.2"></circle>' +
    '<path d="M10.2 10.2 13.6 13.6"></path>' +
    '<path d="M7 5.1v3.8M5.1 7h3.8"></path>' +
    "</svg>";

  var SPEAKER_SVG =
    '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 16 16" ' +
    'fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" ' +
    'stroke-linejoin="round" aria-hidden="true" focusable="false">' +
    '<path d="M3 6.2h2.4L8.6 3.6v8.8L5.4 9.8H3z"></path>' +
    '<path d="M11 6.1a2.8 2.8 0 0 1 0 3.8"></path>' +
    "</svg>";

  var CLOSE_SVG =
    '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 16 16" ' +
    'fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" ' +
    'stroke-linejoin="round" aria-hidden="true" focusable="false">' +
    '<path d="M4 4l8 8M12 4l-8 8"></path>' +
    "</svg>";

  /** Shadow DOM 内联样式：白底翠绿 Tokens + 6px 细滚动条，全部作用域隔离。 */
  var STYLE_TEXT = [
    ":host { all: initial; }",
    "* { box-sizing: border-box; }",
    ".wq-layer {",
    "  position: fixed; inset: 0; z-index: 2147483647; pointer-events: none;",
    "  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC',",
    "    'Hiragino Sans GB', 'Microsoft YaHei', sans-serif;",
    "  -webkit-font-smoothing: antialiased;",
    "}",
    ".wq-trigger {",
    "  position: fixed; width: " + TRIGGER_SIZE + "px; height: " + TRIGGER_SIZE + "px;",
    "  min-width: " + TRIGGER_SIZE + "px; min-height: " + TRIGGER_SIZE + "px;",
    "  padding: 0; margin: 0; border: 1px solid " + TOKENS.brandPrimaryHover + ";",
    "  border-radius: 8px; background: " + TOKENS.brandPrimary + "; color: #FFFFFF;",
    "  display: flex; align-items: center; justify-content: center;",
    "  cursor: pointer; pointer-events: auto;",
    "  box-shadow: 0 4px 12px -4px rgba(16, 185, 129, 0.55);",
    "  transition: background 120ms ease, transform 120ms ease;",
    "}",
    ".wq-trigger:hover { background: " + TOKENS.brandPrimaryHover + "; transform: translateY(-1px); }",
    ".wq-trigger:focus-visible { outline: 2px solid " + TOKENS.brandPrimaryHover + "; outline-offset: 2px; }",
    ".wq-trigger svg { display: block; width: 16px; height: 16px; }",
    ".wq-card {",
    "  position: fixed; width: " + CARD_WIDTH + "px; max-height: " + CARD_MAX_HEIGHT + "px;",
    "  overflow-y: auto; overflow-x: hidden; padding: 14px;",
    "  border: 1px solid " + TOKENS.borderSubtle + "; border-radius: 14px;",
    "  background: " + TOKENS.surfaceCard + "; color: " + TOKENS.textPrimary + ";",
    "  pointer-events: auto;",
    "  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.04), 0 12px 32px -16px rgba(15, 23, 42, 0.28);",
    "  scrollbar-width: thin; scrollbar-color: " + TOKENS.borderSubtle + " transparent;",
    "}",
    ".wq-card::-webkit-scrollbar { width: 6px; height: 6px; }",
    ".wq-card::-webkit-scrollbar-track { background: transparent; }",
    ".wq-card::-webkit-scrollbar-thumb { background: " + TOKENS.borderSubtle + "; border-radius: 999px; }",
    ".wq-card::-webkit-scrollbar-thumb:hover { background: #CBD5E1; }",
    ".wq-head { display: flex; align-items: flex-start; gap: 8px; }",
    ".wq-title { flex: 1 1 auto; min-width: 0; }",
    ".wq-word {",
    "  font-size: 17px; font-weight: 700; line-height: 1.3;",
    "  color: " + TOKENS.textPrimary + "; word-break: break-word;",
    "}",
    ".wq-phonetic { margin-top: 2px; font-size: 12px; line-height: 1.4; color: " + TOKENS.textSecondary + "; }",
    ".wq-icon-btn {",
    "  flex: 0 0 auto; width: 26px; height: 26px; padding: 0;",
    "  border: 1px solid " + TOKENS.borderSubtle + "; border-radius: 8px;",
    "  background: " + TOKENS.surfaceSubtle + "; color: " + TOKENS.textSecondary + ";",
    "  display: flex; align-items: center; justify-content: center; cursor: pointer;",
    "  transition: background 120ms ease, color 120ms ease;",
    "}",
    ".wq-icon-btn:hover { background: " + TOKENS.brandSoft + "; color: " + TOKENS.brandPrimaryHover + "; }",
    ".wq-icon-btn svg { display: block; width: 14px; height: 14px; }",
    ".wq-meanings { margin: 10px 0 0; padding: 0; list-style: none; }",
    ".wq-meaning {",
    "  display: flex; gap: 6px; padding: 4px 0; font-size: 13px;",
    "  line-height: 1.55; color: " + TOKENS.textPrimary + ";",
    "}",
    ".wq-pos {",
    "  flex: 0 0 auto; padding: 1px 6px; border-radius: 6px;",
    "  background: " + TOKENS.brandSoft + "; color: " + TOKENS.brandPrimaryHover + ";",
    "  font-size: 11px; font-weight: 600; line-height: 1.5;",
    "}",
    ".wq-def { flex: 1 1 auto; min-width: 0; word-break: break-word; }",
    ".wq-context {",
    "  margin-top: 10px; padding: 8px 10px; border-radius: 10px;",
    "  background: " + TOKENS.surfaceSubtle + "; border: 1px solid " + TOKENS.borderSubtle + ";",
    "  font-size: 12px; line-height: 1.6; color: " + TOKENS.textSecondary + ";",
    "  word-break: break-word;",
    "}",
    ".wq-context-label { display: block; margin-bottom: 2px; font-size: 11px; font-weight: 600; }",
    ".wq-context-text { color: " + TOKENS.textPrimary + "; }",
    ".wq-actions { margin-top: 12px; display: flex; gap: 8px; }",
    ".wq-btn {",
    "  flex: 1 1 auto; height: 34px; padding: 0 12px; border-radius: 10px;",
    "  border: 1px solid transparent; font-size: 13px; font-weight: 600; line-height: 1;",
    "  white-space: nowrap; cursor: pointer;",
    "  transition: background 120ms ease, color 120ms ease, border-color 120ms ease;",
    "}",
    ".wq-btn-primary { background: " + TOKENS.brandPrimary + "; color: #FFFFFF; }",
    ".wq-btn-primary:hover:not(:disabled) { background: " + TOKENS.brandPrimaryHover + "; }",
    ".wq-btn-amber { background: " + TOKENS.accentAmber + "; color: #FFFFFF; }",
    ".wq-btn-amber:hover:not(:disabled) { background: #B45309; }",
    ".wq-btn:disabled { opacity: 0.6; cursor: default; }",
    ".wq-status {",
    "  margin-top: 10px; padding: 8px 10px; border-radius: 10px;",
    "  font-size: 12px; line-height: 1.55; word-break: break-word;",
    "}",
    ".wq-status-error { background: #FEF2F2; border: 1px solid #FECACA; color: " + TOKENS.accentDanger + "; }",
    ".wq-status-ok { background: " + TOKENS.brandSoft + "; border: 1px solid #A7F3D0; color: " + TOKENS.brandPrimaryHover + "; }",
    ".wq-loading { margin-top: 10px; font-size: 12px; color: " + TOKENS.textSecondary + "; }",
  ].join("\n");

  // ── 纯逻辑（可被 Node 单测直接调用） ──────────────────────────

  /** 归一化域名：小写、去协议/路径/端口、去前导 www.。 */
  function normalizeHostname(value) {
    var raw = typeof value === "string" ? value.trim().toLowerCase() : "";
    if (!raw) return "";
    raw = raw.replace(/^[a-z][a-z0-9+.\-]*:\/\//, "");
    raw = raw.replace(/^\/\//, "");
    raw = raw.split(/[/?#]/)[0];
    raw = raw.replace(/:\d+$/, "");
    raw = raw.replace(/^www\./, "");
    return raw.replace(/\.+$/, "");
  }

  /** 当前站点是否被屏蔽（支持精确域名与 *.example.com 通配）。 */
  function isHostBlocked(hostname, blockedDomains) {
    var host = normalizeHostname(hostname);
    if (!host) return false;
    var list = Array.isArray(blockedDomains) ? blockedDomains : [];
    for (var i = 0; i < list.length; i += 1) {
      var entry = normalizeHostname(list[i]);
      if (!entry) continue;
      if (entry === host) return true;
      if (entry.slice(0, 2) === "*.") {
        var suffix = entry.slice(1);
        if (host.length > suffix.length && host.slice(-suffix.length) === suffix) return true;
      }
    }
    return false;
  }

  /** 综合 enabled 与 blockedDomains 判断是否应彻底静默。 */
  function shouldStaySilent(settings, hostname) {
    var source = settings && typeof settings === "object" ? settings : {};
    if (source.enabled === false) return true;
    return isHostBlocked(hostname, source.blockedDomains);
  }

  /** 把浮层坐标钳制在视口内，避免溢出。 */
  function clampToViewport(rect, size, viewport) {
    var width = viewport && typeof viewport.width === "number" ? viewport.width : 0;
    var height = viewport && typeof viewport.height === "number" ? viewport.height : 0;
    var boxWidth = size && typeof size.width === "number" ? size.width : 0;
    var boxHeight = size && typeof size.height === "number" ? size.height : 0;
    var maxLeft = Math.max(VIEWPORT_MARGIN, width - boxWidth - VIEWPORT_MARGIN);
    var maxTop = Math.max(VIEWPORT_MARGIN, height - boxHeight - VIEWPORT_MARGIN);
    var rawLeft = rect && typeof rect.left === "number" ? rect.left : VIEWPORT_MARGIN;
    var rawTop = rect && typeof rect.top === "number" ? rect.top : VIEWPORT_MARGIN;
    var left = Math.min(Math.max(rawLeft, VIEWPORT_MARGIN), maxLeft);
    var top = Math.min(Math.max(rawTop, VIEWPORT_MARGIN), maxTop);
    return { left: Math.round(left), top: Math.round(top) };
  }

  /** 触发图标位置：选区右上角，视口防溢出钳制。 */
  function computeTriggerPosition(selectionRect, viewport) {
    var rect = selectionRect || {};
    var right = typeof rect.right === "number" ? rect.right : 0;
    var top = typeof rect.top === "number" ? rect.top : 0;
    return clampToViewport(
      { left: right - TRIGGER_SIZE, top: top - TRIGGER_SIZE - 4 },
      { width: TRIGGER_SIZE, height: TRIGGER_SIZE },
      viewport,
    );
  }

  /** 查词卡位置：优先贴在触发图标下方，空间不足时翻到上方。 */
  function computeCardPosition(triggerRect, cardSize, viewport) {
    var rect = triggerRect || {};
    var viewHeight = viewport && typeof viewport.height === "number" ? viewport.height : 0;
    var cardHeight = cardSize && typeof cardSize.height === "number" ? cardSize.height : 0;
    var left = typeof rect.left === "number" ? rect.left : VIEWPORT_MARGIN;
    var top = typeof rect.top === "number" ? rect.top : VIEWPORT_MARGIN;
    var below = top + TRIGGER_SIZE + CARD_GAP;
    var above = top - cardHeight - CARD_GAP;
    var preferAbove = below + cardHeight > viewHeight - VIEWPORT_MARGIN && above >= VIEWPORT_MARGIN;
    return clampToViewport(
      { left: left, top: preferAbove ? above : below },
      { width: cardSize && cardSize.width ? cardSize.width : CARD_WIDTH, height: cardHeight },
      viewport,
    );
  }

  /** 从 EXT_LOOKUP 响应中提取词性 / 音标 / 释义列表。 */
  function normalizeLookupResult(result) {
    var source = result && typeof result === "object" ? result : {};
    var rawMeanings = Array.isArray(source.meanings) ? source.meanings : [];
    var meanings = [];
    for (var i = 0; i < rawMeanings.length; i += 1) {
      var item = rawMeanings[i];
      if (!item || typeof item !== "object") continue;
      var definition = typeof item.definition === "string" ? item.definition.trim() : "";
      if (!definition) continue;
      meanings.push({
        pos: typeof item.pos === "string" ? item.pos.trim() : "",
        definition: definition,
      });
    }
    return {
      word: typeof source.word === "string" ? source.word.trim() : "",
      phonetic: typeof source.phonetic === "string" ? source.phonetic.trim() : "",
      meanings: meanings,
      inLibrary: source.inLibrary === true,
      status: typeof source.status === "string" ? source.status : null,
    };
  }

  /** 按入库状态决定主按钮文案与动作。 */
  function resolveActionState(lookup) {
    var source = lookup && typeof lookup === "object" ? lookup : {};
    if (source.inLibrary !== true) {
      return { kind: "add", label: "加入学习", disabled: false, restoreToLearning: false };
    }
    if (source.status === "mastered") {
      return { kind: "restore", label: "移回待学", disabled: false, restoreToLearning: true };
    }
    return { kind: "exists", label: "已在词库中", disabled: true, restoreToLearning: false };
  }

  /** 把后端错误对象翻译成明确的中文提示。 */
  function describeError(error, fallback) {
    var source = error && typeof error === "object" ? error : {};
    var message = typeof source.message === "string" ? source.message.trim() : "";
    if (message) return message;
    var kind = typeof source.error === "string" ? source.error : "";
    var byKind = {
      timeout: "请求超时，后端服务响应过慢，请稍后重试",
      network: "无法连接后端服务，请确认网络是否通畅",
      offline: "后端服务未启动，请先启动 WordQuest 服务（默认 http://localhost:3000）",
      http: "后端返回异常响应，请稍后重试",
      bad_response: "后端响应异常，返回内容无法解析",
      bad_request: "请求参数有误，请检查后重试",
      not_found: "未找到该单词的释义",
    };
    if (byKind[kind]) return byKind[kind];
    return fallback || "操作失败，请稍后重试";
  }

  var pureApi = {
    ROOT_ID: ROOT_ID,
    TRIGGER_SIZE: TRIGGER_SIZE,
    CARD_WIDTH: CARD_WIDTH,
    normalizeHostname: normalizeHostname,
    isHostBlocked: isHostBlocked,
    shouldStaySilent: shouldStaySilent,
    clampToViewport: clampToViewport,
    computeTriggerPosition: computeTriggerPosition,
    computeCardPosition: computeCardPosition,
    normalizeLookupResult: normalizeLookupResult,
    resolveActionState: resolveActionState,
    describeError: describeError,
  };

  // ── 浏览器运行时 ──────────────────────────────────────────────

  var isBrowser =
    typeof window !== "undefined" &&
    typeof document !== "undefined" &&
    typeof document.createElement === "function";

  if (!isBrowser) {
    root.WordQuestContent = pureApi;
    if (typeof module !== "undefined" && module && module.exports) module.exports = pureApi;
    return;
  }

  var extractor = root.WordQuestExtractor || null;
  var state = {
    enabled: true,
    blockedDomains: [],
    hostname: normalizeHostname(root.location ? root.location.hostname : ""),
    selection: "",
    contextSentence: "",
    triggerRect: null,
    lookup: null,
    lookupError: "",
    actionError: "",
    actionNotice: "",
    busy: false,
    loading: false,
  };

  var hostEl = null;
  var shadow = null;
  var layerEl = null;
  var triggerEl = null;
  var cardEl = null;
  var listenersBound = false;

  function isSilent() {
    return shouldStaySilent(
      { enabled: state.enabled, blockedDomains: state.blockedDomains },
      state.hostname,
    );
  }

  function viewportSize() {
    return {
      width: root.innerWidth || (document.documentElement && document.documentElement.clientWidth) || 0,
      height: root.innerHeight || (document.documentElement && document.documentElement.clientHeight) || 0,
    };
  }

  function ensureHost() {
    if (hostEl && hostEl.isConnected) return true;
    var existing = document.getElementById(ROOT_ID);
    if (existing && existing.parentNode) existing.parentNode.removeChild(existing);

    hostEl = document.createElement("div");
    hostEl.id = ROOT_ID;
    hostEl.setAttribute("data-wordquest", "root");
    hostEl.style.setProperty("all", "initial", "important");
    hostEl.style.setProperty("position", "fixed", "important");
    hostEl.style.setProperty("top", "0", "important");
    hostEl.style.setProperty("left", "0", "important");
    hostEl.style.setProperty("width", "0", "important");
    hostEl.style.setProperty("height", "0", "important");
    hostEl.style.setProperty("z-index", "2147483647", "important");

    shadow = hostEl.attachShadow ? hostEl.attachShadow({ mode: "open" }) : null;
    if (!shadow) return false;

    var styleEl = document.createElement("style");
    styleEl.textContent = STYLE_TEXT;
    shadow.appendChild(styleEl);

    layerEl = document.createElement("div");
    layerEl.className = "wq-layer";
    shadow.appendChild(layerEl);

    (document.body || document.documentElement).appendChild(hostEl);
    return true;
  }

  function destroyHost() {
    if (hostEl && hostEl.parentNode) hostEl.parentNode.removeChild(hostEl);
    hostEl = null;
    shadow = null;
    layerEl = null;
    triggerEl = null;
    cardEl = null;
    state.triggerRect = null;
  }

  function clearLayer() {
    if (layerEl) layerEl.textContent = "";
    triggerEl = null;
    cardEl = null;
  }

  function hideAll() {
    state.triggerRect = null;
    state.lookup = null;
    state.lookupError = "";
    state.actionError = "";
    state.actionNotice = "";
    state.loading = false;
    state.busy = false;
    clearLayer();
  }

  function renderTrigger() {
    if (!ensureHost()) return;
    clearLayer();

    triggerEl = document.createElement("button");
    triggerEl.type = "button";
    triggerEl.className = "wq-trigger";
    triggerEl.title = "查词";
    triggerEl.setAttribute("aria-label", "查词并加入 WordQuest 生词本");
    triggerEl.innerHTML = TRIGGER_SVG;

    var pos = computeTriggerPosition(state.triggerRect, viewportSize());
    triggerEl.style.left = pos.left + "px";
    triggerEl.style.top = pos.top + "px";
    state.triggerRect = { left: pos.left, top: pos.top };

    triggerEl.addEventListener("mousedown", function onTriggerMouseDown(event) {
      event.preventDefault();
      event.stopPropagation();
    });
    triggerEl.addEventListener("click", function onTriggerClick(event) {
      event.preventDefault();
      event.stopPropagation();
      openCard();
    });

    layerEl.appendChild(triggerEl);
  }

  function speak(word) {
    try {
      var synth = root.speechSynthesis;
      if (!synth || typeof root.SpeechSynthesisUtterance !== "function") return false;
      var text = typeof word === "string" ? word.trim() : "";
      if (!text) return false;
      synth.cancel();
      var utterance = new root.SpeechSynthesisUtterance(text);
      utterance.lang = "en-US";
      utterance.rate = 0.95;
      synth.speak(utterance);
      return true;
    } catch (error) {
      return false;
    }
  }

  function sendMessage(message) {
    return new Promise(function resolveSend(resolve) {
      try {
        if (typeof chrome === "undefined" || !chrome.runtime || !chrome.runtime.sendMessage) {
          resolve({ ok: false, error: "network", message: "扩展后台不可用，请重新加载扩展后重试" });
          return;
        }
        chrome.runtime.sendMessage(message, function onResponse(response) {
          var lastError = chrome.runtime && chrome.runtime.lastError;
          if (lastError) {
            resolve({
              ok: false,
              error: "network",
              message: "无法连接扩展后台，请重新加载扩展后重试",
            });
            return;
          }
          resolve(
            response && typeof response === "object" ? response : { ok: false, error: "bad_response" },
          );
        });
      } catch (error) {
        resolve({ ok: false, error: "network", message: "无法连接扩展后台，请重新加载扩展后重试" });
      }
    });
  }

  function makeIconButton(svg, label, onClick) {
    var btn = document.createElement("button");
    btn.type = "button";
    btn.className = "wq-icon-btn";
    btn.title = label;
    btn.setAttribute("aria-label", label);
    btn.innerHTML = svg;
    btn.addEventListener("click", function onIconClick(event) {
      event.preventDefault();
      event.stopPropagation();
      onClick();
    });
    return btn;
  }

  function renderCard() {
    if (!ensureHost()) return;
    if (layerEl) layerEl.textContent = "";
    triggerEl = null;

    cardEl = document.createElement("div");
    cardEl.className = "wq-card";
    cardEl.setAttribute("role", "dialog");
    cardEl.setAttribute("aria-label", "WordQuest 查词卡");

    var lookup = state.lookup;

    var head = document.createElement("div");
    head.className = "wq-head";

    var titleWrap = document.createElement("div");
    titleWrap.className = "wq-title";

    var wordEl = document.createElement("div");
    wordEl.className = "wq-word";
    wordEl.textContent = (lookup && lookup.word) || state.selection || "";
    titleWrap.appendChild(wordEl);

    if (lookup && lookup.phonetic) {
      var phoneticEl = document.createElement("div");
      phoneticEl.className = "wq-phonetic";
      phoneticEl.textContent = lookup.phonetic;
      titleWrap.appendChild(phoneticEl);
    }
    head.appendChild(titleWrap);

    head.appendChild(
      makeIconButton(SPEAKER_SVG, "朗读发音", function onSpeak() {
        speak((lookup && lookup.word) || state.selection);
      }),
    );
    head.appendChild(
      makeIconButton(CLOSE_SVG, "关闭查词卡", function onClose() {
        hideAll();
      }),
    );
    cardEl.appendChild(head);

    if (state.loading) {
      var loadingEl = document.createElement("div");
      loadingEl.className = "wq-loading";
      loadingEl.textContent = "正在查询释义…";
      cardEl.appendChild(loadingEl);
    }

    if (lookup && lookup.meanings.length) {
      var list = document.createElement("ul");
      list.className = "wq-meanings";
      for (var i = 0; i < lookup.meanings.length; i += 1) {
        var meaning = lookup.meanings[i];
        var li = document.createElement("li");
        li.className = "wq-meaning";
        if (meaning.pos) {
          var posEl = document.createElement("span");
          posEl.className = "wq-pos";
          posEl.textContent = meaning.pos;
          li.appendChild(posEl);
        }
        var defEl = document.createElement("span");
        defEl.className = "wq-def";
        defEl.textContent = meaning.definition;
        li.appendChild(defEl);
        list.appendChild(li);
      }
      cardEl.appendChild(list);
    }

    if (state.contextSentence) {
      var contextEl = document.createElement("div");
      contextEl.className = "wq-context";
      var labelEl = document.createElement("span");
      labelEl.className = "wq-context-label";
      labelEl.textContent = "网页原句";
      contextEl.appendChild(labelEl);
      var textEl = document.createElement("span");
      textEl.className = "wq-context-text";
      textEl.textContent = state.contextSentence;
      contextEl.appendChild(textEl);
      cardEl.appendChild(contextEl);
    }

    if (state.lookupError) {
      var errorEl = document.createElement("div");
      errorEl.className = "wq-status wq-status-error";
      errorEl.textContent = state.lookupError;
      cardEl.appendChild(errorEl);

      var retryWrap = document.createElement("div");
      retryWrap.className = "wq-actions";
      var retryBtn = document.createElement("button");
      retryBtn.type = "button";
      retryBtn.className = "wq-btn wq-btn-primary";
      retryBtn.textContent = "重试";
      retryBtn.addEventListener("click", function onRetry(event) {
        event.preventDefault();
        event.stopPropagation();
        loadLookup();
      });
      retryWrap.appendChild(retryBtn);
      cardEl.appendChild(retryWrap);
    } else if (lookup) {
      var action = resolveActionState(lookup);
      var actions = document.createElement("div");
      actions.className = "wq-actions";

      var mainBtn = document.createElement("button");
      mainBtn.type = "button";
      mainBtn.className =
        "wq-btn " + (action.kind === "restore" ? "wq-btn-amber" : "wq-btn-primary");
      mainBtn.textContent = state.busy ? "处理中…" : action.label;
      mainBtn.disabled = action.disabled || state.busy;
      mainBtn.addEventListener("click", function onAction(event) {
        event.preventDefault();
        event.stopPropagation();
        submitWord(action);
      });
      actions.appendChild(mainBtn);
      cardEl.appendChild(actions);
    }

    if (state.actionError) {
      var actionErrorEl = document.createElement("div");
      actionErrorEl.className = "wq-status wq-status-error";
      actionErrorEl.textContent = state.actionError;
      cardEl.appendChild(actionErrorEl);
    } else if (state.actionNotice) {
      var noticeEl = document.createElement("div");
      noticeEl.className = "wq-status wq-status-ok";
      noticeEl.textContent = state.actionNotice;
      cardEl.appendChild(noticeEl);
    }

    layerEl.appendChild(cardEl);

    var cardSize = {
      width: CARD_WIDTH,
      height: Math.min(CARD_MAX_HEIGHT, cardEl.scrollHeight || 200),
    };
    var pos = computeCardPosition(state.triggerRect, cardSize, viewportSize());
    cardEl.style.left = pos.left + "px";
    cardEl.style.top = pos.top + "px";
  }

  function loadLookup() {
    state.loading = true;
    state.lookupError = "";
    state.actionError = "";
    state.actionNotice = "";
    renderCard();

    return sendMessage({ type: "EXT_LOOKUP", word: state.selection }).then(function onLookup(result) {
      state.loading = false;
      if (!result || result.ok === false) {
        state.lookup = null;
        state.lookupError = describeError(result, "查词失败，请稍后重试");
        renderCard();
        return;
      }
      state.lookup = normalizeLookupResult(result);
      state.lookupError = "";
      renderCard();
    });
  }

  function submitWord(action) {
    if (state.busy) return Promise.resolve();
    var lookup = state.lookup;
    var meanings = lookup && lookup.meanings ? lookup.meanings : [];
    var definition = meanings.length ? meanings[0].definition : "";
    if (!definition) {
      state.actionError = "缺少释义，无法加入生词本，请重新查词后重试";
      renderCard();
      return Promise.resolve();
    }

    state.busy = true;
    state.actionError = "";
    state.actionNotice = "";
    renderCard();

    var payload = {
      word: (lookup && lookup.word) || state.selection,
      pos: meanings[0].pos || undefined,
      definition: definition,
      exampleSentence: state.contextSentence || undefined,
      sourceUrl: root.location ? root.location.href : undefined,
      restoreToLearning: action && action.restoreToLearning === true ? true : undefined,
    };

    return sendMessage({ type: "EXT_ADD_WORD", payload: payload }).then(function onAdded(result) {
      state.busy = false;
      if (!result || result.ok === false) {
        state.actionError = describeError(result, "加入生词本失败，请稍后重试");
        renderCard();
        return;
      }
      if (state.lookup) {
        state.lookup.inLibrary = true;
        state.lookup.status = "learning";
      }
      state.actionError = "";
      state.actionNotice =
        action && action.kind === "restore" ? "已移回待学" : "已加入学习";
      renderCard();
    });
  }

  function openCard() {
    if (isSilent()) {
      hideAll();
      return;
    }
    state.lookup = null;
    state.lookupError = "";
    state.actionError = "";
    state.actionNotice = "";
    renderCard();
    loadLookup();
  }

  /** 读取当前选区文本与所在段落，生成网页原句。 */
  function readSelection() {
    var selection = null;
    try {
      selection = root.getSelection ? root.getSelection() : null;
    } catch (error) {
      selection = null;
    }
    if (!selection || selection.rangeCount === 0) return null;

    var text = typeof selection.toString === "function" ? selection.toString() : "";
    if (!extractor || typeof extractor.isValidEnglishSelection !== "function") return null;
    if (!extractor.isValidEnglishSelection(text)) return null;

    var range = selection.getRangeAt(0);
    var rect = range.getBoundingClientRect ? range.getBoundingClientRect() : null;
    if (!rect || (rect.width === 0 && rect.height === 0)) return null;

    var node = range.commonAncestorContainer;
    var element = node && node.nodeType === 1 ? node : node ? node.parentElement : null;
    var paragraphText = element && typeof element.innerText === "string" ? element.innerText : "";
    if (!paragraphText && element && typeof element.textContent === "string") {
      paragraphText = element.textContent;
    }
    if (paragraphText.length > MAX_CONTEXT_CHARS) {
      paragraphText = paragraphText.slice(0, MAX_CONTEXT_CHARS);
    }

    var sentence = "";
    if (typeof extractor.extractContextSentence === "function") {
      sentence = extractor.extractContextSentence(paragraphText, text);
    }

    return {
      text: extractor.collapseWhitespace ? extractor.collapseWhitespace(text) : text.trim(),
      rect: { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom },
      sentence: sentence,
    };
  }

  function handleSelectionEvent(event) {
    if (isSilent()) {
      if (hostEl) destroyHost();
      return;
    }
    if (event && event.target && extractor && typeof extractor.isEditableTarget === "function") {
      if (extractor.isEditableTarget(event.target)) {
        hideAll();
        return;
      }
    }

    var picked = readSelection();
    if (!picked) {
      hideAll();
      return;
    }

    state.selection = picked.text;
    state.contextSentence = picked.sentence;
    state.triggerRect = { left: picked.rect.right, top: picked.rect.top };
    state.lookup = null;
    state.lookupError = "";
    state.actionError = "";
    state.actionNotice = "";
    renderTrigger();
  }

  function isInsideHost(event) {
    if (!hostEl) return false;
    var path = typeof event.composedPath === "function" ? event.composedPath() : null;
    if (path && path.length) return path.indexOf(hostEl) !== -1;
    return event.target === hostEl;
  }

  function bindListeners() {
    if (listenersBound) return;
    listenersBound = true;

    document.addEventListener("mouseup", function onMouseUp(event) {
      if (isInsideHost(event)) return;
      handleSelectionEvent(event);
    });

    document.addEventListener("keyup", function onKeyUp(event) {
      if (isInsideHost(event)) return;
      if (event && event.key === "Escape") {
        hideAll();
        return;
      }
      handleSelectionEvent(event);
    });

    document.addEventListener("mousedown", function onDocumentMouseDown(event) {
      if (isInsideHost(event)) return;
      hideAll();
    });

    document.addEventListener("keydown", function onDocumentKeyDown(event) {
      if (event && event.key === "Escape") hideAll();
    });

    root.addEventListener(
      "scroll",
      function onScroll() {
        hideAll();
      },
      true,
    );

    root.addEventListener("resize", function onResize() {
      hideAll();
    });
  }

  function applySettings(settings) {
    var source = settings && typeof settings === "object" ? settings : {};
    state.enabled = source.enabled !== false;
    state.blockedDomains = Array.isArray(source.blockedDomains) ? source.blockedDomains : [];

    if (isSilent()) {
      hideAll();
      destroyHost();
      return;
    }
    bindListeners();
  }

  function loadSettings() {
    try {
      if (typeof chrome === "undefined" || !chrome.storage || !chrome.storage.sync) {
        applySettings({ enabled: true, blockedDomains: [] });
        return;
      }
      chrome.storage.sync.get(
        { enabled: true, blockedDomains: [] },
        function onGot(items) {
          var lastError = chrome.runtime && chrome.runtime.lastError;
          if (lastError) {
            applySettings({ enabled: true, blockedDomains: [] });
            return;
          }
          applySettings(items || {});
        },
      );
    } catch (error) {
      applySettings({ enabled: true, blockedDomains: [] });
    }
  }

  function watchSettings() {
    try {
      if (typeof chrome === "undefined" || !chrome.storage || !chrome.storage.onChanged) return;
      chrome.storage.onChanged.addListener(function onStorageChanged(changes, areaName) {
        if (areaName && areaName !== "sync") return;
        var source = changes || {};
        var next = { enabled: state.enabled, blockedDomains: state.blockedDomains };
        if (Object.prototype.hasOwnProperty.call(source, "enabled")) {
          next.enabled = source.enabled.newValue !== false;
        }
        if (Object.prototype.hasOwnProperty.call(source, "blockedDomains")) {
          next.blockedDomains = Array.isArray(source.blockedDomains.newValue)
            ? source.blockedDomains.newValue
            : [];
        }
        applySettings(next);
      });
    } catch (error) {
      // 监听失败不影响主流程。
    }
  }

  loadSettings();
  watchSettings();

  root.WordQuestContent = pureApi;
  if (typeof module !== "undefined" && module && module.exports) module.exports = pureApi;
})(typeof globalThis !== "undefined" ? globalThis : this);
