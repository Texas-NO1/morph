import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createChatService } from '../src/chat.js';
import { createMockModel } from '../src/model/mock.js';
import { createPendingStore } from '../src/pending.js';
import { createUiStore } from '../src/ui-store.js';
import { defaultUiText } from '../src/default-ui.js';

class FakeResponse extends EventEmitter {
  constructor() {
    super();
    this.chunks = [];
    this.writableEnded = false;
  }

  write(chunk) {
    this.chunks.push(chunk);
    return true;
  }

  end() {
    this.writableEnded = true;
  }

  get text() {
    return this.chunks.join('');
  }
}

function parseEvents(text) {
  return text
    .split('\n\n')
    .filter(Boolean)
    .map((block) => {
      const eventLine = block.split('\n').find((line) => line.startsWith('event:'));
      const dataLine = block.split('\n').find((line) => line.startsWith('data:'));
      return {
        event: eventLine ? eventLine.slice(6).trim() : 'message',
        data: dataLine ? JSON.parse(dataLine.slice(5).trim()) : null,
      };
    });
}

async function fixture() {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'morph-chat-'));
  const uploadsDir = path.join(root, 'assets', 'uploads');
  await fsp.mkdir(uploadsDir, { recursive: true });
  const uiFile = path.join(root, 'ui.json');
  await fsp.writeFile(uiFile, defaultUiText(), 'utf8');
  const store = createUiStore({ uiFile, uploadsDir });
  await store.ensure();

  const commits = [];
  const broadcasts = [];
  const git = {
    async head() {
      return { hash: 'a'.repeat(40), short: 'aaaaaaa' };
    },
    async previousUiCommit() {
      return { hash: 'b'.repeat(40), short: 'bbbbbbb', subject: 'ui: older' };
    },
    async showUi() {
      return { text: defaultUiText(), hash: 'c'.repeat(64) };
    },
    async commitUi(options) {
      commits.push(options);
      return { commit: `${commits.length}`.padStart(40, 'f'), short: `commit${commits.length}` };
    },
    async logUi() {
      return [];
    },
  };
  const hub = { broadcast: (event, data) => broadcasts.push({ event, data }) };
  const pending = createPendingStore({ ttlMs: 60_000 });
  const chat = createChatService({
    store,
    model: createMockModel(),
    pending,
    git,
    hub,
    config: {},
  });
  return { root, store, chat, commits, broadcasts, pending };
}

async function send(chat, text, attachments = []) {
  const res = new FakeResponse();
  await chat.streamChat({
    messages: [{ role: 'user', content: text }],
    attachments,
    res,
  });
  assert.equal(res.writableEnded, true, 'SSE response must end');
  return { events: parseEvents(res.text), text: res.text };
}

test('chat streams a preview and applies it through the pending store', async () => {
  const { store, chat, commits, broadcasts } = await fixture();
  const result = await send(chat, '在画面正中间加一个圆形头像');
  assert.ok(result.text.includes('event: preview'));
  assert.ok(result.text.includes('event: done'));

  const preview = result.events.find((item) => item.event === 'preview').data;
  const done = result.events.find((item) => item.event === 'done').data;
  assert.equal(done.action, 'ui');
  assert.ok(preview.id);
  assert.ok(preview.diff.some((label) => label.includes('头像')), preview.diff.join(','));

  const applied = await chat.applyPreview({ id: preview.id, baseHash: preview.baseHash });
  assert.equal(applied.summary, preview.summary);
  assert.equal(commits.length, 1);
  assert.match(commits[0].userMessage, /圆形头像/);
  assert.equal(broadcasts.at(-1).event, 'ui');

  const saved = await store.read();
  const walk = (node, out = []) => {
    if (!node || typeof node !== 'object') return out;
    out.push(node);
    for (const child of node.children || []) walk(child, out);
    return out;
  };
  const avatar = walk(saved.ui.layout).find((node) => node.type === 'avatar');
  assert.equal(avatar.shape, 'circle');
  assert.equal(avatar.src, null);
});

test('script injection is rejected before any preview or commit', async () => {
  const { chat, commits, pending } = await fixture();
  const result = await send(chat, '在画面加一段 <script>alert(1)</script> 脚本');
  const done = result.events.find((item) => item.event === 'done').data;
  assert.equal(done.action, 'reject');
  assert.equal(done.injection, true);
  assert.equal(result.text.includes('event: preview'), false);
  assert.equal(commits.length, 0);
  assert.equal(pending.size(), 0);
});

test('stale previews cannot overwrite a newer UI', async () => {
  const { chat, store } = await fixture();
  const result = await send(chat, '背景换成深色');
  const preview = result.events.find((item) => item.event === 'preview').data;

  const current = await store.read();
  const changed = structuredClone(current.ui);
  changed.theme.accent = '#22c55e';
  await store.write(changed);

  await assert.rejects(
    () => chat.applyPreview({ id: preview.id, baseHash: preview.baseHash }),
    (error) => error.code === 'STALE_PREVIEW' && error.status === 409,
  );
});
