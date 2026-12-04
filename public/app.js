import { escapeHtml, renderMarkdown } from './markdown.js';
import { createRenderer } from './renderer.js';

const SESSION_PREFIX = 'morph.messages.v2';
const MAX_ATTACHMENTS = 6;
const MAX_UPLOAD_BYTES = 2 * 1024 * 1024;
const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];

const dom = {
  boot: document.getElementById('boot'),
  root: document.getElementById('ui-root'),
  previewModal: document.getElementById('preview-modal'),
  previewRoot: document.getElementById('preview-root'),
  previewSummary: document.getElementById('preview-summary'),
  previewApply: document.getElementById('preview-apply'),
  previewDiscard: document.getElementById('preview-discard'),
  personaModal: document.getElementById('persona-modal'),
  personaName: document.getElementById('persona-name'),
  personaAvatar: document.getElementById('persona-avatar'),
  personaAvatarPreview: document.getElementById('persona-avatar-preview'),
  personaAvatarFile: document.getElementById('persona-avatar-file'),
  personaAvatarUpload: document.getElementById('persona-avatar-upload'),
  personaUploadStatus: document.getElementById('persona-upload-status'),
  personaBody: document.getElementById('persona-body'),
  personaError: document.getElementById('persona-error'),
  personaSave: document.getElementById('persona-save'),
  historyDrawer: document.getElementById('history-drawer'),
  historyBackdrop: document.getElementById('history-backdrop'),
  historyList: document.getElementById('history-list'),
  historyClose: document.getElementById('history-close'),
  toast: document.getElementById('toast'),
};

const state = {
  ui: null,
  hash: null,
  commit: null,
  modelLabel: '在线',
  messages: [],
  sessionKey: '',
  attachments: [],
  draft: '',
  busy: false,
  preview: null,
  applying: false,
  source: null,
  toastTimer: 0,
  suppressUiToastUntil: 0,
  els: null,
  streamMessage: null,
  user: null,
  persona: null,
  deployPath: '',
  publicUrl: '',
};

const renderer = createRenderer({
  mountChat: () => buildChat(),
  onAction: (action) => handleUiAction(action),
});

uiRoot().addEventListener('click', (event) => renderer.handleClick(event));

function uiRoot() {
  return dom.root;
}

function el(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function uid() {
  if (globalThis.crypto?.randomUUID) return crypto.randomUUID();
  return `m-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function toast(message, type = 'success', duration = 3800) {
  window.clearTimeout(state.toastTimer);
  dom.toast.textContent = message;
  dom.toast.className = `toast ${type}`;
  dom.toast.hidden = false;
  state.toastTimer = window.setTimeout(() => {
    dom.toast.hidden = true;
  }, duration);
}

function loadSession(key = state.sessionKey) {
  if (!key) return [];
  try {
    const parsed = JSON.parse(localStorage.getItem(key) || '[]');
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item) => item && ['user', 'assistant'].includes(item.role) && typeof item.content === 'string')
      .slice(-80)
      .map((item) => ({
        id: typeof item.id === 'string' ? item.id : uid(),
        role: item.role,
        content: item.content.slice(0, 12_000),
        reasoning: typeof item.reasoning === 'string' ? item.reasoning.slice(0, 4000) : '',
        attachments: Array.isArray(item.attachments)
          ? item.attachments.filter((url) => typeof url === 'string').slice(0, MAX_ATTACHMENTS)
          : [],
        time: Number(item.time) || Date.now(),
        error: false,
        streaming: false,
      }));
  } catch {
    return [];
  }
}

function saveSession() {
  if (!state.sessionKey) return;
  try {
    const plain = state.messages.slice(-80).map(({ id, role, content, reasoning, attachments, time }) => ({
      id, role, content, reasoning, attachments, time,
    }));
    localStorage.setItem(state.sessionKey, JSON.stringify(plain));
  } catch {
    // Quota or private mode: the conversation remains usable in memory.
  }
}

async function api(path, { method = 'GET', body } = {}) {
  const response = await fetch(path, {
    method,
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    credentials: 'same-origin',
  });
  let data = {};
  try {
    data = await response.json();
  } catch {
    data = {};
  }
  if (!response.ok) {
    const error = new Error(data.error || data.message || `请求失败（${response.status}）`);
    error.status = response.status;
    error.code = data.code;
    throw error;
  }
  return data;
}

function formatTime(value) {
  const date = new Date(value || Date.now());
  return date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
}

function formatCommitDate(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString('zh-CN', {
    month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  });
}

function scrollMessages(force = false) {
  if (!state.els) return;
  const box = state.els.messages;
  const nearBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 140;
  if (force || nearBottom) box.scrollTop = box.scrollHeight;
}

/* ────────────────────────────── Chat shell ────────────────────────────── */

function buildChat() {
  const shell = el('section', 'chat-shell');
  shell.setAttribute('aria-label', 'MORPH 对话');
  const persona = state.persona || { name: '翔小弟', avatar: '/assets/avatars/xiangxiaodi.jpg' };
  const personaName = escapeHtml(persona.name || '翔小弟');
  const personaAvatar = escapeHtml(persona.avatar || '/assets/avatars/xiangxiaodi.jpg');
  const userName = escapeHtml(state.user?.name || '你');
  shell.innerHTML = `
    <header class="chat-head">
      <div class="chat-identity">
        <span class="chat-orb has-photo" aria-hidden="true"><img src="${personaAvatar}" alt=""></span>
        <div class="chat-identity-copy">
          <strong aria-label="${personaName}，当前用户 ${userName}">${personaName}<span class="chat-user-badge">${userName}</span></strong>
          <span id="chat-status">正在连接…</span>
        </div>
      </div>
      <div class="chat-actions">
        <span id="conn-dot" class="conn-dot" title="实时连接"></span>
        <button class="icon-btn" type="button" data-chat-action="open-persona" title="编辑${personaName}的人设" aria-label="编辑人设">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l2.1 5.4L20 10.5l-5.9 2.1L12 18l-2.1-5.4L4 10.5l5.9-2.1L12 3z"/><path d="M19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8L19 16z"/></svg>
        </button>
        <button class="icon-btn" type="button" data-chat-action="new-chat" title="新对话" aria-label="新对话">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>
        </button>
        <button class="icon-btn" type="button" data-chat-action="open-history" title="修改历史" aria-label="修改历史">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5M12 7v5l3 2"/></svg>
        </button>
        <button class="icon-btn" type="button" data-chat-action="logout" title="退出登录" aria-label="退出登录">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 4h4a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-4"/><path d="M10 17l-5-5 5-5M5 12h11"/></svg>
        </button>
      </div>
    </header>
    <div class="messages" role="log" aria-live="polite" aria-label="对话消息"></div>
    <div class="composer">
      <div class="composer-attachments" hidden></div>
      <div class="composer-box">
        <button class="icon-btn" type="button" data-composer-action="attach" title="上传图片" aria-label="上传图片">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21.4 11.6l-8.9 8.9a6 6 0 0 1-8.5-8.5l9.2-9.2a4 4 0 0 1 5.7 5.7l-9.2 9.2a2 2 0 0 1-2.8-2.8l8.5-8.5"/></svg>
        </button>
        <textarea id="composer-input" rows="1" maxlength="12000" placeholder="和${personaName}说一句话…" aria-label="输入消息"></textarea>
        <button id="send-btn" class="send-btn" type="button" title="发送" aria-label="发送" disabled>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12l16-8-6 8 6 8-16-8z"/></svg>
        </button>
      </div>
      <div class="composer-hint">
        <span>Enter 发送 · Shift+Enter 换行</span>
        <span class="shortcut">支持 Markdown</span>
      </div>
      <input id="file-input" type="file" accept="image/png,image/jpeg,image/webp,image/gif" multiple hidden>
    </div>
  `;

  const els = {
    shell,
    messages: shell.querySelector('.messages'),
    status: shell.querySelector('#chat-status'),
    conn: shell.querySelector('#conn-dot'),
    input: shell.querySelector('#composer-input'),
    send: shell.querySelector('#send-btn'),
    attach: shell.querySelector('[data-composer-action="attach"]'),
    file: shell.querySelector('#file-input'),
    attachments: shell.querySelector('.composer-attachments'),
  };
  state.els = els;

  els.input.value = state.draft;
  autoGrow(els.input);
  els.input.addEventListener('input', () => {
    state.draft = els.input.value;
    autoGrow(els.input);
    updateComposerState();
  });
  els.input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      sendMessage();
    }
  });
  els.input.addEventListener('paste', (event) => {
    const files = [...(event.clipboardData?.files || [])].filter((file) => IMAGE_TYPES.includes(file.type));
    if (files.length) {
      event.preventDefault();
      handleFiles(files);
    }
  });
  els.send.addEventListener('click', () => sendMessage());
  els.attach.addEventListener('click', () => els.file.click());
  els.file.addEventListener('change', () => {
    handleFiles([...els.file.files]);
    els.file.value = '';
  });
  shell.addEventListener('click', (event) => {
    const action = event.target instanceof Element
      ? event.target.closest('[data-chat-action]')?.dataset.chatAction
      : null;
    if (action) handleChatAction(action);
  });
  shell.addEventListener('dragover', (event) => {
    if ([...event.dataTransfer?.types || []].includes('Files')) {
      event.preventDefault();
      event.dataTransfer.dropEffect = 'copy';
    }
  });
  shell.addEventListener('drop', (event) => {
    const files = [...(event.dataTransfer?.files || [])].filter((file) => IMAGE_TYPES.includes(file.type));
    if (files.length) {
      event.preventDefault();
      handleFiles(files);
    }
  });

  renderMessages();
  renderComposerAttachments();
  updateComposerState();
  setConnection(state.source?.readyState === EventSource.OPEN);
  setStatus(state.busy ? '正在思考…' : state.modelLabel);
  return shell;
}

function setConnection(online) {
  if (!state.els) return;
  state.els.conn.classList.toggle('online', Boolean(online));
  state.els.conn.classList.toggle('offline', !online);
  state.els.conn.title = online ? '实时连接正常' : '实时连接断开，正在重连…';
}

function setStatus(text) {
  if (state.els?.status) state.els.status.textContent = text;
}

function autoGrow(textarea) {
  textarea.style.height = 'auto';
  textarea.style.height = `${Math.min(textarea.scrollHeight, 130)}px`;
}

function updateComposerState() {
  if (!state.els) return;
  const hasText = state.els.input.value.trim().length > 0;
  state.els.send.disabled = state.busy || (!hasText && state.attachments.length === 0);
  state.els.input.disabled = false;
}

/* ────────────────────────────── Messages ────────────────────────────── */

function avatarNode(url, fallback, className) {
  const span = el('span', className);
  span.setAttribute('aria-hidden', 'true');
  const letter = String(fallback || 'M').slice(0, 1);
  if (url) {
    const img = el('img');
    img.src = url;
    img.alt = '';
    img.loading = 'lazy';
    img.addEventListener('error', () => {
      span.classList.remove('has-photo');
      span.replaceChildren(document.createTextNode(letter));
    });
    span.classList.add('has-photo');
    span.append(img);
  } else {
    span.textContent = letter;
  }
  return span;
}

function messageElement(message) {
  const article = el('article', `msg ${message.role}${message.error ? ' is-error' : ''}`);
  article.dataset.msgId = message.id;
  const persona = state.persona || { name: '翔小弟', avatar: '/assets/avatars/xiangxiaodi.jpg' };

  if (message.role === 'assistant') {
    article.append(avatarNode(persona.avatar, persona.name, 'msg-avatar'));
  } else {
    article.append(avatarNode(state.user?.avatar, state.user?.name || '你', 'msg-avatar'));
  }

  const body = el('div', 'msg-body');

  if (message.role === 'assistant' && message.reasoning && !message.streaming) {
    const details = el('details', 'reasoning');
    const summary = el('summary', '', '思考过程');
    const text = el('p', '', message.reasoning);
    details.append(summary, text);
    body.append(details);
  }

  if (message.attachments?.length) {
    const strip = el('div', 'msg-attachments');
    message.attachments.forEach((url, index) => {
      const img = el('img');
      img.src = url;
      img.alt = `附件 ${index + 1}`;
      img.loading = 'lazy';
      img.referrerPolicy = 'no-referrer';
      strip.append(img);
    });
    body.append(strip);
  }

  const bubble = el('div', 'bubble');
  if (message.streaming) {
    const stream = el('div', 'stream-text', message.content);
    bubble.append(stream);
    if (!message.content) {
      const typing = el('span', 'typing');
      typing.setAttribute('aria-label', '正在生成');
      typing.append(el('i'), el('i'), el('i'));
      bubble.append(typing);
    }
  } else {
    const markdown = el('div', 'markdown');
    markdown.innerHTML = renderMarkdown(message.content);
    bubble.append(markdown);
  }
  body.append(bubble);
  if (message.role === 'assistant' && message.error && message.retryable) {
    const retry = el('button', 'retry-btn', '重新发送');
    retry.type = 'button';
    retry.addEventListener('click', () => retryMessage(message.id));
    body.append(retry);
  }

  const meta = el('div', 'msg-meta');
  meta.append(el('span', '', message.role === 'user' ? (state.user?.name || '你') : persona.name));
  meta.append(el('span', '', formatTime(message.time)));
  body.append(meta);

  article.append(body);
  return article;
}

function renderMessages() {
  if (!state.els) return;
  const box = state.els.messages;
  box.replaceChildren();
  if (state.messages.length === 0) {
    box.append(emptyState());
    return;
  }
  for (const message of state.messages) box.append(messageElement(message));
  box.scrollTop = box.scrollHeight;
}

function emptyState() {
  const wrap = el('div', 'empty-state');
  const persona = state.persona || { name: '翔小弟', avatar: '/assets/avatars/xiangxiaodi.jpg' };
  const orb = el('span', 'empty-orb has-photo');
  orb.setAttribute('aria-hidden', 'true');
  const img = el('img');
  img.src = persona.avatar || '/assets/avatars/xiangxiaodi.jpg';
  img.alt = '';
  orb.append(img);
  const title = el('h3', '', '先聊两句，或者直接改造这个界面');
  const copy = el('p', '', `我是${persona.name || '翔小弟'}。试试说“在画面正中间加一个圆形头像”。改动会先出现在预览里，确认后立刻生效、持久保存，并自动提交到 git。`);
  const chips = el('div', 'chips');
  const examples = [
    '在画面正中间加一个圆形头像',
    '背景换成深色',
    '主题色改成蓝色',
    '撤销刚才的改动',
  ];
  for (const text of examples) {
    const chip = el('button', 'chip', text);
    chip.type = 'button';
    chip.addEventListener('click', () => sendMessage(text));
    chips.append(chip);
  }
  wrap.append(orb, title, copy, chips);
  return wrap;
}

function appendMessage(message) {
  if (!state.els) return;
  const empty = state.els.messages.querySelector('.empty-state');
  if (empty) empty.remove();
  state.els.messages.append(messageElement(message));
  scrollMessages(true);
}

function refreshMessage(message) {
  if (!state.els) return;
  const current = state.els.messages.querySelector(`[data-msg-id="${CSS.escape(message.id)}"]`);
  if (!current) {
    renderMessages();
    return;
  }
  const replacement = messageElement(message);
  current.replaceWith(replacement);
  scrollMessages();
}

function updateStream(message) {
  if (!state.els) return;
  const article = state.els.messages.querySelector(`[data-msg-id="${CSS.escape(message.id)}"]`);
  if (!article) return;
  const bubble = article.querySelector('.bubble');
  if (!bubble) return;
  let stream = bubble.querySelector('.stream-text');
  if (!stream) {
    bubble.replaceChildren();
    stream = el('div', 'stream-text');
    bubble.append(stream);
  }
  stream.textContent = message.content;
  scrollMessages();
}

/* ────────────────────────────── Composer / uploads ────────────────────────────── */

function renderComposerAttachments() {
  if (!state.els) return;
  const strip = state.els.attachments;
  strip.replaceChildren();
  if (state.attachments.length === 0) {
    strip.hidden = true;
    return;
  }
  strip.hidden = false;
  state.attachments.forEach((url, index) => {
    const chip = el('div', 'attach-chip');
    const img = el('img');
    img.src = url;
    img.alt = `待发送附件 ${index + 1}`;
    const remove = el('button', '', '×');
    remove.type = 'button';
    remove.setAttribute('aria-label', `移除附件 ${index + 1}`);
    remove.addEventListener('click', () => {
      state.attachments.splice(index, 1);
      renderComposerAttachments();
      updateComposerState();
    });
    chip.append(img, remove);
    strip.append(chip);
  });
}

async function handleFiles(files) {
  if (!files.length) return;
  if (state.busy) {
    toast('等这一轮回答结束再添加图片', 'error');
    return;
  }
  const room = MAX_ATTACHMENTS - state.attachments.length;
  if (room <= 0) {
    toast(`最多添加 ${MAX_ATTACHMENTS} 张图片`, 'error');
    return;
  }
  for (const file of files.slice(0, room)) {
    if (!IMAGE_TYPES.includes(file.type)) {
      toast('只支持 PNG / JPEG / WebP / GIF 图片', 'error');
      continue;
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      toast(`图片不能超过 ${MAX_UPLOAD_BYTES / 1024 / 1024} MB`, 'error');
      continue;
    }
    try {
      const response = await fetch('/api/upload', {
        method: 'POST',
        headers: { 'Content-Type': file.type },
        body: file,
        credentials: 'same-origin',
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || '上传失败');
      if (typeof data.url === 'string') {
        state.attachments.push(data.url);
        renderComposerAttachments();
        updateComposerState();
      }
    } catch (error) {
      toast(`图片上传失败：${error.message}`, 'error');
    }
  }
}

/* ────────────────────────────── Chat requests ────────────────────────────── */

function networkError(error) {
  return !error?.status && /failed to fetch|networkerror|load failed|network request failed/i.test(String(error?.message || ''));
}

function friendlyError(error) {
  if (networkError(error)) return '网络连接中断，服务没有收到这条消息。请检查网络后点“重新发送”。';
  return String(error?.message || '请求失败，请稍后重试。');
}

function retryMessage(messageId) {
  if (state.busy) return;
  const assistantIndex = state.messages.findIndex((message) => message.id === messageId);
  if (assistantIndex < 0) return;
  let userIndex = assistantIndex - 1;
  while (userIndex >= 0 && state.messages[userIndex].role !== 'user') userIndex -= 1;
  if (userIndex < 0) return;
  const userMessage = state.messages[userIndex];
  const attachments = Array.isArray(userMessage.attachments) ? userMessage.attachments.slice() : [];
  state.messages.splice(userIndex, assistantIndex - userIndex + 1);
  renderMessages();
  state.attachments = attachments;
  renderComposerAttachments();
  sendMessage(userMessage.content);
}

async function sendMessage(forcedText) {
  if (state.busy) return;
  const text = String(typeof forcedText === 'string' ? forcedText : state.els?.input.value ?? '').trim();
  if (!text && state.attachments.length === 0) {
    state.els?.input.focus();
    return;
  }

  const attachments = state.attachments.slice();
  const userMessage = {
    id: uid(),
    role: 'user',
    content: text || '请看看这张图片',
    reasoning: '',
    attachments,
    time: Date.now(),
    error: false,
    streaming: false,
  };
  state.messages.push(userMessage);
  appendMessage(userMessage);
  saveSession();

  state.attachments = [];
  state.draft = '';
  if (state.els) {
    state.els.input.value = '';
    autoGrow(state.els.input);
  }
  renderComposerAttachments();

  const assistant = {
    id: uid(),
    role: 'assistant',
    content: '',
    reasoning: '',
    attachments: [],
    time: Date.now(),
    error: false,
    retryable: false,
    streaming: true,
  };
  state.messages.push(assistant);
  appendMessage(assistant);
  state.streamMessage = assistant;
  state.busy = true;
  updateComposerState();
  setStatus('正在连接…');

  const history = state.messages
    .filter((message) => !message.streaming && message.content.trim())
    .slice(-40)
    .map((message) => ({
      role: message.role,
      content: message.content,
      ...(message.attachments?.length ? { attachments: message.attachments } : {}),
    }));

  let reply = '';
  let reasoning = '';
  let sawDone = false;
  let pendingPreview = null;
  let streamError = '';

  try {
    await consumeChat({ messages: history, attachments }, (event, data) => {
      if (event === 'status') {
        const labels = {
          connecting: '正在连接…',
          thinking: '正在理解你的界面指令…',
          rollback: '正在回滚界面…',
          streaming: '正在回复…',
        };
        setStatus(labels[data.phase] || '处理中…');
      } else if (event === 'token') {
        reply += typeof data.text === 'string' ? data.text : '';
        assistant.content = reply;
        updateStream(assistant);
      } else if (event === 'preview') {
        pendingPreview = data;
      } else if (event === 'error') {
        streamError = data.message || '处理失败';
      } else if (event === 'done') {
        sawDone = true;
        if (typeof data.reply === 'string' && data.reply.trim()) reply = data.reply;
        if (typeof data.reasoning === 'string') reasoning = data.reasoning;
        assistant.content = reply;
        assistant.reasoning = reasoning;
        assistant.streaming = false;
        assistant.error = data.action === 'error' || Boolean(streamError);
        if (assistant.error) assistant.content = streamError || reply || '处理失败，请重试。';
        refreshMessage(assistant);
        saveSession();
        if (data.action === 'ui' && pendingPreview) {
          openPreview(pendingPreview);
        } else if (data.action === 'rollback') {
          loadHistoryIfOpen();
        }
      }
    });
  } catch (error) {
    if (error.status === 401) {
      location.replace('/');
      return;
    }
    streamError = friendlyError(error);
    assistant.retryable = networkError(error) || !error.status || error.status >= 500;
  } finally {
    assistant.streaming = false;
    if (!sawDone) {
      assistant.content = streamError || reply || '连接中断，请重试。';
      assistant.error = true;
      assistant.retryable = true;
    }
    if (streamError && !assistant.content) assistant.content = streamError;
    refreshMessage(assistant);
    saveSession();
    state.busy = false;
    state.streamMessage = null;
    setStatus(state.modelLabel);
    updateComposerState();
  }
}

async function consumeChat(payload, onEvent) {
  const response = await fetch('/api/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
    body: JSON.stringify(payload),
    credentials: 'same-origin',
  });

  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    const error = new Error(data.error || data.message || `请求失败（${response.status}）`);
    error.status = response.status;
    error.code = data.code;
    throw error;
  }
  if (!response.body) throw new Error('浏览器不支持流式响应');

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  const dispatch = (block) => {
    let event = 'message';
    const dataLines = [];
    for (const line of block.split('\n')) {
      if (line.startsWith('event:')) event = line.slice(6).trim();
      else if (line.startsWith('data:')) dataLines.push(line.slice(5).trimStart());
    }
    if (!dataLines.length) return;
    try {
      onEvent(event, JSON.parse(dataLines.join('\n')));
    } catch {
      // Ignore malformed frames; the stream itself is still usable.
    }
  };

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    buffer = buffer.replace(/\r\n/g, '\n');
    let boundary;
    while ((boundary = buffer.indexOf('\n\n')) !== -1) {
      const block = buffer.slice(0, boundary);
      buffer = buffer.slice(boundary + 2);
      if (block.trim()) dispatch(block);
    }
  }
  buffer += decoder.decode();
  if (buffer.trim()) dispatch(buffer);
}

/* ────────────────────────────── Preview ────────────────────────────── */

function openPreview(preview) {
  if (!preview?.ui) return;
  state.preview = preview;
  state.applying = false;
  dom.toast.hidden = true;
  dom.previewSummary.replaceChildren();
  const chips = Array.isArray(preview.diff) && preview.diff.length ? preview.diff : [preview.summary || '界面更新'];
  for (const label of chips) dom.previewSummary.append(el('span', 'diff-pill', String(label)));
  renderer.render(preview.ui, dom.previewRoot, { preview: true });
  dom.previewApply.disabled = false;
  dom.previewApply.textContent = '确认应用并提交';
  dom.previewModal.hidden = false;
  dom.previewApply.focus({ preventScroll: true });
}

function closePreview({ discard = true } = {}) {
  const preview = state.preview;
  state.preview = null;
  state.applying = false;
  dom.previewModal.hidden = true;
  dom.previewRoot.replaceChildren();
  dom.previewApply.disabled = false;
  dom.previewApply.textContent = '确认应用并提交';
  if (discard && preview?.id) {
    fetch('/api/ui/discard', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ previewId: preview.id }),
      credentials: 'same-origin',
    }).catch(() => {});
  }
}

async function applyPreview() {
  if (!state.preview || state.applying) return;
  state.applying = true;
  dom.previewApply.disabled = true;
  dom.previewApply.textContent = '正在应用…';
  try {
    const result = await api('/api/ui/apply', {
      method: 'POST',
      body: { previewId: state.preview.id, baseHash: state.preview.baseHash },
    });
    state.suppressUiToastUntil = Date.now() + 2500;
    closePreview({ discard: false });
    renderUi(result.ui);
    state.hash = result.hash;
    state.commit = { short: result.commit };
    toast(`界面已应用，提交 ${result.commit}`);
    loadHistoryIfOpen();
  } catch (error) {
    if (error.status === 409) {
      closePreview({ discard: false });
      toast(error.message, 'error', 5000);
      refreshState().catch(() => {});
    } else {
      toast(`应用失败：${error.message}`, 'error', 5000);
      state.applying = false;
      dom.previewApply.disabled = false;
      dom.previewApply.textContent = '确认应用并提交';
    }
  }
}

/* ────────────────────────────── History ────────────────────────────── */

function openHistory() {
  dom.historyDrawer.hidden = false;
  dom.historyBackdrop.hidden = false;
  dom.historyList.replaceChildren(el('p', 'history-empty', '正在读取 git 历史…'));
  loadHistory().catch((error) => {
    if (error.status === 401) location.replace('/');
    else dom.historyList.replaceChildren(el('p', 'history-empty', `读取失败：${error.message}`));
  });
}

function closeHistory() {
  dom.historyDrawer.hidden = true;
  dom.historyBackdrop.hidden = true;
}

function loadHistoryIfOpen() {
  if (!dom.historyDrawer.hidden) loadHistory().catch(() => {});
}

async function loadHistory() {
  const data = await api('/api/history?limit=40');
  dom.historyList.replaceChildren();
  if (!data.commits?.length) {
    dom.historyList.append(el('p', 'history-empty', '还没有界面提交。'));
    return;
  }
  for (const commit of data.commits) {
    const item = el('div', `history-item${commit.current ? ' current' : ''}`);
    const top = el('div', 'history-top');
    top.append(el('code', '', commit.short));
    if (commit.current) top.append(el('span', 'badge', '当前'));
    top.append(el('time', '', formatCommitDate(commit.date)));
    item.append(top);

    const subject = el('p', 'history-subject', commit.subject || '界面更新');
    item.append(subject);
    if (commit.summary) item.append(el('p', 'history-summary', commit.summary));

    if (!commit.current) {
      const actions = el('div', 'history-actions');
      const button = el('button', 'btn-ghost', '回滚到此版本');
      button.type = 'button';
      button.addEventListener('click', () => rollbackTo(commit, button));
      actions.append(button);
      item.append(actions);
    }
    dom.historyList.append(item);
  }
}

async function rollbackTo(commit, button) {
  if (!window.confirm(`回滚到 ${commit.short}？这会创建一个新的回滚提交，不会改写历史。`)) return;
  button.disabled = true;
  button.textContent = '正在回滚…';
  try {
    const result = await api('/api/ui/rollback', {
      method: 'POST',
      body: { commit: commit.hash },
    });
    state.suppressUiToastUntil = Date.now() + 2500;
    renderUi(result.ui);
    state.hash = result.hash;
    state.commit = { short: result.commit };
    toast(`已回滚到 ${result.restoredFrom}，新提交 ${result.commit}`);
    await loadHistory();
  } catch (error) {
    toast(`回滚失败：${error.message}`, 'error', 5000);
    button.disabled = false;
    button.textContent = '回滚到此版本';
  }
}

/* ────────────────────────────── Persona editor ────────────────────────────── */

function updatePersonaPreview() {
  const url = dom.personaAvatar.value.trim() || '/assets/avatars/xiangxiaodi.jpg';
  dom.personaAvatarPreview.src = url;
}

async function openPersona() {
  dom.personaError.textContent = '';
  dom.personaUploadStatus.textContent = '';
  try {
    const data = await api('/api/persona');
    const persona = data.persona;
    dom.personaName.value = persona.name;
    dom.personaAvatar.value = persona.avatar;
    dom.personaBody.value = persona.body;
    updatePersonaPreview();
    dom.personaModal.hidden = false;
    dom.personaName.focus();
    dom.personaName.select();
  } catch (error) {
    toast(`读取人设失败：${error.message}`, 'error', 5000);
  }
}

function closePersona() {
  dom.personaModal.hidden = true;
}

async function savePersona() {
  dom.personaError.textContent = '';
  dom.personaSave.disabled = true;
  dom.personaSave.textContent = '保存中…';
  try {
    const result = await api('/api/persona', {
      method: 'PUT',
      body: {
        name: dom.personaName.value.trim(),
        avatar: dom.personaAvatar.value.trim(),
        body: dom.personaBody.value,
        userMessage: '更新翔小弟的人设',
        summary: '修改翔小弟的名字、头像或人设 Markdown',
      },
    });
    state.persona = result.persona;
    closePersona();
    if (state.ui) renderUi(state.ui);
    toast(result.changed
      ? `人设已保存并提交${result.commit ? `（${result.commit}）` : ''}`
      : '人设没有变化');
  } catch (error) {
    dom.personaError.textContent = error.message;
  } finally {
    dom.personaSave.disabled = false;
    dom.personaSave.textContent = '保存并提交';
  }
}

async function uploadPersonaAvatar(file) {
  if (!file) return;
  if (!IMAGE_TYPES.includes(file.type)) {
    dom.personaError.textContent = '只支持 PNG / JPEG / WebP / GIF 图片';
    return;
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    dom.personaError.textContent = '图片不能超过 2 MB';
    return;
  }
  dom.personaAvatarUpload.disabled = true;
  dom.personaUploadStatus.textContent = '上传中…';
  try {
    const response = await fetch('/api/upload', {
      method: 'POST',
      headers: { 'Content-Type': file.type },
      body: file,
      credentials: 'same-origin',
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || '上传失败');
    dom.personaAvatar.value = data.url;
    updatePersonaPreview();
    dom.personaUploadStatus.textContent = '已上传，保存后生效';
  } catch (error) {
    dom.personaError.textContent = `头像上传失败：${error.message}`;
    dom.personaUploadStatus.textContent = '';
  } finally {
    dom.personaAvatarUpload.disabled = false;
    dom.personaAvatarFile.value = '';
  }
}

/* ────────────────────────────── App shell ────────────────────────────── */

function applySnapshot(snapshot) {
  state.hash = snapshot.hash;
  state.commit = snapshot.commit;
  state.user = snapshot.user || state.user;
  state.persona = snapshot.persona || state.persona;
  state.deployPath = snapshot.deployPath || '';
  state.publicUrl = snapshot.publicUrl || '';
}

function renderUi(ui) {
  if (!ui) return;
  state.ui = ui;
  renderer.render(ui, dom.root, { mountChat: buildChat });
  dom.root.hidden = false;
  if (dom.boot) dom.boot.hidden = true;
  const theme = ui.theme.mode === 'dark' ? '深色' : '浅色';
  document.title = `${theme} · ${state.persona?.name || 'MORPH'}`;
}

async function refreshState() {
  const snapshot = await api('/api/state');
  applySnapshot(snapshot);
  renderUi(snapshot.ui);
}

function connectEvents() {
  if (state.source) state.source.close();
  const source = new EventSource('/api/events');
  state.source = source;

  source.addEventListener('ready', () => setConnection(true));
  source.addEventListener('open', () => setConnection(true));
  source.addEventListener('error', () => setConnection(false));
  source.addEventListener('persona', (event) => {
    let data;
    try {
      data = JSON.parse(event.data);
    } catch {
      return;
    }
    if (!data?.persona) return;
    state.persona = data.persona;
    if (state.ui) renderUi(state.ui);
    toast(`${data.persona.name}的人设已更新${data.commit ? `（${data.commit}）` : ''}`);
  });
  source.addEventListener('ui', (event) => {
    let data;
    try {
      data = JSON.parse(event.data);
    } catch {
      return;
    }
    if (!data?.ui) return;
    const changed = data.hash !== state.hash;
    if (state.preview && changed) {
      closePreview({ discard: false });
      toast('界面已在其他页面更新，当前预览已失效', 'error', 5000);
    }
    state.hash = data.hash;
    state.commit = data.commit ? { short: data.commit } : state.commit;
    renderUi(data.ui);
    if (changed && Date.now() > state.suppressUiToastUntil) {
      const label = data.reason === 'rollback' ? '界面已回滚' : '界面已更新';
      toast(`${label}${data.summary ? `：${data.summary}` : ''}${data.commit ? `（${data.commit}）` : ''}`);
    }
    loadHistoryIfOpen();
  });
}

function handleChatAction(action) {
  if (action === 'new-chat') {
    if (state.busy) {
      toast('等这一轮回答结束再开新对话', 'error');
      return;
    }
    state.messages = [];
    saveSession();
    renderMessages();
    state.els?.input.focus();
    toast('已开始新对话');
  } else if (action === 'open-history') {
    openHistory();
  } else if (action === 'open-persona') {
    openPersona();
  } else if (action === 'logout') {
    fetch('/api/logout', { method: 'POST', credentials: 'same-origin' }).finally(() => location.replace('/'));
  }
}

function handleUiAction(action) {
  if (action === 'new-chat') handleChatAction('new-chat');
  else if (action === 'open-history') openHistory();
  else if (action === 'logout') handleChatAction('logout');
}

/* ────────────────────────────── Events / boot ────────────────────────────── */

dom.previewApply.addEventListener('click', applyPreview);
dom.previewDiscard.addEventListener('click', () => closePreview({ discard: true }));
dom.previewModal.querySelectorAll('[data-close-preview]').forEach((element) => {
  element.addEventListener('click', () => closePreview({ discard: true }));
});
dom.historyClose.addEventListener('click', closeHistory);
dom.historyBackdrop.addEventListener('click', closeHistory);
dom.personaSave.addEventListener('click', savePersona);
dom.personaModal.querySelectorAll('[data-close-persona]').forEach((element) => {
  element.addEventListener('click', closePersona);
});
dom.personaAvatar.addEventListener('input', updatePersonaPreview);
dom.personaAvatarFile.addEventListener('change', () => uploadPersonaAvatar(dom.personaAvatarFile.files?.[0]));
dom.personaAvatarUpload.addEventListener('click', () => dom.personaAvatarFile.click());

document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape') return;
  if (!dom.previewModal.hidden) closePreview({ discard: true });
  else if (!dom.historyDrawer.hidden) closeHistory();
  else if (!dom.personaModal.hidden) closePersona();
});

window.addEventListener('beforeunload', () => {
  state.source?.close();
});

async function boot() {
  try {
    const snapshot = await api('/api/state');
    applySnapshot(snapshot);
    state.sessionKey = `${SESSION_PREFIX}.${state.user?.id || 'guest'}`;
    state.messages = loadSession(state.sessionKey);
    renderUi(snapshot.ui);
    connectEvents();
  } catch (error) {
    if (error.status === 401) {
      location.replace('/');
      return;
    }
    if (dom.boot) {
      const text = dom.boot.querySelector('.boot-text');
      if (text) text.textContent = `启动失败：${error.message}`;
    }
    toast(`启动失败：${error.message}`, 'error', 8000);
  }
}

boot();
