import crypto from 'node:crypto';

/**
 * The UI document is the complete source of truth for everything the visitor
 * sees around (and including) the chat surface.  It is deliberately boring:
 * a tiny, fully enumerated JSON tree with no HTML, no CSS, no script and no
 * free-form URLs.  Anything outside this module's vocabulary is rejected.
 */

export const UI_VERSION = 1;
export const MAX_UI_BYTES = 64 * 1024;
export const MAX_NODES = 160;
export const MAX_DEPTH = 10;
export const MAX_CHILDREN = 16;

export const LAYOUT_TYPES = ['center', 'column', 'row', 'grid'];
export const NODE_TYPES = [...LAYOUT_TYPES, 'card', 'avatar', 'image', 'text', 'button', 'chat'];
export const BUTTON_ACTIONS = ['new-chat', 'open-history', 'logout'];

export const LIGHT_THEME = Object.freeze({
  mode: 'light',
  accent: '#4f46e5',
  background: '#f5f6fb',
  surface: '#ffffff',
  text: '#171923',
  muted: '#667085',
  border: '#e4e7ec',
  radius: 20,
  fontScale: 1,
});

export const DARK_THEME = Object.freeze({
  mode: 'dark',
  accent: '#818cf8',
  background: '#0b1020',
  surface: '#121a2e',
  text: '#eef2ff',
  muted: '#9aa7c2',
  border: '#26324c',
  radius: 20,
  fontScale: 1,
});

const NODE_FIELDS = Object.freeze({
  center: ['type', 'id', 'gap', 'padding', 'maxWidth', 'children'],
  column: ['type', 'id', 'gap', 'padding', 'maxWidth', 'children'],
  row: ['type', 'id', 'gap', 'padding', 'maxWidth', 'children'],
  grid: ['type', 'id', 'gap', 'padding', 'maxWidth', 'columns', 'children'],
  card: ['type', 'id', 'padding', 'tone', 'children'],
  avatar: ['type', 'id', 'src', 'size', 'shape', 'alt'],
  image: ['type', 'id', 'src', 'alt', 'width', 'height', 'radius', 'fit'],
  text: ['type', 'id', 'text', 'variant', 'align'],
  button: ['type', 'id', 'label', 'action', 'tone', 'size'],
  chat: ['type', 'id'],
});

const THEME_FIELDS = [
  'mode',
  'accent',
  'background',
  'surface',
  'text',
  'muted',
  'border',
  'radius',
  'fontScale',
];
const BACKGROUND_FIELDS = ['color', 'image', 'overlay', 'blur'];

const TEXT_VARIANTS = ['h1', 'h2', 'body', 'caption', 'brand'];
const TEXT_ALIGNS = ['left', 'center', 'right'];
const TONES = ['surface', 'muted', 'accent'];
const BUTTON_TONES = ['primary', 'ghost'];
const BUTTON_SIZES = ['sm', 'md'];
const SHAPES = ['circle', 'rounded'];
const FITS = ['cover', 'contain'];

const COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const ID_RE = /^[a-z][a-z0-9-]{0,31}$/;
const ASSET_RE = /^\/assets\/uploads\/[a-f0-9]{64}\.(?:png|jpg|webp|gif)$/;
const FIXED_AVATAR_RE = /^\/assets\/avatars\/[a-z0-9-]+\.(?:png|jpg|jpeg|webp)$/;
const PLACEHOLDER = '/assets/placeholder-avatar.svg';
const CONTROL_RE = /[\u0000-\u001f\u007f]/;
const DANGEROUS_TEXT_RE = /<\s*\/?\s*[a-z!]|javascript\s*:|vbscript\s*:|data\s*:\s*(?:text\/html|image\/svg|application\/xhtml)|on(?:error|load|click|mouseover|focus)\s*=/i;

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
}

function rejectUnknown(obj, allowed, path, errors) {
  for (const key of Object.keys(obj)) {
    if (!allowed.includes(key)) {
      errors.push({ path: `${path}.${key}`, message: `不允许的字段 "${key}"` });
    }
  }
}

function color(value, path, errors, fallback) {
  if (value === undefined) return fallback;
  if (typeof value !== 'string' || !COLOR_RE.test(value)) {
    errors.push({ path, message: '颜色必须是 #RRGGBB 格式的十六进制值' });
    return fallback;
  }
  return value.toLowerCase();
}

function integer(value, path, errors, { min, max, fallback }) {
  if (value === undefined) return fallback;
  if (!Number.isInteger(value) || value < min || value > max) {
    errors.push({ path, message: `必须是 ${min}–${max} 之间的整数` });
    return fallback;
  }
  return value;
}

function number(value, path, errors, { min, max, fallback }) {
  if (value === undefined) return fallback;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
    errors.push({ path, message: `必须是 ${min}–${max} 之间的数字` });
    return fallback;
  }
  return Math.round(value * 100) / 100;
}

function enumValue(value, path, errors, allowed, fallback) {
  if (value === undefined) return fallback;
  if (typeof value !== 'string' || !allowed.includes(value)) {
    errors.push({ path, message: `必须是以下值之一：${allowed.join(', ')}` });
    return fallback;
  }
  return value;
}

function safeText(value, path, errors, { min = 1, max = 280, fallback } = {}) {
  if (value === undefined) {
    if (fallback === undefined) errors.push({ path, message: '缺少必填文本' });
    return fallback;
  }
  if (typeof value !== 'string') {
    errors.push({ path, message: '必须是字符串' });
    return fallback;
  }
  const text = value.trim();
  if (text.length < min || text.length > max) {
    errors.push({ path, message: `长度必须在 ${min}–${max} 个字符之间` });
    return fallback;
  }
  if (CONTROL_RE.test(text)) {
    errors.push({ path, message: '不能包含控制字符' });
    return fallback;
  }
  if (DANGEROUS_TEXT_RE.test(text) || text.includes('<') || text.includes('>')) {
    errors.push({ path, message: '不能包含 HTML、脚本或协议片段' });
    return fallback;
  }
  return text;
}

/**
 * Only https URLs (no credentials, no literal/private hosts) or an uploaded
 * asset path we created ourselves.  This blocks javascript:, data:, file:,
 * protocol-relative URLs and SSRF-ish literals.
 */
export function validateImageUrl(value, path, errors, { nullable = false } = {}) {
  if (value === null || value === undefined) {
    if (nullable) return null;
    errors.push({ path, message: '缺少图片地址' });
    return null;
  }
  if (typeof value !== 'string') {
    errors.push({ path, message: '图片地址必须是字符串' });
    return null;
  }
  const url = value.trim();
  if (url.length === 0 || url.length > 600) {
    errors.push({ path, message: '图片地址长度必须在 1–600 之间' });
    return null;
  }
  if (url === PLACEHOLDER || ASSET_RE.test(url) || FIXED_AVATAR_RE.test(url)) return url;

  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    errors.push({ path, message: '图片地址不是合法 URL，只允许 https:// 外链或本地上传' });
    return null;
  }
  if (parsed.protocol !== 'https:') {
    errors.push({ path, message: '外部图片只允许 https:// 地址' });
    return null;
  }
  if (parsed.username || parsed.password) {
    errors.push({ path, message: 'URL 不能包含用户名或密码' });
    return null;
  }
  const host = parsed.hostname.toLowerCase();
  const isIpv4 = /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host);
  const isIpv6 = host.includes(':') || host.startsWith('[');
  if (isIpv4 || isIpv6) {
    errors.push({ path, message: '不允许使用 IP 地址作为图片主机' });
    return null;
  }
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
    errors.push({ path, message: '不允许使用内网主机名' });
    return null;
  }
  if (parsed.port && parsed.port !== '443') {
    errors.push({ path, message: '外部图片只允许 https 默认端口' });
    return null;
  }
  return parsed.href;
}

function parseTheme(raw, errors) {
  if (raw === undefined) raw = {};
  if (!isPlainObject(raw)) {
    errors.push({ path: 'theme', message: '必须是对象' });
    return { ...LIGHT_THEME };
  }
  rejectUnknown(raw, THEME_FIELDS, 'theme', errors);
  const mode = enumValue(raw.mode, 'theme.mode', errors, ['light', 'dark'], 'light');
  const base = mode === 'dark' ? DARK_THEME : LIGHT_THEME;
  return {
    mode,
    accent: color(raw.accent, 'theme.accent', errors, base.accent),
    background: color(raw.background, 'theme.background', errors, base.background),
    surface: color(raw.surface, 'theme.surface', errors, base.surface),
    text: color(raw.text, 'theme.text', errors, base.text),
    muted: color(raw.muted, 'theme.muted', errors, base.muted),
    border: color(raw.border, 'theme.border', errors, base.border),
    radius: integer(raw.radius, 'theme.radius', errors, { min: 0, max: 32, fallback: base.radius }),
    fontScale: number(raw.fontScale, 'theme.fontScale', errors, { min: 0.85, max: 1.3, fallback: 1 }),
  };
}

function parseBackground(raw, theme, errors) {
  if (raw === undefined) raw = {};
  if (!isPlainObject(raw)) {
    errors.push({ path: 'background', message: '必须是对象' });
    return { color: theme.background, image: null, overlay: 0.32, blur: 0 };
  }
  rejectUnknown(raw, BACKGROUND_FIELDS, 'background', errors);
  return {
    color: color(raw.color, 'background.color', errors, theme.background),
    image: validateImageUrl(raw.image, 'background.image', errors, { nullable: true }),
    overlay: number(raw.overlay, 'background.overlay', errors, { min: 0, max: 0.85, fallback: 0.32 }),
    blur: integer(raw.blur, 'background.blur', errors, { min: 0, max: 24, fallback: 0 }),
  };
}

function parseChildren(raw, path, errors, ctx, depth) {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) {
    errors.push({ path, message: 'children 必须是数组' });
    return [];
  }
  if (raw.length > MAX_CHILDREN) {
    errors.push({ path, message: `最多允许 ${MAX_CHILDREN} 个子组件` });
    return [];
  }
  return raw.map((child, index) => parseNode(child, `${path}[${index}]`, errors, ctx, depth + 1)).filter(Boolean);
}

function parseId(raw, path, errors, ctx) {
  if (raw === undefined) return undefined;
  if (typeof raw !== 'string' || !ID_RE.test(raw)) {
    errors.push({ path, message: 'id 必须形如 lower-case-id（小写字母开头，可含数字与连字符）' });
    return undefined;
  }
  if (ctx.ids.has(raw)) {
    errors.push({ path, message: `id "${raw}" 重复` });
    return undefined;
  }
  ctx.ids.add(raw);
  return raw;
}

function parseNode(raw, path, errors, ctx, depth) {
  ctx.nodes += 1;
  if (depth > MAX_DEPTH) {
    errors.push({ path, message: `组件树最多 ${MAX_DEPTH} 层` });
    return null;
  }
  if (ctx.nodes > MAX_NODES) {
    errors.push({ path, message: `组件总数不能超过 ${MAX_NODES}` });
    return null;
  }
  if (!isPlainObject(raw)) {
    errors.push({ path, message: '组件必须是对象' });
    return null;
  }
  const type = raw.type;
  if (typeof type !== 'string' || !NODE_TYPES.includes(type)) {
    errors.push({ path: `${path}.type`, message: `不支持的组件类型，只允许：${NODE_TYPES.join(', ')}` });
    return null;
  }
  rejectUnknown(raw, NODE_FIELDS[type], path, errors);
  const id = parseId(raw.id, `${path}.id`, errors, ctx);
  const node = { type };
  if (id) node.id = id;

  if (LAYOUT_TYPES.includes(type)) {
    node.gap = integer(raw.gap, `${path}.gap`, errors, { min: 0, max: 48, fallback: 16 });
    node.padding = integer(raw.padding, `${path}.padding`, errors, { min: 0, max: 72, fallback: 0 });
    node.maxWidth = integer(raw.maxWidth, `${path}.maxWidth`, errors, { min: 280, max: 1200, fallback: type === 'column' ? 880 : 1040 });
    if (type === 'grid') {
      node.columns = integer(raw.columns, `${path}.columns`, errors, { min: 1, max: 4, fallback: 2 });
    }
    node.children = parseChildren(raw.children, `${path}.children`, errors, ctx, depth);
    return node;
  }

  if (type === 'card') {
    node.padding = integer(raw.padding, `${path}.padding`, errors, { min: 0, max: 48, fallback: 20 });
    node.tone = enumValue(raw.tone, `${path}.tone`, errors, TONES, 'surface');
    node.children = parseChildren(raw.children, `${path}.children`, errors, ctx, depth);
    return node;
  }

  if (type === 'avatar') {
    node.src = validateImageUrl(raw.src, `${path}.src`, errors, { nullable: true });
    node.size = integer(raw.size, `${path}.size`, errors, { min: 28, max: 180, fallback: 80 });
    node.shape = enumValue(raw.shape, `${path}.shape`, errors, SHAPES, 'circle');
    node.alt = safeText(raw.alt, `${path}.alt`, errors, { min: 0, max: 100, fallback: 'AI 助手' });
    return node;
  }

  if (type === 'image') {
    node.src = validateImageUrl(raw.src, `${path}.src`, errors);
    node.alt = safeText(raw.alt, `${path}.alt`, errors, { min: 0, max: 120, fallback: '界面图片' });
    node.width = integer(raw.width, `${path}.width`, errors, { min: 24, max: 1200, fallback: 320 });
    node.height = integer(raw.height, `${path}.height`, errors, { min: 24, max: 1200, fallback: 200 });
    node.radius = integer(raw.radius, `${path}.radius`, errors, { min: 0, max: 64, fallback: 16 });
    node.fit = enumValue(raw.fit, `${path}.fit`, errors, FITS, 'cover');
    return node;
  }

  if (type === 'text') {
    node.text = safeText(raw.text, `${path}.text`, errors, { min: 1, max: 280 });
    node.variant = enumValue(raw.variant, `${path}.variant`, errors, TEXT_VARIANTS, 'body');
    node.align = enumValue(raw.align, `${path}.align`, errors, TEXT_ALIGNS, 'left');
    return node;
  }

  if (type === 'button') {
    node.label = safeText(raw.label, `${path}.label`, errors, { min: 1, max: 40 });
    node.action = enumValue(raw.action, `${path}.action`, errors, BUTTON_ACTIONS, 'new-chat');
    node.tone = enumValue(raw.tone, `${path}.tone`, errors, BUTTON_TONES, 'primary');
    node.size = enumValue(raw.size, `${path}.size`, errors, BUTTON_SIZES, 'md');
    return node;
  }

  // chat
  ctx.chats += 1;
  return node;
}

/**
 * @returns {{ok: true, ui: object, hash: string} | {ok: false, errors: Array<{path: string, message: string}>}}
 */
export function validateUi(input) {
  const errors = [];
  if (!isPlainObject(input)) {
    return { ok: false, errors: [{ path: '$', message: '界面配置必须是 JSON 对象' }] };
  }
  rejectUnknown(input, ['version', 'theme', 'background', 'layout'], '$', errors);
  if (input.version !== UI_VERSION) {
    errors.push({ path: 'version', message: `version 必须为 ${UI_VERSION}` });
  }
  const theme = parseTheme(input.theme, errors);
  const background = parseBackground(input.background, theme, errors);
  const ctx = { nodes: 0, chats: 0, ids: new Set() };

  let layout = null;
  if (!input.layout) {
    errors.push({ path: 'layout', message: '缺少布局树' });
  } else if (!isPlainObject(input.layout) || !LAYOUT_TYPES.includes(input.layout.type)) {
    errors.push({ path: 'layout.type', message: `根布局必须是 ${LAYOUT_TYPES.join(', ')} 之一` });
  } else {
    layout = parseNode(input.layout, 'layout', errors, ctx, 0);
  }

  if (ctx.chats !== 1) {
    errors.push({ path: 'layout', message: `必须且只能包含一个 chat 对话组件（当前 ${ctx.chats} 个）` });
  }
  if (errors.length > 0) {
    return { ok: false, errors: errors.slice(0, 40) };
  }

  const ui = { version: UI_VERSION, theme, background, layout };
  const json = JSON.stringify(ui);
  if (Buffer.byteLength(json, 'utf8') > MAX_UI_BYTES) {
    return { ok: false, errors: [{ path: '$', message: `界面配置不能超过 ${MAX_UI_BYTES / 1024} KB` }] };
  }
  return { ok: true, ui, hash: hashUi(ui) };
}

export function parseUiText(text) {
  if (typeof text !== 'string') {
    return { ok: false, errors: [{ path: '$', message: '界面配置必须是字符串' }] };
  }
  if (Buffer.byteLength(text, 'utf8') > MAX_UI_BYTES) {
    return { ok: false, errors: [{ path: '$', message: `界面配置不能超过 ${MAX_UI_BYTES / 1024} KB` }] };
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    return { ok: false, errors: [{ path: '$', message: `JSON 解析失败：${error.message}` }] };
  }
  return validateUi(parsed);
}

export function hashUi(ui) {
  return crypto.createHash('sha256').update(JSON.stringify(ui)).digest('hex');
}

export function serializeUi(ui) {
  return `${JSON.stringify(ui, null, 2)}\n`;
}

export function countNodes(node) {
  if (!node || typeof node !== 'object') return {};
  const counts = { [node.type]: 1 };
  for (const child of node.children || []) {
    const sub = countNodes(child);
    for (const [key, value] of Object.entries(sub)) counts[key] = (counts[key] || 0) + value;
  }
  return counts;
}

const THEME_LABELS = {
  mode: '主题模式',
  accent: '主题色',
  background: '背景色',
  surface: '卡片颜色',
  text: '文字颜色',
  muted: '次要文字颜色',
  border: '边框颜色',
  radius: '圆角',
  fontScale: '字号',
};
const TYPE_LABELS = {
  avatar: '头像',
  image: '图片',
  text: '文字',
  button: '按钮',
  card: '卡片',
  chat: '对话区',
  center: '居中布局',
  column: '纵向布局',
  row: '横向布局',
  grid: '网格布局',
};

/** Human-friendly list used by the preview bar. */
export function describeDiff(before, after) {
  if (!before || !after) return ['替换界面结构'];
  const changes = [];
  for (const key of THEME_FIELDS) {
    if (before.theme?.[key] !== after.theme?.[key]) {
      const label = THEME_LABELS[key] || key;
      changes.push(`${label}：${String(before.theme?.[key])} → ${String(after.theme?.[key])}`);
    }
  }
  if (JSON.stringify(before.background) !== JSON.stringify(after.background)) {
    const b = before.background || {};
    const a = after.background || {};
    if (b.image !== a.image) changes.push(a.image ? '更换背景图片' : '移除背景图片');
    if (b.color !== a.color) changes.push(`画布背景：${b.color} → ${a.color}`);
    if (b.overlay !== a.overlay || b.blur !== a.blur) changes.push('调整背景质感');
  }
  if (before.layout?.type !== after.layout?.type) {
    changes.push(`根布局：${TYPE_LABELS[before.layout?.type] || before.layout?.type} → ${TYPE_LABELS[after.layout?.type] || after.layout?.type}`);
  }
  const beforeCounts = countNodes(before.layout);
  const afterCounts = countNodes(after.layout);
  for (const type of NODE_TYPES) {
    const delta = (afterCounts[type] || 0) - (beforeCounts[type] || 0);
    if (delta > 0) changes.push(`新增 ${delta} 个${TYPE_LABELS[type] || type}`);
    if (delta < 0) changes.push(`移除 ${-delta} 个${TYPE_LABELS[type] || type}`);
  }
  const leaves = (node, out = []) => {
    if (!node || typeof node !== 'object') return out;
    if (['avatar', 'image', 'text', 'button'].includes(node.type)) out.push(node);
    for (const child of node.children || []) leaves(child, out);
    return out;
  };
  const beforeLeaves = leaves(before.layout);
  const afterLeaves = leaves(after.layout);
  for (const type of ['avatar', 'image', 'text', 'button']) {
    const b = beforeLeaves.filter((node) => node.type === type);
    const a = afterLeaves.filter((node) => node.type === type);
    if (b.length === a.length && b.length > 0 && JSON.stringify(b) !== JSON.stringify(a)) {
      const labels = { avatar: '更新头像', image: '更换图片', text: '修改文字内容', button: '调整按钮' };
      changes.push(labels[type]);
    }
  }
  if (changes.length === 0) changes.push('界面结构有细微调整');
  return [...new Set(changes)].slice(0, 8);
}

export const SCHEMA_PROMPT = `界面文档格式（完整替换，不是 JSON Patch）：
{
  "version": 1,
  "theme": {
    "mode": "light" | "dark",
    "accent": "#rrggbb", "background": "#rrggbb", "surface": "#rrggbb",
    "text": "#rrggbb", "muted": "#rrggbb", "border": "#rrggbb",
    "radius": 0..32, "fontScale": 0.85..1.3
  },
  "background": {"color":"#rrggbb", "image": null|https-url, "overlay":0..0.85, "blur":0..24},
  "layout": 根节点（只能是 center/column/row/grid）
}
节点白名单：
- center / column / row: {type,id?,gap:0..48,padding:0..72,maxWidth:280..1200,children:[]}
- grid: 同上 + columns:1..4
- card: {type,id?,padding:0..48,tone:"surface"|"muted"|"accent",children:[]}
- avatar: {type,id?,src:null|图片,size:28..180,shape:"circle"|"rounded",alt}
- image: {type,id?,src:图片,alt,width,height,radius,fit:"cover"|"contain"}
- text: {type,id?,text,variant:"h1"|"h2"|"body"|"caption"|"brand",align:"left"|"center"|"right"}
- button: {type,id?,label,action:"new-chat"|"open-history"|"logout",tone:"primary"|"ghost",size:"sm"|"md"}
- chat: {type:"chat",id?}  // 必须且只能有一个
图片只允许 https:// 公网地址或本应用上传后返回的 /assets/uploads/<sha256>.<ext>。
所有字段都受长度/枚举/数值范围限制；未知字段、HTML、脚本、javascript:/data: 一律拒绝。
组件树最多 ${MAX_NODES} 个节点、${MAX_DEPTH} 层、每层 ${MAX_CHILDREN} 个子节点。`;
