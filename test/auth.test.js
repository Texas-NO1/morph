import test from 'node:test';
import assert from 'node:assert/strict';
import { createAuth, parseCookies } from '../src/auth.js';

test('auth tokens are signed, expiring and password-bound', () => {
  const auth = createAuth({ password: 'correct horse', secret: 's'.repeat(40), ttlMs: 60_000 });
  const token = auth.issueToken(1000);
  assert.equal(auth.verifyToken(token, 2000), true);
  assert.equal(auth.verifyToken(token, 1000 + 60_001), false);
  assert.equal(auth.verifyToken(`${token}x`, 2000), false);
  assert.equal(auth.verifyToken('not-a-token', 2000), false);

  const other = createAuth({ password: 'different password', secret: 's'.repeat(40), ttlMs: 60_000 });
  assert.equal(other.verifyToken(token, 2000), false);
});

test('password check is exact and a header token authenticates a request', () => {
  const auth = createAuth({ password: 'morph-test', secret: 'k'.repeat(40), ttlMs: 60_000 });
  assert.equal(auth.verifyPassword('morph-test'), true);
  assert.equal(auth.verifyPassword('morph-tes'), false);
  assert.equal(auth.verifyPassword(''), false);
  assert.equal(auth.verifyPassword(null), false);

  const token = auth.issueToken();
  const cookie = auth.setCookieHeader(token);
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /SameSite=Strict/);
  const req = { headers: { cookie: `other=1; ${auth.cookieName}=${token}` } };
  assert.equal(auth.isAuthenticated(req), true);
  assert.equal(auth.isAuthenticated({ headers: { cookie: auth.clearCookieHeader() } }), false);
});

test('parseCookies tolerates malformed input', () => {
  assert.deepEqual({ ...parseCookies('a=1; b=hello%20world; c') }, { a: '1', b: 'hello world' });
  assert.deepEqual({ ...parseCookies('bad=%E0%A4%A') }, { bad: '%E0%A4%A' });
});
