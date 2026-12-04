import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultUi, defaultUiText } from '../src/default-ui.js';
import {
  describeDiff,
  hashUi,
  parseUiText,
  serializeUi,
  validateUi,
} from '../src/ui-schema.js';

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

test('default UI is valid, round-trips and has a stable hash', () => {
  const first = validateUi(defaultUi());
  assert.equal(first.ok, true);
  const text = defaultUiText();
  const parsed = parseUiText(text);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.hash, first.hash);
  assert.equal(serializeUi(parsed.ui), text);
  assert.equal(hashUi(parsed.ui), first.hash);
  assert.match(first.hash, /^[a-f0-9]{64}$/);
});

test('UI validation rejects unknown fields and node types', () => {
  const extra = clone(defaultUi());
  extra.layout.unknown = true;
  assert.equal(validateUi(extra).ok, false);

  const badType = clone(defaultUi());
  badType.layout.children.push({ type: 'script', src: 'x' });
  const result = validateUi(badType);
  assert.equal(result.ok, false);
  assert.match(result.errors.map((error) => error.message).join(' '), /类型|type/i);
});

test('UI validation enforces a single chat slot and whitelisted URLs', () => {
  const noChat = clone(defaultUi());
  const stage = noChat.layout.children.find((node) => node.type === 'column');
  stage.children = stage.children.filter((node) => node.type !== 'chat');
  assert.equal(validateUi(noChat).ok, false);

  const secondChat = clone(defaultUi());
  secondChat.layout.children.push({ type: 'chat', id: 'second-chat' });
  assert.equal(validateUi(secondChat).ok, false);

  const badAvatar = clone(defaultUi());
  badAvatar.layout.children.unshift({
    type: 'avatar',
    src: 'http://evil.example/a.png',
    size: 88,
    shape: 'circle',
    alt: 'x',
  });
  assert.equal(validateUi(badAvatar).ok, false);
});

test('UI validation rejects HTML in text and bad colours', () => {
  const html = clone(defaultUi());
  html.layout.children.push({ type: 'text', text: '<script>alert(1)</script>', variant: 'body', align: 'center' });
  assert.equal(validateUi(html).ok, false);

  const colour = clone(defaultUi());
  colour.theme.accent = 'red';
  assert.equal(validateUi(colour).ok, false);

  const tooManyNodes = clone(defaultUi());
  for (let index = 0; index < 200; index += 1) {
    tooManyNodes.layout.children.push({ type: 'text', text: `line ${index}`, variant: 'caption', align: 'center' });
  }
  assert.equal(validateUi(tooManyNodes).ok, false);
});

test('describeDiff reports avatar changes instead of a vague adjustment', () => {
  const before = defaultUi();
  const after = clone(before);
  after.layout.children.unshift({
    type: 'avatar',
    id: 'hero-avatar',
    src: null,
    size: 88,
    shape: 'circle',
    alt: 'AI 助手',
  });
  const labels = describeDiff(before, after);
  assert.ok(labels.some((label) => label.includes('头像')), labels.join(', '));

  const updated = clone(after);
  updated.layout.children[0].size = 120;
  assert.ok(describeDiff(after, updated).some((label) => label.includes('头像')));
});
