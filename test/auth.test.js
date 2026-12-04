import test from 'node:test';
import assert from 'node:assert/strict';
import { buildAccounts } from '../src/accounts.js';
import { createAuth, parseCookies } from '../src/auth.js';

function makeAuth(overrides = {}) {
  const accounts = buildAccounts({ XIANG_PASSWORD: 'correct horse', YOU_PASSWORD: 'you-pass' });
  return createAuth({
    accounts,
    secret: 's'.repeat(40),
    ttlMs: 60_000,
    ...overrides,
  });
}

test('auth tokens are signed, expiring and bound to one account', () => {
  const auth = makeAuth();
  const token = auth.issueToken('xiangge', 1000);
  assert.equal(auth.verifyToken(token, 2000)?.id, 'xiangge');
  assert.equal(auth.verifyToken(token, 1000 + 60_001), null);
  assert.equal(auth.verifyToken(`${token}x`, 2000), null);
  assert.equal(auth.verifyToken('not-a-token', 2000), null);

  const otherPassword = createAuth({
    accounts: buildAccounts({ XIANG_PASSWORD: 'different password', YOU_PASSWORD: 'you-pass' }),
    secret: 's'.repeat(40),
    ttlMs: 60_000,
  });
  assert.equal(otherPassword.verifyToken(token, 2000), null);
});

test('credentials select the right user and reject wrong passwords', () => {
  const auth = makeAuth();
  assert.equal(auth.verifyCredentials('翔哥', 'correct horse')?.id, 'xiangge');
  assert.equal(auth.verifyCredentials('xiang', 'correct horse')?.id, 'xiangge');
  assert.equal(auth.verifyCredentials('you', 'you-pass')?.id, 'you');
  assert.equal(auth.verifyCredentials('人机', '123456')?.id, 'renji');
  assert.equal(auth.verifyCredentials('guest', '123456')?.id, 'renji');
  assert.equal(auth.verifyCredentials('翔哥', 'wrong'), null);
  assert.equal(auth.verifyCredentials('you', ''), null);
  assert.equal(auth.verifyCredentials('人机', ''), null);
  assert.equal(auth.verifyCredentials('人机', '123457'), null);
  assert.equal(auth.verifyPassword('you-pass'), true);
  assert.equal(auth.verifyPassword('nope'), false);
});

test('default accounts require a password for 人机 and mark admins', () => {
  const accounts = buildAccounts({});
  const renji = accounts.find((account) => account.id === 'renji');
  assert.equal(renji.password, '123456');
  assert.equal(renji.admin, false);
  assert.equal(accounts.find((account) => account.id === 'xiangge').admin, true);
});

test('issued cookies authenticate the matching user only', () => {
  const auth = makeAuth();
  const token = auth.issueToken('you');
  const cookie = auth.setCookieHeader(token);
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /SameSite=Strict/);

  const req = { headers: { cookie: `other=1; ${auth.cookieName}=${token}` } };
  assert.equal(auth.userFromRequest(req)?.id, 'you');
  assert.equal(auth.isAuthenticated(req), true);
  assert.equal(auth.isAuthenticated({ headers: { cookie: auth.clearCookieHeader() } }), false);
});

test('parseCookies tolerates malformed input', () => {
  assert.deepEqual({ ...parseCookies('a=1; b=hello%20world; c') }, { a: '1', b: 'hello world' });
  assert.deepEqual({ ...parseCookies('bad=%E0%A4%A') }, { bad: '%E0%A4%A' });
});
