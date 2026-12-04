import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createChatService } from '../src/chat.js';
import { createPendingStore } from '../src/pending.js';
import { createPersonaStore } from '../src/persona.js';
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

function events(text) {
  return text.split('\n\n').filter(Boolean).map((block) => {
    const event = block.split('\n').find((line) => line.startsWith('event:'))?.slice(6).trim();
    const data = block.split('\n').find((line) => line.startsWith('data:'))?.slice(5).trim();
    return { event, data: data ? JSON.parse(data) : null };
  });
}

test('chat can change persona and broadcasts the saved persona', async () => {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'morph-persona-chat-'));
  const uploadsDir = path.join(root, 'assets', 'uploads');
  await fsp.mkdir(uploadsDir, { recursive: true });
  const uiFile = path.join(root, 'ui.json');
  await fsp.writeFile(uiFile, defaultUiText(), 'utf8');
  const store = createUiStore({ uiFile, uploadsDir });
  await store.ensure();
  const personaStore = createPersonaStore({ root });
  await personaStore.read();

  const broadcasts = [];
  const personaCommits = [];
  const git = {
    async head() {
      return 'a'.repeat(40);
    },
    async commitPersona(options) {
      personaCommits.push(options);
      return { short: 'pcommit' };
    },
  };
  const model = {
    provider: 'fake',
    model: 'fake',
    async plan() {
      return {
        action: 'persona',
        reply: '好，头像换成 you 了。',
        reasoning: '用户要求换头像',
        summary: '把翔小弟头像换成 you',
        persona: { avatar: '/assets/avatars/you.jpg' },
      };
    },
  };
  const chat = createChatService({
    store,
    model,
    pending: createPendingStore({ ttlMs: 60_000 }),
    git,
    hub: { broadcast: (event, data) => broadcasts.push({ event, data }) },
    config: {},
    personaStore,
  });
  const res = new FakeResponse();
  await chat.streamChat({ messages: [{ role: 'user', content: '把你头像换成 you 那张' }], res });

  const done = events(res.text).find((item) => item.event === 'done')?.data;
  assert.equal(done.action, 'persona');
  assert.equal(done.commit, 'pcommit');
  assert.equal(done.persona.avatar, '/assets/avatars/you.jpg');
  assert.equal(personaCommits.length, 1);
  assert.equal(personaCommits[0].userMessage, '把你头像换成 you 那张');
  assert.equal(broadcasts.at(-1).event, 'persona');
  assert.equal(broadcasts.at(-1).data.persona.avatar, '/assets/avatars/you.jpg');
  assert.equal((await personaStore.read()).avatar, '/assets/avatars/you.jpg');
});

test('invalid persona edits are rejected after the repair pass', async () => {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'morph-persona-chat-bad-'));
  const uploadsDir = path.join(root, 'assets', 'uploads');
  await fsp.mkdir(uploadsDir, { recursive: true });
  const uiFile = path.join(root, 'ui.json');
  await fsp.writeFile(uiFile, defaultUiText(), 'utf8');
  const store = createUiStore({ uiFile, uploadsDir });
  await store.ensure();
  const personaStore = createPersonaStore({ root });
  await personaStore.read();

  const model = {
    provider: 'fake',
    model: 'fake',
    async plan() {
      return {
        action: 'persona',
        reply: '换头像',
        persona: { avatar: 'javascript:alert(1)' },
      };
    },
  };
  const chat = createChatService({
    store,
    model,
    pending: createPendingStore({ ttlMs: 60_000 }),
    git: { async head() { return 'a'.repeat(40); } },
    hub: { broadcast() {} },
    config: {},
    personaStore,
  });
  const res = new FakeResponse();
  await chat.streamChat({ messages: [{ role: 'user', content: '换头像' }], res });
  const done = events(res.text).find((item) => item.event === 'done')?.data;
  assert.equal(done.action, 'reject');
  assert.match(done.reply, /安全校验|校验/);
  assert.equal((await personaStore.read()).avatar, '/assets/avatars/xiangxiaodi.jpg');
});
