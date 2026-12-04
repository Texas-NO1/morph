import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';

const LOOPBACK = new Set(['127.0.0.1', '::1']);

function cleanIp(value) {
  if (typeof value !== 'string') return null;
  let ip = value.trim();
  if (!ip) return null;
  if (ip.startsWith('[') && ip.includes(']')) ip = ip.slice(1, ip.indexOf(']'));
  if (ip.toLowerCase().startsWith('::ffff:')) ip = ip.slice(7);
  return net.isIP(ip) ? ip : null;
}

/**
 * Real client address.  The app normally sits behind nginx on loopback, so
 * X-Forwarded-For/X-Real-IP are trusted only when the socket peer is local.
 * A direct Internet client cannot spoof its audit IP.
 */
export function clientIp(req, { trustProxy = true } = {}) {
  const socketIp = cleanIp(req?.socket?.remoteAddress) || req?.socket?.remoteAddress || 'unknown';
  if (!trustProxy || !LOOPBACK.has(socketIp)) return socketIp;
  const forwarded = String(req.headers?.['x-forwarded-for'] || '')
    .split(',')
    .map((part) => cleanIp(part))
    .filter(Boolean);
  if (forwarded.length) return forwarded[0];
  const real = cleanIp(req.headers?.['x-real-ip']);
  return real || socketIp;
}

export function requestId() {
  return crypto.randomBytes(6).toString('hex');
}

function truncate(value, max) {
  if (value === undefined || value === null) return '';
  return String(value).slice(0, max);
}

/**
 * Append-only JSONL audit log with small size-based rotation.  Records never
 * include passwords, cookies or bearer tokens; callers pass only metadata.
 */
export function createAuditLog({
  file,
  maxBytes = 5 * 1024 * 1024,
  maxFiles = 3,
  now = () => Date.now(),
} = {}) {
  if (!file) throw new Error('audit log file is required');
  let queue = Promise.resolve();

  async function rotateIfNeeded(extraBytes) {
    let size = 0;
    try {
      size = (await fs.stat(file)).size;
    } catch {
      return;
    }
    if (size + extraBytes <= maxBytes) return;
    await fs.rm(`${file}.${maxFiles}`, { force: true }).catch(() => {});
    for (let index = maxFiles - 1; index >= 1; index -= 1) {
      await fs.rename(`${file}.${index}`, `${file}.${index + 1}`).catch(() => {});
    }
    await fs.rename(file, `${file}.1`).catch(() => {});
  }

  async function append(entry) {
    const line = `${JSON.stringify(entry)}\n`;
    await fs.mkdir(path.dirname(file), { recursive: true });
    await rotateIfNeeded(Buffer.byteLength(line));
    await fs.appendFile(file, line, { encoding: 'utf8', mode: 0o600 });
  }

  function record(event, fields = {}) {
    const entry = {
      ts: new Date(now()).toISOString(),
      event: truncate(event, 80),
      ...fields,
    };
    queue = queue
      .then(() => append(entry))
      .catch((error) => {
        console.error('[morph] audit write failed:', error.message);
      });
    return queue;
  }

  async function flush() {
    await queue;
  }

  async function list(limit = 100) {
    const count = Math.max(1, Math.min(500, Number.parseInt(limit, 10) || 100));
    let text = '';
    try {
      text = await fs.readFile(file, 'utf8');
    } catch {
      return [];
    }
    const lines = text.trim().split('\n').filter(Boolean).slice(-count);
    const entries = [];
    for (const line of lines.reverse()) {
      try {
        entries.push(JSON.parse(line));
      } catch {
        // Ignore a torn final line rather than breaking the audit viewer.
      }
    }
    return entries;
  }

  return { record, flush, list, file };
}
