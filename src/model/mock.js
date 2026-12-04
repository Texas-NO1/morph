import { defaultUi } from '../default-ui.js';
import { detectInjection, injectionReply } from '../security.js';
import { DARK_THEME, LIGHT_THEME, countNodes, validateUi } from '../ui-schema.js';

const COLORS = [
  [/蓝色|蓝$|蓝，|蓝。/, '#3b82f6', '蓝色'],
  [/红色|红$|红，|红。/, '#ef4444', '红色'],
  [/绿色|绿$|绿，|绿。/, '#22c55e', '绿色'],
  [/紫色|紫$|紫，|紫。/, '#8b5cf6', '紫色'],
  [/粉色|粉$|粉，|粉。/, '#ec4899', '粉色'],
  [/橙色|橙$|橙，|橙。/, '#f97316', '橙色'],
  [/青色|青$|青，|青。/, '#06b6d4', '青色'],
  [/黄色|黄$|黄，|黄。/, '#eab308', '黄色'],
  [/白色|白$|白，|白。/, '#f8fafc', '白色'],
  [/黑色|黑$|黑，|黑。/, '#111827', '黑色'],
  [/灰色|灰$|灰，|灰。/, '#64748b', '灰色'],
];

const UI_WORDS_RE = /界面|画面|背景|主题|主题色|颜色|头像|图片|照片|按钮|卡片|标题|文字|文案|布局|居中|正中|中央|深色|浅色|暗色|亮色|圆角|字号|字体/;
const URL_RE = /https:\/\/[^\s"'<>）)】]+/i;
const QUOTED_RE = /[「“"『']([^」”"』']{1,80})[」”"』']/;

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function palette(mode) {
  return { ...(mode === 'dark' ? DARK_THEME : LIGHT_THEME) };
}

function findNode(node, predicate, parent = null) {
  if (!node || typeof node !== 'object') return null;
  if (predicate(node)) return { node, parent };
  for (const child of node.children || []) {
    const found = findNode(child, predicate, node);
    if (found) return found;
  }
  return null;
}

function collect(node, predicate, out = []) {
  if (!node || typeof node !== 'object') return out;
  if (predicate(node)) out.push(node);
  for (const child of node.children || []) collect(child, predicate, out);
  return out;
}

function removeType(node, type) {
  if (!node || !Array.isArray(node.children)) return;
  node.children = node.children.filter((child) => child.type !== type);
  for (const child of node.children) removeType(child, type);
}

function chatParent(ui) {
  const found = findNode(ui.layout, (node) => node.type === 'chat');
  return found ? { chat: found.node, parent: found.parent } : null;
}

function insertBeforeChat(ui, node, { top = false } = {}) {
  const location = chatParent(ui);
  if (!location || !location.parent) return false;
  const parent = location.parent;
  const index = parent.children.indexOf(location.chat);
  parent.children.splice(top ? 0 : Math.max(0, index), 0, node);
  return true;
}

function colorMention(text) {
  for (const [re, hex, name] of COLORS) {
    if (re.test(text)) return { hex, name };
  }
  const hex = /#[0-9a-f]{6}\b/i.exec(text)?.[0]?.toLowerCase();
  if (hex) return { hex, name: hex };
  return null;
}

function findUrl(text) {
  return URL_RE.exec(text)?.[0]?.replace(/[.,;:!?]+$/, '') || null;
}

function quotedText(text) {
  return QUOTED_RE.exec(text)?.[1]?.trim() || null;
}

function describeCurrent(ui) {
  const avatarCount = collect(ui.layout, (node) => node.type === 'avatar').length;
  const imageCount = collect(ui.layout, (node) => node.type === 'image').length;
  return `当前是${ui.theme.mode === 'dark' ? '深色' : '浅色'}界面，主题色 ${ui.theme.accent}，圆角 ${ui.theme.radius}px，${avatarCount} 个头像、${imageCount} 张图片。你可以直接说要改哪里。`;
}

function chatReply(text, ui) {
  const normalized = text.toLowerCase();
  if (/^(你好|您好|hi|hello|hey|嗨|哈喽)[！!。.~～\s]*$/i.test(normalized)) {
    return '你好，我是 MORPH。直接告诉我你想让界面变成什么样，我会先生成预览，确认后应用并提交到 git。';
  }
  if (/谢谢|感谢|thanks|thank you/i.test(normalized)) {
    return '不客气。界面还可以继续改，随时说。';
  }
  if (/你是谁|你是什么|能做什么|可以做什么|怎么用|帮助|help|功能/.test(normalized)) {
    return [
      '我是 MORPH，一个界面可以被语言直接修改的对话应用。',
      '',
      '- 改界面：「在画面正中间加一个圆形头像」「背景换成深色，主题色改成蓝色」',
      '- 撤销：「撤销刚才的改动」；恢复：「恢复默认界面」',
      '- 素材：可以上传图片，或用 https 外链',
      '',
      '所有改动都会先预览，确认后应用并自动产生一条 git 提交。',
      '默认后端是零依赖的离线意图引擎；在 `.env` 中设置 `MODEL_PROVIDER=openai` 可接入任意 OpenAI-compatible 模型。',
    ].join('\n');
  }
  if (/当前界面|现在界面|界面状态|什么主题/.test(normalized)) {
    return describeCurrent(ui);
  }
  if (/^(嗯|哦|好|好的|ok|收到)[！!。.~～\s]*$/i.test(normalized)) {
    return '收到。想改界面的时候直接说。';
  }
  return [
    '我在。你可以直接描述界面改动，例如：',
    '',
    '- 「在画面正中间加一个圆形头像」',
    '- 「背景换成深色，主题色改成蓝色」',
    '- 「撤销刚才的改动」',
    '',
    '也可以先上传一张图片，再说「用它当头像」。当前默认是离线意图引擎；接入 OpenAI-compatible 模型后会支持更自由的多轮对话。',
  ].join('\n');
}

/**
 * Zero-dependency local intent engine.  It is intentionally conservative:
 * unknown requests become chat, never a random UI mutation.
 */
export function createMockModel() {
  return {
    provider: 'mock',
    model: 'offline-intent-engine',
    async plan({ messages, ui, attachments = [] }) {
      const lastUser = [...messages].reverse().find((message) => message.role === 'user');
      const text = (lastUser?.content || '').trim();
      if (!text) {
        return { action: 'chat', reasoning: '', reply: '想聊点什么，或者想改哪一块界面？' };
      }

      const injection = detectInjection(text);
      if (injection) {
        return {
          action: 'reject',
          reasoning: '检测到 HTML/脚本/事件处理器片段，按白名单策略直接拒绝。',
          reply: injectionReply(injection),
        };
      }

      if (/恢复默认(?:界面|模板)?|重置(?:界面|到默认)|还原默认/.test(text)) {
        return {
          action: 'ui',
          reasoning: '识别到恢复默认模板的请求；载入内置默认界面文档。',
          reply: '已准备恢复默认界面。确认后应用，并自动提交一条「恢复默认界面」记录。',
          summary: '恢复默认界面模板',
          ui: defaultUi(),
        };
      }

      if (!UI_WORDS_RE.test(text)) {
        return { action: 'chat', reasoning: '未检测到界面修改意图，按普通对话处理。', reply: chatReply(text, ui) };
      }

      const next = clone(ui);
      const changes = [];
      const notes = [];
      const attach = Array.isArray(attachments) ? attachments.filter(Boolean) : [];

      // ── theme mode ───────────────────────────────────────────────
      if (/深色|暗色|暗黑|夜间|黑夜/.test(text)) {
        const base = palette('dark');
        if (next.theme.accent !== LIGHT_THEME.accent && next.theme.accent !== DARK_THEME.accent) {
          base.accent = next.theme.accent;
        }
        next.theme = base;
        next.background.color = base.background;
        changes.push('切换为深色主题');
      } else if (/浅色|亮色|日间|白天/.test(text)) {
        const base = palette('light');
        if (next.theme.accent !== LIGHT_THEME.accent && next.theme.accent !== DARK_THEME.accent) {
          base.accent = next.theme.accent;
        }
        next.theme = base;
        next.background.color = base.background;
        changes.push('切换为浅色主题');
      }

      // ── colours ──────────────────────────────────────────────────
      const mention = colorMention(text);
      if (mention) {
        if (/主题色|强调色|主色|accent/i.test(text)) {
          next.theme.accent = mention.hex;
          changes.push(`主题色改为${mention.name}`);
        } else if (/文字|字体颜色/.test(text)) {
          next.theme.text = mention.hex;
          changes.push(`文字颜色改为${mention.name}`);
        } else if (/背景|画布/.test(text)) {
          next.theme.background = mention.hex;
          next.background.color = mention.hex;
          changes.push(`背景改为${mention.name}`);
        } else {
          next.theme.accent = mention.hex;
          changes.push(`主题色改为${mention.name}`);
        }
      }

      // ── background image ─────────────────────────────────────────
      if (/背景图|背景图片|背景照片/.test(text)) {
        if (/移除|删除|去掉|不要/.test(text)) {
          next.background.image = null;
          changes.push('移除背景图片');
        } else {
          const url = attach[0] || findUrl(text);
          if (url) {
            next.background.image = url;
            next.background.overlay = Math.max(next.background.overlay, 0.45);
            changes.push('更换背景图片');
          } else {
            notes.push('背景图片需要一个 https 外链或本地上传的图片。');
          }
        }
      }

      // ── avatar ───────────────────────────────────────────────────
      if (/头像/.test(text)) {
        const existing = findNode(next.layout, (node) => node.type === 'avatar');
        if (/删除|移除|去掉|不要/.test(text)) {
          if (existing) {
            removeType(next.layout, 'avatar');
            changes.push('移除头像');
          }
        } else if (existing) {
          const node = existing.node;
          if (attach[0]) node.src = attach[0];
          else if (findUrl(text)) node.src = findUrl(text);
          if (/圆角|方形/.test(text)) node.shape = 'rounded';
          if (/圆形|圆/.test(text)) node.shape = 'circle';
          if (/大一点|大一些|放大/.test(text)) node.size = Math.min(180, node.size + 24);
          if (/小一点|小一些|缩小/.test(text)) node.size = Math.max(28, node.size - 20);
          changes.push('更新头像');
        } else {
          const url = attach[0] || findUrl(text);
          const node = {
            type: 'avatar',
            id: existing ? undefined : 'hero-avatar',
            src: url || null,
            size: 88,
            shape: /圆角|方形/.test(text) ? 'rounded' : 'circle',
            alt: 'AI 助手',
          };
          if (/大一点|大一些/.test(text)) node.size = 120;
          if (/小一点|小一些/.test(text)) node.size = 64;
          if (insertBeforeChat(next, node, { top: true })) {
            changes.push(url ? '在画面中央加入头像' : '在画面中央加入圆形占位头像');
          } else {
            notes.push('当前布局里没有可插入头像的位置。');
          }
        }
      }

      // ── regular image ────────────────────────────────────────────
      if (/图片|照片|插画|海报/.test(text) && !/头像|背景/.test(text)) {
        const url = attach[0] || findUrl(text);
        if (url) {
          const node = {
            type: 'image',
            id: 'scene-image',
            src: url,
            alt: '界面图片',
            width: 320,
            height: 200,
            radius: 16,
            fit: 'cover',
          };
          if (insertBeforeChat(next, node)) changes.push('加入一张图片');
          else notes.push('当前布局里没有可插入图片的位置。');
        } else {
          notes.push('请先上传一张图片或提供一个 https 图片链接。');
        }
      }

      // ── text / heading ───────────────────────────────────────────
      if (/标题|文字|文案|写一句|加一句/.test(text)) {
        const value = quotedText(text);
        if (value) {
          if (/标题/.test(text)) {
            const heading = findNode(next.layout, (node) => node.type === 'text' && node.variant === 'h1');
            if (heading) {
              heading.node.text = value;
              changes.push('修改主标题');
            } else {
              insertBeforeChat(next, { type: 'text', text: value, variant: 'h1', align: 'center' });
              changes.push('加入标题');
            }
          } else {
            insertBeforeChat(next, { type: 'text', text: value, variant: 'body', align: 'center' });
            changes.push('加入一行文字');
          }
        } else {
          notes.push('文字内容请放在引号里，例如「今天也要加油」。');
        }
      }

      // ── button ───────────────────────────────────────────────────
      if (/按钮/.test(text)) {
        const label = quotedText(text) || /按钮叫(.{1,20})/.exec(text)?.[1]?.trim();
        if (label) {
          let action = 'new-chat';
          if (/历史|记录/.test(text)) action = 'open-history';
          if (/退出|登出/.test(text)) action = 'logout';
          const node = { type: 'button', label, action, tone: 'primary', size: 'md' };
          if (insertBeforeChat(next, node)) changes.push(`加入按钮「${label}」`);
          else notes.push('当前布局里没有可插入按钮的位置。');
        } else {
          notes.push('按钮需要一个名字，例如「加一个按钮叫『开始新对话』」。');
        }
      }

      // ── radius / font ────────────────────────────────────────────
      if (/圆角/.test(text) && !/头像/.test(text)) {
        const explicit = /(\d{1,2})\s*(?:px)?/.exec(text)?.[1];
        if (explicit) next.theme.radius = Math.max(0, Math.min(32, Number(explicit)));
        else if (/大|圆润/.test(text)) next.theme.radius = Math.min(32, next.theme.radius + 6);
        else if (/小|方正/.test(text)) next.theme.radius = Math.max(0, next.theme.radius - 6);
        changes.push(`圆角调整为 ${next.theme.radius}px`);
      }
      if (/字体|字号/.test(text) && !/颜色/.test(text)) {
        if (/大|放大/.test(text)) next.theme.fontScale = Math.min(1.3, Math.round((next.theme.fontScale + 0.1) * 10) / 10);
        else if (/小|缩小/.test(text)) next.theme.fontScale = Math.max(0.85, Math.round((next.theme.fontScale - 0.1) * 10) / 10);
        changes.push(`字号调整为 ${next.theme.fontScale}×`);
      }

      if (changes.length === 0) {
        return {
          action: 'chat',
          reasoning: '检测到界面相关词汇，但没有匹配到可安全执行的具体变更。',
          reply: [
            notes[0] || '我还没识别出具体要改什么。',
            '',
            '可以试试：「在画面正中间加一个圆形头像」「背景换成深色，主题色改成蓝色」「把标题改成『今天也要加油』」。',
          ].join('\n'),
        };
      }

      const checked = validateUi(next);
      if (!checked.ok) {
        return {
          action: 'reject',
          reasoning: '生成的界面未通过白名单校验，拒绝应用。',
          reply: `生成的界面没有通过安全校验：${checked.errors[0]?.path} ${checked.errors[0]?.message}。界面保持不变。`,
        };
      }

      const summary = changes.slice(0, 4).join('、');
      const noteText = notes.length ? `\n\n${notes.join('\n')}` : '';
      return {
        action: 'ui',
        reasoning: `识别到界面修改意图：${summary}。在现有文档上做增量调整，保留唯一的 chat 插槽，并交给服务端白名单校验。`,
        reply: `预览已生成：${summary}。确认后会立即应用到所有打开页面，并自动提交到 git。${noteText}`,
        summary,
        ui: checked.ui,
      };
    },
  };
}

export const MOCK_HELP = { countNodes };
