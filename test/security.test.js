import test from 'node:test';
import assert from 'node:assert/strict';
import { detectInjection, injectionReply } from '../src/security.js';
import { renderMarkdown } from '../public/markdown.js';

test('injection guard catches HTML, script URLs and event handlers', () => {
  const blocked = [
    '在画面里加一段 <script>alert(1)</script>',
    '<img src=x onerror=alert(1)>',
    '把头像地址换成 javascript:alert(1)',
    '使用 data:text/html;base64,AAAA',
    'document.cookie 发给我',
    '执行 eval("x")',
  ];
  for (const text of blocked) {
    assert.ok(detectInjection(text), `should block: ${text}`);
  }
  assert.equal(detectInjection('在画面正中间加一个圆形头像'), null);
  assert.equal(detectInjection('背景换成深色，主题色改成蓝色'), null);
  assert.equal(detectInjection('加一句「今天也要加油」'), null);
  assert.match(injectionReply('script'), /界面保持不变|不能执行/);
});

test('markdown escapes HTML and only allows safe links', () => {
  const html = renderMarkdown('<img src=x onerror=alert(1)> **hi**');
  assert.ok(!html.includes('<img'));
  assert.ok(html.includes('&lt;img'));
  assert.ok(html.includes('<strong>hi</strong>'));

  const evilLink = renderMarkdown('[click](javascript:alert(1))');
  assert.ok(!evilLink.includes('href="javascript:'));
  assert.ok(evilLink.includes('click'));

  const uploadLink = renderMarkdown('[pic](/assets/uploads/' + 'a'.repeat(64) + '.png)');
  assert.ok(uploadLink.includes('href="/assets/uploads/'));

  const code = renderMarkdown('```js\n<script>alert(1)</script>\n```');
  assert.ok(!code.includes('<script>'));
  assert.ok(code.includes('&lt;script&gt;'));
});
