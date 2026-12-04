import crypto from 'node:crypto';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { validateImageUrl } from './ui-schema.js';

export const PERSONA_REL = 'persona/xiangxiaodi.md';
const NAME_RE = /^[\p{L}\p{N} _.\-·]{1,24}$/u;
const FALLBACK_NAME = '翔小弟';
const FALLBACK_AVATAR = '/assets/avatars/xiangxiaodi.jpg';
const FALLBACK_BODY = `你是翔小弟，MORPH 的界面伙伴。性格活泼开朗，说话干脆。

当别人问你能干嘛时，先原样说：

> 我是翔小弟，一个智能agent，大肥鱼能干的活我都能干。

然后告诉对方：你甚至可以改这个页面的所有内容——布局、背景、主题色、文字、头像、按钮，说一句话就行。
`;

function hashText(text) {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

export function parsePersona(text) {
  const source = String(text ?? '');
  const match = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(source);
  const fields = Object.create(null);
  let body = source;
  if (match) {
    body = match[2] ?? '';
    for (const line of match[1].split(/\r?\n/)) {
      const index = line.indexOf(':');
      if (index < 1) continue;
      const key = line.slice(0, index).trim().toLowerCase();
      let value = line.slice(index + 1).trim();
      if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
        value = value.slice(1, -1);
      }
      fields[key] = value;
    }
  }
  return {
    name: fields.name || FALLBACK_NAME,
    avatar: fields.avatar || FALLBACK_AVATAR,
    body: body.replace(/^\s+|\s+$/g, ''),
  };
}

export function serializePersona({ name, avatar, body }) {
  return `---\nname: ${name}\navatar: ${avatar}\n---\n\n${String(body).replace(/\r\n/g, '\n').trim()}\n`;
}

export function personaAssetRel(avatar) {
  if (typeof avatar !== 'string') return null;
  const match = /^\/assets\/(avatars\/[a-z0-9-]+\.(?:png|jpg|jpeg|webp)|uploads\/[a-f0-9]{64}\.(?:png|jpg|webp|gif))$/.exec(avatar);
  return match ? `assets/${match[1]}` : null;
}

export function publicPersona(persona) {
  return {
    name: persona.name,
    avatar: persona.avatar,
    body: persona.body,
    md: persona.md,
    hash: persona.hash,
  };
}

export function validatePersonaInput(input) {
  const errors = [];
  const name = typeof input?.name === 'string' ? input.name.trim() : '';
  if (!NAME_RE.test(name)) errors.push({ path: 'name', message: '名字需为 1–24 个字符，不能包含 HTML 或控制字符' });
  const avatarErrors = [];
  const avatar = validateImageUrl(input?.avatar, 'avatar', avatarErrors);
  errors.push(...avatarErrors);
  if (!personaAssetRel(avatar) && !(typeof avatar === 'string' && avatar.startsWith('https://'))) {
    errors.push({ path: 'avatar', message: '头像必须是 /assets/avatars/ 下的图片、本地上传图片或 https 外链' });
  }
  const body = typeof input?.body === 'string' ? input.body.replace(/\r\n/g, '\n').trim() : '';
  if (body.length < 10 || body.length > 20_000) {
    errors.push({ path: 'body', message: '人设内容需在 10–20000 字符之间' });
  }
  if (body.includes('\0')) errors.push({ path: 'body', message: '人设内容包含非法字符' });
  return { ok: errors.length === 0, errors, value: { name, avatar, body } };
}

export function createPersonaStore({ root, file = PERSONA_REL }) {
  const absolute = path.join(root, file);

  async function readRaw() {
    try {
      return await fsp.readFile(absolute, 'utf8');
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      const md = serializePersona({ name: FALLBACK_NAME, avatar: FALLBACK_AVATAR, body: FALLBACK_BODY });
      await fsp.mkdir(path.dirname(absolute), { recursive: true });
      await fsp.writeFile(absolute, md, 'utf8');
      return md;
    }
  }

  async function read() {
    const md = await readRaw();
    const parsed = parsePersona(md);
    return { ...parsed, md, file, hash: hashText(md) };
  }

  async function save(input) {
    const current = await read();
    const parsed = input?.md ? parsePersona(input.md) : {
      name: input?.name ?? current.name,
      avatar: input?.avatar ?? current.avatar,
      body: input?.body ?? current.body,
    };
    const checked = validatePersonaInput(parsed);
    if (!checked.ok) {
      const error = new Error(checked.errors.map((item) => item.message).join('；'));
      error.code = 'BAD_PERSONA';
      error.details = checked.errors;
      throw error;
    }
    const md = serializePersona(checked.value);
    const temp = `${absolute}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    await fsp.mkdir(path.dirname(absolute), { recursive: true });
    await fsp.writeFile(temp, md, 'utf8');
    await fsp.rename(temp, absolute);
    return { ...checked.value, md, file, hash: hashText(md) };
  }

  return { path: absolute, read, readRaw, save };
}
