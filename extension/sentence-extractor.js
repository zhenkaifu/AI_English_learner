/**
 * WordQuest 划词助手 —— 原句提取与划词过滤纯逻辑模块。
 *
 * 该文件同时被 content script（浏览器）与 Vitest（Node）加载，
 * 因此不依赖任何 DOM API，只做纯字符串 / 纯对象判断。
 * 通过 globalThis.WordQuestExtractor 暴露接口。
 */
(function initWordQuestExtractor(root) {
  "use strict";

  /** 选区允许的最大长度（字符数），超过视为误选（整段/整页）。 */
  var MAX_SELECTION_LENGTH = 45;
  /** 原句允许的最大长度（字符数），超出后按词边界截断。 */
  var MAX_SENTENCE_LENGTH = 240;

  /** 英文单词或短语：字母开头结尾，中间允许撇号、连字符与空格。 */
  var ENGLISH_PHRASE_RE = /^[A-Za-z](?:[A-Za-z'’\- ]*[A-Za-z])?$/;

  /** 句末标点（英文 . ! ? 与中文 。！？…），用于切分自然句。 */
  var SENTENCE_BOUNDARY_RE = /[.!?。！？…]+/g;

  /** 常见缩写，避免在缩写点号处错误断句。 */
  var ABBREVIATIONS = [
    "mr",
    "mrs",
    "ms",
    "dr",
    "prof",
    "sr",
    "jr",
    "st",
    "vs",
    "etc",
    "e.g",
    "i.e",
    "a.m",
    "p.m",
    "u.s",
    "u.k",
  ];

  /** 可编辑元素标签，划词在这些元素内应被忽略。 */
  var EDITABLE_TAGS = ["input", "textarea", "select"];

  function collapseWhitespace(text) {
    return String(text == null ? "" : text)
      .replace(/[\s\u00a0\u3000]+/g, " ")
      .trim();
  }

  /**
   * 判断划选文本是否是合法的英文单词 / 短语。
   * 过滤空白、非英文（含中文、数字、符号）与超长选区。
   */
  function isValidEnglishSelection(text) {
    if (typeof text !== "string") return false;
    var value = collapseWhitespace(text);
    if (!value) return false;
    if (value.length > MAX_SELECTION_LENGTH) return false;
    if (!ENGLISH_PHRASE_RE.test(value)) return false;
    // 至少包含一个英文字母，且不允许连续空格（collapse 后已保证）。
    return /[A-Za-z]/.test(value);
  }

  /**
   * 判断事件目标是否位于输入框 / 文本域 / 可编辑区域内。
   * 传入的可以是 DOM 元素，也可以是形如 { tagName, isContentEditable } 的普通对象。
   */
  function isEditableTarget(target) {
    if (!target || typeof target !== "object") return false;
    if (target.isContentEditable === true) return true;

    var tagName = typeof target.tagName === "string" ? target.tagName.toLowerCase() : "";
    if (EDITABLE_TAGS.indexOf(tagName) !== -1) return true;

    // 兜底：部分元素通过属性声明可编辑（如 contenteditable="" / "true"）。
    var attr = typeof target.getAttribute === "function" ? target.getAttribute("contenteditable") : null;
    if (attr === "" || attr === "true" || attr === "plaintext-only") return true;

    return false;
  }

  /** 判断句末点号是否属于缩写（Mr. / e.g. / U.S. 等），是则不应断句。 */
  function isAbbreviationDot(text, dotIndex) {
    var head = text.slice(0, dotIndex);
    var match = /([A-Za-z][A-Za-z.]*)$/.exec(head);
    if (!match) return false;
    var token = match[1].toLowerCase().replace(/\.+$/, "");
    if (!token) return false;
    if (ABBREVIATIONS.indexOf(token) !== -1) return true;
    // 单字母缩写（如 "J. K. Rowling" 中的 "J."）。
    return token.length === 1;
  }

  /** 把段落文本切成 [{ start, end }] 的自然句区间。 */
  function splitSentences(text) {
    var ranges = [];
    var start = 0;
    SENTENCE_BOUNDARY_RE.lastIndex = 0;

    var match = SENTENCE_BOUNDARY_RE.exec(text);
    while (match) {
      var end = match.index + match[0].length;
      var isDot = match[0].charAt(0) === ".";
      var nextChar = text.charAt(end);
      var keepGoing = isDot && (isAbbreviationDot(text, match.index) || /[A-Za-z0-9]/.test(nextChar));

      if (!keepGoing) {
        ranges.push({ start: start, end: end });
        start = end;
      }
      match = SENTENCE_BOUNDARY_RE.exec(text);
    }

    if (start < text.length) ranges.push({ start: start, end: text.length });
    return ranges;
  }

  /** 按词边界把过长文本截断到 limit 以内，并补省略号。 */
  function truncateSentence(text, limit) {
    var max = typeof limit === "number" && limit > 0 ? limit : MAX_SENTENCE_LENGTH;
    if (text.length <= max) return text;
    var slice = text.slice(0, max);
    var lastSpace = slice.lastIndexOf(" ");
    if (lastSpace > max * 0.5) slice = slice.slice(0, lastSpace);
    return slice.replace(/[\s,;:.\-]+$/, "") + "…";
  }

  /**
   * 从段落文本中截取包含选中词的完整自然句。
   * 找不到选中词时退化为首句；结果统一清理空白并限制长度。
   */
  function extractContextSentence(paragraphText, selection, options) {
    var opts = options || {};
    var limit =
      typeof opts.maxLength === "number" && opts.maxLength > 0 ? opts.maxLength : MAX_SENTENCE_LENGTH;

    var text = collapseWhitespace(paragraphText);
    if (!text) return "";

    var needle = collapseWhitespace(selection);
    if (!needle) return truncateSentence(text, limit);

    var haystack = text.toLowerCase();
    var target = needle.toLowerCase();
    var hitIndex = haystack.indexOf(target);

    if (hitIndex === -1) {
      var sentences = splitSentences(text);
      var first = sentences.length ? text.slice(sentences[0].start, sentences[0].end) : text;
      return truncateSentence(collapseWhitespace(first), limit);
    }

    var hitEnd = hitIndex + target.length;
    var ranges = splitSentences(text);
    var chosen = null;

    for (var i = 0; i < ranges.length; i += 1) {
      var range = ranges[i];
      if (hitIndex >= range.start && hitEnd <= range.end) {
        chosen = range;
        break;
      }
    }

    // 选区跨越句界（例如选中了带标点的短语）时，取覆盖选区的那一句。
    if (!chosen) {
      for (var j = 0; j < ranges.length; j += 1) {
        var candidate = ranges[j];
        if (candidate.end > hitIndex && candidate.start < hitEnd) {
          chosen = candidate;
          break;
        }
      }
    }

    var sentence = chosen ? text.slice(chosen.start, chosen.end) : text;
    return truncateSentence(collapseWhitespace(sentence), limit);
  }

  var api = {
    MAX_SELECTION_LENGTH: MAX_SELECTION_LENGTH,
    MAX_SENTENCE_LENGTH: MAX_SENTENCE_LENGTH,
    isValidEnglishSelection: isValidEnglishSelection,
    isEditableTarget: isEditableTarget,
    extractContextSentence: extractContextSentence,
    collapseWhitespace: collapseWhitespace,
    splitSentences: splitSentences,
  };

  root.WordQuestExtractor = api;

  // 兼容 CommonJS（Node 测试环境直接 require 时也能拿到同一份实现）。
  if (typeof module !== "undefined" && module && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : this);
