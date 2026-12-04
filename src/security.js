const TAG_RE = /<\s*\/?\s*(?:script|iframe|object|embed|svg|img|link|style|meta|base|form|input)\b/i;
const GENERIC_TAG_RE = /<\s*\/?\s*[a-z][^>]*>/i;
const PROTOCOL_RE = /(?:javascript|vbscript)\s*:/i;
const DATA_HTML_RE = /data\s*:\s*(?:text\/html|image\/svg|application\/xhtml)/i;
const EVENT_RE = /\bon(?:error|load|click|mouseover|focus|submit|input)\s*=/i;
const SCRIPTISH_RE = /\b(?:document\.(?:cookie|write)|window\.location|eval\s*\(|fetch\s*\()/i;

/** Returns a human-readable reason when the prompt looks like an injection attempt. */
export function detectInjection(text) {
  if (typeof text !== 'string' || text.length === 0) return null;
  if (TAG_RE.test(text) || GENERIC_TAG_RE.test(text)) {
    return '界面配置不接受任何 HTML 标签，包括 <script>、<iframe>、<img> 等。';
  }
  if (PROTOCOL_RE.test(text)) return '界面配置不接受 javascript: 或 vbscript: 协议。';
  if (DATA_HTML_RE.test(text)) return '界面配置不接受 data:text/html、data:image/svg 等可执行内容。';
  if (EVENT_RE.test(text)) return '界面配置不接受 onerror、onload 等事件处理器。';
  if (SCRIPTISH_RE.test(text)) return '界面配置不接受脚本表达式。';
  return null;
}

export function injectionReply(reason) {
  return `这一步不能执行：${reason}\n\n界面保持不变。你可以换成白名单内的描述，例如「在画面中央加一个圆形头像」或「背景换成深色」。`;
}
