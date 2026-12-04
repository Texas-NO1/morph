import crypto from 'node:crypto';
import { findAccount } from './accounts.js';

const COOKIE_NAME = 'morph_session';

function base64url(input) {
  return Buffer.from(input).toString('base64url');
}

function digest(value) {
  return crypto.createHash('sha256').update(String(value), 'utf8').digest();
}

function fingerprintFor(account) {
  return digest(`${account.id}\0${account.password ?? 'guest'}`).subarray(0, 10).toString('hex');
}

export function parseCookies(header = '') {
  const out = Object.create(null);
  for (const part of String(header).split(';')) {
    const index = part.indexOf('=');
    if (index < 0) continue;
    const key = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(value);
    } catch {
      out[key] = value;
    }
  }
  return out;
}

/**
 * Multi-user session auth.  Accounts are fixed and small; the signed cookie
 * carries only the account id, while its fingerprint invalidates sessions if
 * that account's password is changed.
 */
export function createAuth({ accounts, password, secret, ttlMs, secure = false, cookieName = COOKIE_NAME }) {
  const list = Array.isArray(accounts) && accounts.length
    ? accounts
    : [{
      id: 'owner',
      name: 'MORPH',
      aliases: ['owner'],
      avatar: '/assets/avatars/xiangxiaodi.jpg',
      password: String(password ?? ''),
      guest: false,
    }];
  const byId = new Map(list.map((account) => [account.id, account]));
  const fingerprints = new Map(list.map((account) => [account.id, fingerprintFor(account)]));
  const key = digest(secret);

  function publicUser(account) {
    return account ? {
      id: account.id,
      name: account.name,
      avatar: account.avatar,
      guest: Boolean(account.guest),
    } : null;
  }

  function verifyCredentials(username, input) {
    const account = findAccount(list, username) || findAccount(list, 'xiangge');
    if (!account) return null;
    if (account.guest) return publicUser(account);
    if (typeof input !== 'string' || input.length === 0 || input.length > 256) return null;
    const expected = digest(account.password);
    const candidate = digest(input);
    if (candidate.length !== expected.length || !crypto.timingSafeEqual(candidate, expected)) return null;
    return publicUser(account);
  }

  // Backward-compatible helper (single shared password) used by older tests.
  function verifyPassword(input) {
    return list.some((account) => {
      if (account.guest) return false;
      if (typeof input !== 'string' || input.length === 0 || input.length > 256) return false;
      const expected = digest(account.password);
      const candidate = digest(input);
      return candidate.length === expected.length && crypto.timingSafeEqual(candidate, expected);
    });
  }

  function sign(payload) {
    const body = base64url(JSON.stringify(payload));
    const mac = crypto.createHmac('sha256', key).update(body).digest('base64url');
    return `${body}.${mac}`;
  }

  function issueToken(userOrNow = null, nowArg) {
    let account;
    let now = nowArg ?? Date.now();
    if (typeof userOrNow === 'number') {
      now = userOrNow;
      account = list[0];
    } else {
      const id = typeof userOrNow === 'string' ? userOrNow : userOrNow?.id;
      account = byId.get(id) || list[0];
    }
    return sign({
      v: 2,
      uid: account.id,
      exp: now + ttlMs,
      pfp: fingerprints.get(account.id),
      nonce: crypto.randomBytes(9).toString('base64url'),
    });
  }

  function verifyToken(token, now = Date.now()) {
    if (typeof token !== 'string' || token.length > 1024) return null;
    const dot = token.indexOf('.');
    if (dot < 1) return null;
    const body = token.slice(0, dot);
    const mac = token.slice(dot + 1);
    const expected = crypto.createHmac('sha256', key).update(body).digest('base64url');
    const a = Buffer.from(mac);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    let payload;
    try {
      payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    } catch {
      return null;
    }
    if (!payload || payload.v !== 2 || typeof payload.uid !== 'string') return null;
    if (!Number.isFinite(payload.exp) || payload.exp < now) return null;
    if (payload.pfp !== fingerprints.get(payload.uid)) return null;
    return publicUser(byId.get(payload.uid));
  }

  function userFromRequest(req) {
    const token = parseCookies(req.headers.cookie || '')[cookieName];
    return verifyToken(token);
  }

  function isAuthenticated(req) {
    return Boolean(userFromRequest(req));
  }

  function cookieOptions() {
    return {
      httpOnly: true,
      sameSite: 'Strict',
      secure,
      path: '/',
      maxAge: Math.floor(ttlMs / 1000),
    };
  }

  function setCookieHeader(token) {
    const opts = cookieOptions();
    const parts = [`${cookieName}=${token}`, `Path=${opts.path}`, `Max-Age=${opts.maxAge}`, 'HttpOnly', 'SameSite=Strict'];
    if (opts.secure) parts.push('Secure');
    return parts.join('; ');
  }

  function clearCookieHeader() {
    const parts = [`${cookieName}=`, 'Path=/', 'Max-Age=0', 'HttpOnly', 'SameSite=Strict'];
    if (secure) parts.push('Secure');
    return parts.join('; ');
  }

  return {
    cookieName,
    accounts: list.map(publicUser),
    verifyCredentials,
    verifyPassword,
    issueToken,
    verifyToken,
    setCookieHeader,
    clearCookieHeader,
    userFromRequest,
    isAuthenticated,
    ttlMs,
  };
}
