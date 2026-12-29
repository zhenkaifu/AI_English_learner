/**
 * WordQuest 划词助手 —— Popup 控制面板逻辑。
 *
 * 零构建依赖：与 background.js 一致，直接以原生脚本运行（不使用 import/export）。
 *
 * 职责：
 *  1. 读写 chrome.storage.sync 的 enabled / blockedDomains / apiBaseUrl；
 *  2. 切换总开关后发送 EXT_SYNC_BADGE 同步扩展图标徽标；
 *  3. 一键屏蔽 / 取消屏蔽当前网站域名（对 chrome:// 等非网页给出清晰禁用提示）；
 *  4. 校验并保存后端服务地址，点击「测试连接」发送 EXT_HEALTH 并展示中文结果。
 */
"use strict";

var DEFAULT_API_BASE_URL = "http://localhost:3000";

var STATUS_TEXT = {
  idle: "尚未测试连接",
  loading: "正在测试连接…",
  ok: "连接成功，后端服务可用",
  offline: "服务未启动，请先启动 WordQuest 后端（默认 http://localhost:3000）",
  invalid: "地址无效，请填写 http:// 或 https:// 开头的完整地址",
  failed: "地址无效或请求失败，请检查后端地址与网络后重试",
};

/** 把任意输入规范化为可比较的域名（去掉协议、端口、www. 前缀与路径）。 */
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

/** 校验并规范化后端地址；非法时返回 null。 */
function normalizeApiBaseUrl(value) {
  var raw = typeof value === "string" ? value.trim() : "";
  if (!raw) return null;
  if (!/^https?:\/\//i.test(raw)) return null;
  var parsed;
  try {
    parsed = new URL(raw);
  } catch (error) {
    return null;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
  if (!parsed.hostname) return null;
  return raw.replace(/\/+$/, "");
}

/** 当前站点是否已被屏蔽（支持精确域名与 *.example.com 通配）。 */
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

/** 从标签页 URL 中提取可屏蔽的域名；非网页返回空串。 */
function extractHostname(url) {
  var raw = typeof url === "string" ? url.trim() : "";
  if (!/^https?:\/\//i.test(raw)) return "";
  try {
    var parsed = new URL(raw);
    return normalizeHostname(parsed.hostname);
  } catch (error) {
    return "";
  }
}

/** 把后端返回的错误分类翻译成清晰中文提示。 */
function describeHealthFailure(result) {
  var error = result && typeof result.error === "string" ? result.error : "";
  if (error === "offline") return STATUS_TEXT.offline;
  if (error === "bad_request") return STATUS_TEXT.invalid;
  var message = result && typeof result.message === "string" ? result.message.trim() : "";
  if (message) return message;
  return STATUS_TEXT.failed;
}

/* ------------------------------------------------------------------ */
/* 浏览器环境下的 UI 绑定（Node 单测环境自动跳过）                      */
/* ------------------------------------------------------------------ */

function initPopup() {
  var doc = document;
  var toggleEnabled = doc.getElementById("toggle-enabled");
  var toggleEnabledLabel = doc.getElementById("toggle-enabled-label");
  var switchHint = doc.getElementById("switch-hint");
  var siteChip = doc.getElementById("site-chip");
  var siteHint = doc.getElementById("site-hint");
  var toggleSite = doc.getElementById("toggle-site");
  var toggleSiteLabel = doc.getElementById("toggle-site-label");
  var apiInput = doc.getElementById("api-base-url");
  var apiChip = doc.getElementById("api-chip");
  var saveApi = doc.getElementById("save-api");
  var testApi = doc.getElementById("test-api");
  var statusBox = doc.getElementById("api-status");
  var statusText = doc.getElementById("api-status-text");

  var state = {
    enabled: true,
    blockedDomains: [],
    apiBaseUrl: DEFAULT_API_BASE_URL,
    hostname: "",
    testing: false,
  };

  function setStatus(kind, text) {
    if (!statusBox || !statusText) return;
    statusBox.setAttribute("data-state", kind);
    statusText.textContent = text;
  }

  function renderEnabled() {
    if (toggleEnabled) toggleEnabled.setAttribute("aria-checked", state.enabled ? "true" : "false");
    if (toggleEnabledLabel) toggleEnabledLabel.textContent = state.enabled ? "启用划词" : "已关闭";
    if (switchHint) {
      switchHint.textContent = state.enabled
        ? "已开启：在网页划选英文即可查词"
        : "已关闭：所有网页暂停划词查词";
    }
  }

  function renderSite() {
    var blocked = state.hostname ? isHostBlocked(state.hostname, state.blockedDomains) : false;

    if (siteChip) {
      siteChip.textContent = state.hostname || "非网页";
      siteChip.className = blocked ? "chip chip--blocked" : "chip";
    }

    if (!state.hostname) {
      if (siteHint) siteHint.textContent = "当前页面不是网页（如 chrome:// 设置页），无法屏蔽";
      if (toggleSite) toggleSite.disabled = true;
      if (toggleSiteLabel) toggleSiteLabel.textContent = "当前页面不可屏蔽";
      return;
    }

    if (siteHint) {
      siteHint.textContent = blocked
        ? "该网站已屏蔽，划词助手在此站点保持静默"
        : "屏蔽后该网站不再弹出划词浮层";
    }
    if (toggleSite) {
      toggleSite.disabled = false;
      toggleSite.className = blocked ? "btn btn--danger btn--block" : "btn btn--ghost btn--block";
    }
    if (toggleSiteLabel) toggleSiteLabel.textContent = blocked ? "取消屏蔽" : "屏蔽当前网站";
  }

  function renderApiChip() {
    if (!apiChip) return;
    var isLocal = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(?:[/?#]|$)/i.test(
      state.apiBaseUrl,
    );
    apiChip.textContent = isLocal ? "本地服务" : "线上服务";
    apiChip.className = isLocal ? "chip chip--muted" : "chip";
  }

  function renderAll() {
    renderEnabled();
    renderSite();
    renderApiChip();
  }

  function persist(patch) {
    return new Promise(function resolvePersist(resolve) {
      try {
        chrome.storage.sync.set(patch, function onSet() {
          resolve();
        });
      } catch (error) {
        resolve();
      }
    });
  }

  function sendMessage(message) {
    return new Promise(function resolveMessage(resolve) {
      try {
        chrome.runtime.sendMessage(message, function onResponse(response) {
          var lastError = chrome.runtime && chrome.runtime.lastError;
          if (lastError) {
            resolve({ ok: false, error: "runtime", message: String(lastError.message || "") });
            return;
          }
          resolve(response || { ok: false, error: "empty" });
        });
      } catch (error) {
        resolve({ ok: false, error: "runtime", message: String((error && error.message) || "") });
      }
    });
  }

  function loadSettings() {
    return new Promise(function resolveLoad(resolve) {
      try {
        chrome.storage.sync.get(
          { enabled: true, blockedDomains: [], apiBaseUrl: DEFAULT_API_BASE_URL },
          function onGot(items) {
            var source = items || {};
            resolve({
              enabled: source.enabled !== false,
              blockedDomains: Array.isArray(source.blockedDomains) ? source.blockedDomains : [],
              apiBaseUrl:
                normalizeApiBaseUrl(source.apiBaseUrl) || DEFAULT_API_BASE_URL,
            });
          },
        );
      } catch (error) {
        resolve({
          enabled: true,
          blockedDomains: [],
          apiBaseUrl: DEFAULT_API_BASE_URL,
        });
      }
    });
  }

  function loadActiveTabHostname() {
    return new Promise(function resolveTab(resolve) {
      try {
        chrome.tabs.query({ active: true, currentWindow: true }, function onTabs(tabs) {
          var lastError = chrome.runtime && chrome.runtime.lastError;
          if (lastError || !Array.isArray(tabs) || !tabs.length) {
            resolve("");
            return;
          }
          resolve(extractHostname(tabs[0] && tabs[0].url));
        });
      } catch (error) {
        resolve("");
      }
    });
  }

  /* ---------- 事件绑定 ---------- */

  if (toggleEnabled) {
    toggleEnabled.addEventListener("click", function onToggleEnabled() {
      state.enabled = !state.enabled;
      renderEnabled();
      persist({ enabled: state.enabled }).then(function onPersisted() {
        sendMessage({ type: "EXT_SYNC_BADGE", enabled: state.enabled });
      });
    });
  }

  if (toggleSite) {
    toggleSite.addEventListener("click", function onToggleSite() {
      if (!state.hostname) return;
      var host = state.hostname;
      var list = state.blockedDomains.slice();
      var index = -1;
      for (var i = 0; i < list.length; i += 1) {
        if (normalizeHostname(list[i]) === host) {
          index = i;
          break;
        }
      }
      if (index >= 0) list.splice(index, 1);
      else list.push(host);

      state.blockedDomains = list;
      renderSite();
      persist({ blockedDomains: list });
    });
  }

  if (saveApi) {
    saveApi.addEventListener("click", function onSaveApi() {
      var normalized = normalizeApiBaseUrl(apiInput ? apiInput.value : "");
      if (!normalized) {
        if (apiInput) apiInput.setAttribute("aria-invalid", "true");
        setStatus("error", STATUS_TEXT.invalid);
        return;
      }
      if (apiInput) {
        apiInput.removeAttribute("aria-invalid");
        apiInput.value = normalized;
      }
      state.apiBaseUrl = normalized;
      renderApiChip();
      persist({ apiBaseUrl: normalized }).then(function onPersisted() {
        setStatus("ok", "已保存后端地址：" + normalized);
      });
    });
  }

  if (testApi) {
    testApi.addEventListener("click", function onTestApi() {
      if (state.testing) return;
      var normalized = normalizeApiBaseUrl(apiInput ? apiInput.value : "");
      if (!normalized) {
        if (apiInput) apiInput.setAttribute("aria-invalid", "true");
        setStatus("error", STATUS_TEXT.invalid);
        return;
      }
      if (apiInput) {
        apiInput.removeAttribute("aria-invalid");
        apiInput.value = normalized;
      }

      state.testing = true;
      testApi.disabled = true;
      setStatus("loading", STATUS_TEXT.loading);

      var previous = state.apiBaseUrl;
      state.apiBaseUrl = normalized;
      renderApiChip();

      persist({ apiBaseUrl: normalized })
        .then(function onSaved() {
          return sendMessage({ type: "EXT_HEALTH" });
        })
        .then(function onHealth(result) {
          state.testing = false;
          testApi.disabled = false;
          if (result && result.ok === true) {
            setStatus("ok", STATUS_TEXT.ok + "（" + normalized + "）");
            return;
          }
          var error = result && typeof result.error === "string" ? result.error : "";
          setStatus(error === "offline" ? "warn" : "error", describeHealthFailure(result));
        })
        .catch(function onFailed() {
          state.testing = false;
          testApi.disabled = false;
          state.apiBaseUrl = previous;
          renderApiChip();
          setStatus("error", STATUS_TEXT.failed);
        });
    });
  }

  if (apiInput) {
    apiInput.addEventListener("input", function onInput() {
      apiInput.removeAttribute("aria-invalid");
    });
  }

  /* ---------- 初始化 ---------- */

  Promise.all([loadSettings(), loadActiveTabHostname()]).then(function onReady(values) {
    var settings = values[0];
    state.enabled = settings.enabled;
    state.blockedDomains = settings.blockedDomains;
    state.apiBaseUrl = settings.apiBaseUrl;
    state.hostname = values[1];

    if (apiInput) apiInput.value = state.apiBaseUrl;
    renderAll();
    setStatus("idle", STATUS_TEXT.idle);
  });
}

if (typeof document !== "undefined" && typeof chrome !== "undefined" && chrome.storage) {
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initPopup);
  } else {
    initPopup();
  }
}

// 供 Node 侧单测/调试复用（浏览器环境中 module 不存在，自动跳过）。
if (typeof module !== "undefined" && module && module.exports) {
  module.exports = {
    DEFAULT_API_BASE_URL: DEFAULT_API_BASE_URL,
    STATUS_TEXT: STATUS_TEXT,
    normalizeHostname: normalizeHostname,
    normalizeApiBaseUrl: normalizeApiBaseUrl,
    isHostBlocked: isHostBlocked,
    extractHostname: extractHostname,
    describeHealthFailure: describeHealthFailure,
  };
}
