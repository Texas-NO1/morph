import fsp from 'node:fs/promises';
import path from 'node:path';
import { defaultUiText } from './default-ui.js';
import { detectImage } from './images.js';
import {
  MAX_UI_BYTES,
  hashUi,
  parseUiText,
  serializeUi,
  validateUi,
} from './ui-schema.js';

const UPLOAD_RE = /^\/assets\/uploads\/([a-f0-9]{64}\.(?:png|jpg|webp|gif))$/;

export class UiError extends Error {
  constructor(message, { code = 'UI_ERROR', details = [] } = {}) {
    super(message);
    this.name = 'UiError';
    this.code = code;
    this.details = details;
  }
}

export function createUiStore({ uiFile, uploadsDir }) {
  async function ensure() {
    await fsp.mkdir(path.dirname(uiFile), { recursive: true });
    try {
      await fsp.access(uiFile);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      await writeAtomic(defaultUiText());
    }
    try {
      const snapshot = await read();
      return snapshot.ui;
    } catch (error) {
      throw new UiError(`界面文件 ${uiFile} 校验失败：${error.message}`, {
        code: 'INVALID_UI_FILE',
        details: error.details || [],
      });
    }
  }

  async function readRaw() {
    const text = await fsp.readFile(uiFile, 'utf8');
    if (Buffer.byteLength(text, 'utf8') > MAX_UI_BYTES) {
      throw new UiError('ui.json 超过大小限制', { code: 'UI_TOO_LARGE' });
    }
    return text;
  }

  async function read() {
    const text = await readRaw();
    const result = parseUiText(text);
    if (!result.ok) {
      throw new UiError('ui.json 未通过白名单校验', {
        code: 'INVALID_UI',
        details: result.errors,
      });
    }
    return { ui: result.ui, text: serializeUi(result.ui), hash: result.hash };
  }

  async function writeAtomic(text) {
    const temp = `${uiFile}.${process.pid}.${Date.now()}.tmp`;
    await fsp.writeFile(temp, text, { mode: 0o644 });
    await fsp.rename(temp, uiFile);
  }

  async function write(ui) {
    const result = validateUi(ui);
    if (!result.ok) {
      throw new UiError('界面未通过白名单校验', { code: 'INVALID_UI', details: result.errors });
    }
    await writeAtomic(serializeUi(result.ui));
    return { ui: result.ui, text: serializeUi(result.ui), hash: result.hash };
  }

  async function restore(text) {
    await writeAtomic(text);
  }

  function referencedAssets(ui) {
    const urls = new Set();
    const visit = (node) => {
      if (!node || typeof node !== 'object') return;
      if (typeof node.src === 'string' && node.src.startsWith('/assets/uploads/')) urls.add(node.src);
      for (const child of node.children || []) visit(child);
    };
    visit(ui.layout);
    if (ui.background?.image?.startsWith('/assets/uploads/')) urls.add(ui.background.image);
    return [...urls];
  }

  async function assertAssets(ui) {
    const missing = [];
    const invalid = [];
    for (const url of referencedAssets(ui)) {
      const match = UPLOAD_RE.exec(url);
      if (!match) {
        invalid.push(url);
        continue;
      }
      const file = path.join(uploadsDir, match[1]);
      try {
        const stat = await fsp.stat(file);
        if (!stat.isFile() || stat.size === 0 || stat.size > 10 * 1024 * 1024) {
          invalid.push(url);
          continue;
        }
        const handle = await fsp.open(file, 'r');
        try {
          const buffer = Buffer.alloc(16);
          await handle.read(buffer, 0, 16, 0);
          if (!detectImage(buffer)) invalid.push(url);
        } finally {
          await handle.close();
        }
      } catch (error) {
        if (error.code === 'ENOENT') missing.push(url);
        else throw error;
      }
    }
    if (missing.length || invalid.length) {
      throw new UiError('界面引用的素材不存在或不是受支持的图片', {
        code: 'BAD_ASSETS',
        details: [
          ...missing.map((url) => ({ path: url, message: '文件不存在' })),
          ...invalid.map((url) => ({ path: url, message: '不是受支持的图片文件' })),
        ],
      });
    }
  }

  return {
    uiFile,
    ensure,
    read,
    readRaw,
    write,
    restore,
    assertAssets,
    referencedAssets,
    hash: hashUi,
  };
}
