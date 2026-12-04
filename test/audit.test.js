import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { clientIp, createAuditLog } from '../src/audit.js';

test('clientIp trusts forwarding headers only behind loopback', () => {
  const direct = {
    socket: { remoteAddress: '203.0.113.9' },
    headers: { 'x-forwarded-for': '198.51.100.7', 'x-real-ip': '198.51.100.8' },
  };
  assert.equal(clientIp(direct), '203.0.113.9');

  const proxied = {
    socket: { remoteAddress: '::ffff:127.0.0.1' },
    headers: { 'x-forwarded-for': '198.51.100.7, 10.0.0.2' },
  };
  assert.equal(clientIp(proxied), '198.51.100.7');

  const realIp = {
    socket: { remoteAddress: '::1' },
    headers: { 'x-real-ip': '2001:db8::1' },
  };
  assert.equal(clientIp(realIp), '2001:db8::1');

  const spoofed = {
    socket: { remoteAddress: '::1' },
    headers: { 'x-forwarded-for': 'not-an-ip', 'x-real-ip': '203.0.113.5' },
  };
  assert.equal(clientIp(spoofed), '203.0.113.5');
});

test('audit log records JSONL, lists newest first and rotates', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'morph-audit-'));
  const file = path.join(dir, 'audit.log');
  const audit = createAuditLog({ file, maxBytes: 700, maxFiles: 2 });

  await audit.record('auth.login', { ip: '203.0.113.9', user: 'xiangge' });
  await audit.record('ui.apply', { ip: '203.0.113.9', user: 'xiangge', commit: 'abc1234' });
  const entries = await audit.list(10);
  assert.equal(entries.length, 2);
  assert.equal(entries[0].event, 'ui.apply');
  assert.equal(entries[0].commit, 'abc1234');
  assert.equal(entries[1].event, 'auth.login');

  for (let index = 0; index < 20; index += 1) {
    await audit.record('http', { path: `/api/test-${index}`, status: 200 });
  }
  await audit.flush();
  const files = await fs.readdir(dir);
  assert.ok(files.includes('audit.log'));
  assert.ok(files.includes('audit.log.1'));
  const recent = await audit.list(5);
  assert.equal(recent[0].path, '/api/test-19');

  await fs.rm(dir, { recursive: true, force: true });
});
