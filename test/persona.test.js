import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  createPersonaStore,
  parsePersona,
  personaAssetRel,
  serializePersona,
  validatePersonaInput,
} from '../src/persona.js';

test('persona markdown round-trips frontmatter and body', () => {
  const md = serializePersona({
    name: '翔小弟',
    avatar: '/assets/avatars/xiangxiaodi.jpg',
    body: '我是翔小弟，一个智能agent，大肥鱼能干的活我都能干。',
  });
  const parsed = parsePersona(md);
  assert.equal(parsed.name, '翔小弟');
  assert.equal(parsed.avatar, '/assets/avatars/xiangxiaodi.jpg');
  assert.match(parsed.body, /大肥鱼/);

  const fallback = parsePersona('只有正文的人设');
  assert.equal(fallback.name, '翔小弟');
  assert.equal(fallback.body, '只有正文的人设');
});

test('persona validation rejects HTML, unsafe avatars and short bodies', () => {
  assert.equal(validatePersonaInput({
    name: '翔小弟',
    avatar: '/assets/avatars/xiangxiaodi.jpg',
    body: '我是翔小弟，一个智能agent。',
  }).ok, true);

  const badName = validatePersonaInput({
    name: '<script>x</script>',
    avatar: '/assets/avatars/xiangxiaodi.jpg',
    body: '我是翔小弟，一个智能agent。',
  });
  assert.equal(badName.ok, false);

  const badAvatar = validatePersonaInput({
    name: '翔小弟',
    avatar: 'javascript:alert(1)',
    body: '我是翔小弟，一个智能agent。',
  });
  assert.equal(badAvatar.ok, false);

  const short = validatePersonaInput({ name: '翔小弟', avatar: '/assets/avatars/xiangxiaodi.jpg', body: '短' });
  assert.equal(short.ok, false);

  assert.equal(personaAssetRel('/assets/uploads/' + 'a'.repeat(64) + '.png'), `assets/uploads/${'a'.repeat(64)}.png`);
  assert.equal(personaAssetRel('https://example.com/a.png'), null);
});

test('persona store seeds, saves atomically and refuses invalid edits', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'morph-persona-'));
  const store = createPersonaStore({ root });
  const initial = await store.read();
  assert.equal(initial.name, '翔小弟');
  assert.equal(initial.avatar, '/assets/avatars/xiangxiaodi.jpg');

  const saved = await store.save({
    name: '小翔',
    avatar: '/assets/avatars/you.jpg',
    body: '我是小翔，性格活泼开朗，喜欢帮人改界面。',
  });
  assert.equal(saved.name, '小翔');
  const reread = await store.read();
  assert.equal(reread.name, '小翔');
  assert.equal(reread.avatar, '/assets/avatars/you.jpg');

  await assert.rejects(
    store.save({ name: '小翔', avatar: '/assets/avatars/you.jpg', body: '短' }),
    /人设内容/,
  );
  assert.equal((await store.read()).name, '小翔');
  await fs.rm(root, { recursive: true, force: true });
});
