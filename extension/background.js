/**
 * WordQuest 划词助手 —— MV3 Service Worker 后台脚本。
 *
 * 零构建依赖：直接以原生 ESM 运行（manifest 中 service_worker 未声明 type: module，
 * 因此这里不使用 import/export，只通过 chrome.* API 与消息通道工作）。
 *
 * 职责：
 *  1. 从 chrome.storage.sync 读取 apiBaseUrl（默认 http://localhost:3000）与 enabled；
 *  2. 代理 EXT_HEALTH / EXT_LOOKUP / EXT_ADD_WORD 请求到后端 /api/ext/*，带超时与中文错误分类；
 *  3. 响应 EXT_SYNC_BADGE 并随 enabled 状态切换扩展图标徽标（翠绿 ON / 灰色 OFF）。
 */
"use strict";

var DEFAULT_API_BASE_URL = "http://localhost:3000";
var REQUEST_TIMEOUT_MS = 8000;

var BADGE_ON_TEXT = "ON";
var BADGE_ON_COLOR = "#10B981";
var BADGE_OFF_TEXT = "OFF";
var BADGE_OFF_COLOR = "#94A3B8";

/** 错误分类 → 中文提示。 */
var ERROR_MESSAGES = {
  timeout: "请求超时，后端服务响应过慢，请稍后重试",
  network: "无法连接后端服务，请确认网络是否通畅",
  offline: "后端服务未启动，请先启动 WordQuest 服务（默认 http://localhost:3000）",
  http: "后端返回异常响应，请稍后重试",
  bad_response: "后端响应异常，返回内容无法解析",
  bad_request: "请求参数有误，请检查后重试",
};

function normalizeBaseUrl(value) {
  var raw = typeof value === "string" ? value.trim() : "";
  if (!raw) return DEFAULT_API_BASE_URL;
  if (!/^https?:\/\//i.test(raw)) raw = "http://" + raw;
  return raw.replace(/\/+$/, "");
}

/** 读取同步配置：apiBaseUrl 与 enabled。 */
function readSettings() {
  return new Promise(function resolveSettings(resolve) {
    try {
      chrome.storage.sync.get(
        { apiBaseUrl: DEFAULT_API_BASE_URL, enabled: true },
        function onGot(items) {
          var lastError = chrome.runtime && chrome.runtime.lastError;
          if (lastError) {
            resolve({ apiBaseUrl: DEFAULT_API_BASE_URL, enabled: true });
            return;
          }
          var source = items || {};
          resolve({
            apiBaseUrl: normalizeBaseUrl(source.apiBaseUrl),
            enabled: source.enabled !== false,
          });
        },
      );
    } catch (error) {
      resolve({ apiBaseUrl: DEFAULT_API_BASE_URL, enabled: true });
    }
  });
}

/** 按启停状态同步扩展图标徽标。 */
function syncBadge(enabled) {
  var isOn = enabled !== false;
  var text = isOn ? BADGE_ON_TEXT : BADGE_OFF_TEXT;
  var color = isOn ? BADGE_ON_COLOR : BADGE_OFF_COLOR;

  try {
    if (chrome.action && typeof chrome.action.setBadgeText === "function") {
      chrome.action.setBadgeText({ text: text });
      if (typeof chrome.action.setBadgeBackgroundColor === "function") {
        chrome.action.setBadgeBackgroundColor({ color: color });
      }
      if (typeof chrome.action.setBadgeTextColor === "function") {
        chrome.action.setBadgeTextColor({ color: "#FFFFFF" });
      }
      if (typeof chrome.action.setTitle === "function") {
        chrome.action.setTitle({
          title: isOn ? "WordQuest 划词助手（已开启）" : "WordQuest 划词助手（已关闭）",
        });
      }
    }
  } catch (error) {
    // 徽标同步失败不应影响主流程。
  }

  return { enabled: isOn, text: text, color: color };
}

/** 判断请求目标是否为本地地址（localhost / 127.0.0.1 / [::1]）。 */
function isLocalTarget(url) {
  var raw = typeof url === "string" ? url : "";
  return /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(?:[/?#]|$)/i.test(raw);
}

/** 判断错误信息是否表明「连接被拒绝」（本地服务未启动的典型信号）。 */
function isConnectionRefused(error) {
  var text =
    (error && error.message ? String(error.message) : "") +
    " " +
    (error && error.cause && error.cause.code ? String(error.cause.code) : "") +
    " " +
    (error && error.code ? String(error.code) : "");
  return /ECONNREFUSED|ERR_CONNECTION_REFUSED/i.test(text);
}

function classifyError(kind, detail) {
  var message = ERROR_MESSAGES[kind] || ERROR_MESSAGES.http;
  return {
    ok: false,
    error: kind,
    message: detail ? message + "（" + detail + "）" : message,
  };
}

/** 带超时的 fetch 封装，统一把异常翻译成中文错误分类。 */
async function requestJson(url, init) {
  var controller = typeof AbortController === "function" ? new AbortController() : null;
  var timer = null;

  if (controller) {
    timer = setTimeout(function onTimeout() {
      controller.abort();
    }, REQUEST_TIMEOUT_MS);
  }

  var response;
  try {
    response = await fetch(
      url,
      Object.assign({}, init || {}, controller ? { signal: controller.signal } : {}),
    );
  } catch (error) {
    if (timer) clearTimeout(timer);
    var name = error && error.name ? String(error.name) : "";
    if (name === "AbortError") return classifyError("timeout");
    var detail = error && error.message ? String(error.message) : "";
    var deviceOnline =
      typeof navigator === "undefined" || !navigator || navigator.onLine !== false;
    if (deviceOnline && (isLocalTarget(url) || isConnectionRefused(error))) {
      return classifyError("offline", detail);
    }
    return classifyError("network", detail);
  }

  if (timer) clearTimeout(timer);

  var payload = null;
  try {
    payload = await response.json();
  } catch (error) {
    payload = null;
  }

  if (!response.ok) {
    var kind = response.status === 400 ? "bad_request" : "http";
    var serverMessage =
      payload && typeof payload.message === "string" && payload.message
        ? payload.message
        : (ERROR_MESSAGES[kind] || ERROR_MESSAGES.http) + "（HTTP " + response.status + "）";
    return {
      ok: false,
      error: kind,
      status: response.status,
      message: serverMessage,
    };
  }

  if (!payload || typeof payload !== "object") {
    return classifyError("bad_response");
  }

  return payload;
}

async function handleHealth(settings) {
  var result = await requestJson(settings.apiBaseUrl + "/api/ext/health", { method: "GET" });
  if (result && result.ok === false) return result;
  return Object.assign({ ok: true, apiBaseUrl: settings.apiBaseUrl }, result);
}

async function handleLookup(settings, message) {
  var word = typeof message.word === "string" ? message.word.trim() : "";
  if (!word) return classifyError("bad_request", "缺少 word 参数");
  var url =
    settings.apiBaseUrl + "/api/ext/lookup?word=" + encodeURIComponent(word);
  return requestJson(url, { method: "GET" });
}

async function handleAddWord(settings, message) {
  var payload = message.payload && typeof message.payload === "object" ? message.payload : message;
  var body = {
    word: typeof payload.word === "string" ? payload.word.trim() : "",
    pos: typeof payload.pos === "string" ? payload.pos : undefined,
    definition: typeof payload.definition === "string" ? payload.definition : "",
    exampleSentence:
      typeof payload.exampleSentence === "string" ? payload.exampleSentence : undefined,
    sourceUrl: typeof payload.sourceUrl === "string" ? payload.sourceUrl : undefined,
    restoreToLearning: payload.restoreToLearning === true ? true : undefined,
  };

  if (!body.word) return classifyError("bad_request", "缺少 word 参数");
  if (!body.definition) return classifyError("bad_request", "缺少 definition 参数");

  return requestJson(settings.apiBaseUrl + "/api/ext/words", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

/** 统一消息入口：返回 Promise，供 chrome.runtime.onMessage 的 sendResponse 使用。 */
async function handleMessage(message) {
  var msg = message && typeof message === "object" ? message : {};
  var type = typeof msg.type === "string" ? msg.type : "";

  if (type === "EXT_SYNC_BADGE") {
    var settings = await readSettings();
    var enabled = typeof msg.enabled === "boolean" ? msg.enabled : settings.enabled;
    var badge = syncBadge(enabled);
    return { ok: true, enabled: badge.enabled, badge: badge.text, color: badge.color };
  }

  var current = await readSettings();

  if (type === "EXT_HEALTH") return handleHealth(current);
  if (type === "EXT_LOOKUP") return handleLookup(current, msg);
  if (type === "EXT_ADD_WORD") return handleAddWord(current, msg);

  return { ok: false, error: "unknown_message", message: "未知的消息类型：" + (type || "(空)") };
}

if (typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.onMessage) {
  chrome.runtime.onMessage.addListener(function onMessage(message, _sender, sendResponse) {
    handleMessage(message)
      .then(function onResolved(result) {
        sendResponse(result);
      })
      .catch(function onRejected(error) {
        sendResponse(
          classifyError("http", error && error.message ? String(error.message) : ""),
        );
      });
    // 保持消息通道打开，等待异步响应。
    return true;
  });
}

if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.onChanged) {
  chrome.storage.onChanged.addListener(function onStorageChanged(changes, areaName) {
    if (areaName && areaName !== "sync") return;
    if (changes && Object.prototype.hasOwnProperty.call(changes, "enabled")) {
      syncBadge(changes.enabled.newValue !== false);
    }
  });
}

if (typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.onInstalled) {
  chrome.runtime.onInstalled.addListener(function onInstalled() {
    readSettings().then(function onSettings(settings) {
      syncBadge(settings.enabled);
    });
  });
}

if (typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.onStartup) {
  chrome.runtime.onStartup.addListener(function onStartup() {
    readSettings().then(function onSettings(settings) {
      syncBadge(settings.enabled);
    });
  });
}

// 供 Node 侧单测/调试复用（浏览器 Service Worker 中 module 不存在，自动跳过）。
if (typeof module !== "undefined" && module && module.exports) {
  module.exports = {
    DEFAULT_API_BASE_URL: DEFAULT_API_BASE_URL,
    REQUEST_TIMEOUT_MS: REQUEST_TIMEOUT_MS,
    ERROR_MESSAGES: ERROR_MESSAGES,
    normalizeBaseUrl: normalizeBaseUrl,
    readSettings: readSettings,
    syncBadge: syncBadge,
    handleMessage: handleMessage,
  };
}
