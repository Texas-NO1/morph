import fsp from 'node:fs/promises';
import { detectInjection, injectionReply } from './security.js';
import { ModelError } from './model/shared.js';
import { publicPersona, validatePersonaInput } from './persona.js';
import {
  describeDiff,
  parseUiText,
  validateImageUrl,
  validateUi,
} from './ui-schema.js';

const MAX_MESSAGE_CHARS = 12_000;
const MAX_HISTORY = 40;
const MAX_ATTACHMENTS = 6;

export class ChatError extends Error {
  constructor(message, { status = 400, code = 'CHAT_ERROR', details = [] } = {}) {
    super(message);
    this.name = 'ChatError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

function normalizeMessages(input) {
  if (!Array.isArray(input) || input.length === 0) {
    throw new ChatError('messages 必须是非空数组', { code: 'BAD_MESSAGES' });
  }
  const messages = [];
  for (const item of input.slice(-MAX_HISTORY)) {
    if (!item || !['user', 'assistant'].includes(item.role)) continue;
    if (typeof item.content !== 'string') continue;
    const content = item.content.trim();
    if (!content || content.length > MAX_MESSAGE_CHARS) continue;
    messages.push({
      role: item.role,
      content,
      ...(Array.isArray(item.attachments) && item.attachments.length ? { attachments: item.attachments.slice(0, MAX_ATTACHMENTS) } : {}),
    });
  }
  if (!messages.some((message) => message.role === 'user')) {
    throw new ChatError('messages 中至少需要一条用户消息', { code: 'BAD_MESSAGES' });
  }
  return messages;
}

function normalizeAttachments(input) {
  if (input === undefined || input === null) return [];
  if (!Array.isArray(input)) throw new ChatError('attachments 必须是数组', { code: 'BAD_ATTACHMENTS' });
  if (input.length > MAX_ATTACHMENTS) throw new ChatError(`最多 ${MAX_ATTACHMENTS} 个附件`, { code: 'BAD_ATTACHMENTS' });
  const errors = [];
  const out = [];
  for (const [index, value] of input.entries()) {
    const checked = validateImageUrl(value, `attachments[${index}]`, errors, { nullable: false });
    if (checked) out.push(checked);
  }
  if (errors.length) {
    throw new ChatError(errors[0].message, { code: 'BAD_ATTACHMENTS', details: errors });
  }
  return [...new Set(out)];
}

function isUndoRequest(text) {
  return /(?:撤销|撤回|回滚|退回).{0,14}(?:刚才|上一次|上一步|上一版|界面|改动)|(?:刚才|上一次|上一步|上一版).{0,10}(?:撤销|回滚|退回)/.test(text);
}

function retryable(error) {
  if (!(error instanceof ModelError)) return false;
  if (error.code === 'BAD_MODEL_OUTPUT' || error.code === 'BAD_MODEL_RESPONSE') return true;
  if (error.code === 'MODEL_HTTP_ERROR' && error.status >= 500) return true;
  return false;
}

function sseWriter(res) {
  let closed = false;
  res.on('close', () => { closed = true; });

  function write(event, data) {
    if (closed || res.writableEnded) return false;
    try {
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      return true;
    } catch {
      closed = true;
      return false;
    }
  }

  write.isClosed = () => closed || res.writableEnded;
  return write;
}

async function streamText(write, text) {
  const chunks = String(text).match(/[\s\S]{1,18}/g) || [''];
  for (const chunk of chunks) {
    if (!write('token', { text: chunk })) return;
    await new Promise((resolve) => setTimeout(resolve, 12));
  }
}

function summaryFromBody(body) {
  const match = /^变更摘要:\s*(.+)$/m.exec(String(body || ''));
  return match ? match[1].trim() : '';
}

export function createChatService({ store, model, pending, git, hub, config, personaStore = null }) {
  let mutationQueue = Promise.resolve();

  function serialize(task) {
    const next = mutationQueue.then(task, task);
    mutationQueue = next.catch(() => {});
    return next;
  }

  async function state() {
    const snapshot = await store.read();
    let commit = null;
    try {
      const head = await git.head();
      commit = { hash: head, short: head.slice(0, 7) };
    } catch {
      commit = null;
    }
    return {
      ui: snapshot.ui,
      hash: snapshot.hash,
      commit,
      git: Boolean(commit),
      model: { provider: model.provider, name: model.model },
      pending: pending.size(),
    };
  }

  async function planWithRepair({ messages, ui, attachments, write, persona, runtime }) {
    let validationErrors = [];
    let lastPlan = null;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      if (write.isClosed()) return null;
      let plan;
      try {
        plan = await model.plan({ messages, ui, attachments, validationErrors, persona, runtime });
      } catch (error) {
        if (attempt === 0 && retryable(error)) {
          validationErrors = [{ path: '$', message: error.message }];
          continue;
        }
        throw error;
      }
      if (plan.action === 'persona') {
        if (!personaStore || !persona) {
          validationErrors = [{ path: 'persona', message: '当前服务未启用人设，无法修改' }];
          lastPlan = plan;
          continue;
        }
        const checked = validatePersonaInput({
          name: plan.persona?.name ?? persona.name,
          avatar: plan.persona?.avatar ?? persona.avatar,
          body: plan.persona?.body ?? persona.body,
        });
        if (!checked.ok) {
          validationErrors = checked.errors;
          lastPlan = plan;
          continue;
        }
        return { ...plan, persona: checked.value };
      }
      if (plan.action !== 'ui') return plan;
      const checked = validateUi(plan.ui);
      if (!checked.ok) {
        validationErrors = checked.errors;
        lastPlan = plan;
        continue;
      }
      try {
        await store.assertAssets(checked.ui);
      } catch (error) {
        validationErrors = error.details?.length
          ? error.details
          : [{ path: '$', message: error.message }];
        lastPlan = plan;
        continue;
      }
      return { ...plan, ui: checked.ui, hash: checked.hash };
    }
    return {
      action: 'reject',
      reasoning: '生成的界面连续两次未通过白名单校验，按安全策略拒绝应用。',
      reply: [
        '生成的界面没有通过安全校验，界面保持不变。',
        validationErrors.length
          ? `原因：${validationErrors.slice(0, 3).map((error) => `${error.path} ${error.message}`).join('；')}`
          : '请换一种更具体的描述再试。',
      ].join('\n\n'),
      ...(lastPlan?.summary ? { summary: lastPlan.summary } : {}),
    };
  }

  async function doRollback({ commit, userMessage }) {
    const current = await store.read();
    const head = await git.head();
    let target = null;
    if (commit) {
      if (!/^[0-9a-f]{7,40}$/.test(commit)) throw new ChatError('非法的提交哈希', { code: 'BAD_HASH' });
      if (head.startsWith(commit)) throw new ChatError('已经在这个版本上，无需回滚', { status: 409, code: 'ALREADY_CURRENT' });
      target = { hash: commit, short: commit.slice(0, 7) };
    } else {
      target = await git.previousUiCommit();
    }
    if (!target) throw new ChatError('还没有可回滚的界面版本', { status: 409, code: 'NO_PREVIOUS' });

    const raw = await git.showUi(target.hash);
    const parsed = parseUiText(raw);
    if (!parsed.ok) {
      throw new ChatError('目标版本未通过当前白名单校验，拒绝回滚', {
        status: 409,
        code: 'INVALID_TARGET',
        details: parsed.errors,
      });
    }
    await store.assertAssets(parsed.ui);

    let saved;
    let newCommit;
    try {
      saved = await store.write(parsed.ui);
      newCommit = await git.commitUi({
        userMessage,
        summary: `回滚到 ${target.short}`,
        assets: store.referencedAssets(saved.ui),
        rollbackTo: target.hash,
      });
    } catch (error) {
      await store.restore(current.text).catch(() => {});
      throw error;
    }

    hub.broadcast('ui', {
      ui: saved.ui,
      hash: saved.hash,
      commit: newCommit.short,
      reason: 'rollback',
      summary: `回滚到 ${target.short}`,
    });
    return { saved, newCommit, target };
  }

  async function doPersona({ input, userMessage, summary, audit, auditContext, user }) {
    if (!personaStore) throw new ChatError('当前服务未启用人设', { status: 409, code: 'PERSONA_DISABLED' });
    return serialize(async () => {
      const before = await personaStore.read();
      let saved;
      try {
        saved = await personaStore.save(input);
      } catch (error) {
        throw new ChatError(error.message, {
          status: 400,
          code: error.code || 'BAD_PERSONA',
          details: error.details || [],
        });
      }
      let commit = null;
      try {
        commit = await git.commitPersona({
          userMessage,
          summary: summary || `修改 ${saved.name} 的人设/头像`,
          avatar: saved.avatar,
        });
      } catch (error) {
        if (error.code !== 'NO_CHANGES') {
          await fsp.writeFile(personaStore.path, before.md, 'utf8').catch(() => {});
          throw error;
        }
      }
      const persona = publicPersona(saved);
      hub.broadcast('persona', { persona, commit: commit?.short || null });
      audit?.record?.('persona.update', {
        ...(auditContext || {}),
        user: user?.id || 'unknown',
        name: persona.name,
        avatar: persona.avatar,
        commit: commit?.short || null,
        source: 'chat',
      });
      return { persona, commit: commit?.short || null };
    });
  }

  async function streamChat({ messages: inputMessages, attachments: inputAttachments, res, user = null, audit = null, auditContext = null }) {
    const write = sseWriter(res);
    write('status', { phase: 'connecting' });
    let messages;
    let attachments;
    try {
      messages = normalizeMessages(inputMessages);
      attachments = normalizeAttachments(inputAttachments);
    } catch (error) {
      write('error', { message: error.message, code: error.code });
      write('done', { action: 'error', reply: error.message });
      res.end();
      return;
    }

    const lastUser = [...messages].reverse().find((message) => message.role === 'user');
    const text = lastUser.content;

    write('status', { phase: 'thinking', model: { provider: model.provider, name: model.model } });

    try {
      const injection = detectInjection(text);
      if (injection) {
        const reply = injectionReply(injection);
        await streamText(write, reply);
        write('done', {
          action: 'reject',
          reply,
          reasoning: '检测到 HTML/脚本片段，按白名单策略直接拒绝，没有调用模型。',
          injection: true,
        });
        res.end();
        return;
      }

      if (isUndoRequest(text)) {
        write('status', { phase: 'rollback' });
        const result = await serialize(() => doRollback({ userMessage: text }));
        const reply = `已撤销刚才的界面改动，回滚到 ${result.target.short}，并创建了新的回滚提交 ${result.newCommit.short}。所有打开的页面都会立即更新。`;
        await streamText(write, reply);
        write('done', {
          action: 'rollback',
          reply,
          reasoning: `从 git 读取 ${result.target.short} 的 ui.json，校验后写回，并创建回滚提交 ${result.newCommit.short}。`,
          commit: result.newCommit.short,
          restoredFrom: result.target.short,
        });
        res.end();
        return;
      }

      const base = await store.read();
      let persona = null;
      if (personaStore) {
        try {
          persona = await personaStore.read();
        } catch {
          persona = null;
        }
      }
      const runtime = {
        deployPath: config.deployPath || '/opt/morph',
        publicUrl: config.publicUrl || `http://${config.host}:${config.port}`,
        userName: user?.name || '',
      };
      const plan = await planWithRepair({ messages, ui: base.ui, attachments, write, persona, runtime });
      if (!plan) {
        res.end();
        return;
      }

      write('meta', {
        action: plan.action,
        model: { provider: model.provider, name: model.model },
      });
      let personaResult = null;
      if (plan.action === 'persona') {
        write('status', { phase: 'saving-persona' });
        personaResult = await doPersona({
          input: plan.persona,
          userMessage: text,
          summary: plan.summary,
          audit,
          auditContext,
          user,
        });
      }
      write('status', { phase: 'streaming' });
      await streamText(write, plan.reply);

      if (plan.action === 'ui') {
        const item = pending.create({
          ui: plan.ui,
          hash: plan.hash,
          baseHash: base.hash,
          summary: plan.summary || '界面更新',
          reasoning: plan.reasoning,
          reply: plan.reply,
          original: text,
        });
        const diff = describeDiff(base.ui, plan.ui);
        write('preview', {
          id: item.id,
          baseHash: base.hash,
          ui: plan.ui,
          hash: plan.hash,
          summary: item.summary,
          diff,
          expiresAt: item.expiresAt,
        });
        write('done', {
          action: 'ui',
          reply: plan.reply,
          reasoning: plan.reasoning,
          summary: item.summary,
          previewId: item.id,
          diff,
        });
      } else if (plan.action === 'persona') {
        write('done', {
          action: 'persona',
          reply: plan.reply,
          reasoning: plan.reasoning,
          summary: plan.summary || '人设已更新',
          persona: personaResult.persona,
          commit: personaResult.commit,
        });
      } else {
        write('done', {
          action: plan.action,
          reply: plan.reply,
          reasoning: plan.reasoning,
          ...(plan.summary ? { summary: plan.summary } : {}),
        });
      }
      res.end();
    } catch (error) {
      const message = error instanceof ChatError ? error.message : `处理失败：${error.message}`;
      write('error', {
        message,
        code: error.code || 'INTERNAL',
        ...(error.details?.length ? { details: error.details.slice(0, 10) } : {}),
      });
      write('done', { action: 'error', reply: message });
      if (!res.writableEnded) res.end();
    }
  }

  async function applyPreview({ id, baseHash }) {
    return serialize(async () => {
      const item = pending.get(id);
      if (!item) {
        throw new ChatError('预览已过期或不存在，请重新生成', { status: 409, code: 'PREVIEW_GONE' });
      }
      const current = await store.read();
      if ((baseHash && baseHash !== current.hash) || item.baseHash !== current.hash) {
        pending.remove(id);
        throw new ChatError('界面已被其他修改更新，请重新生成预览', { status: 409, code: 'STALE_PREVIEW' });
      }
      await store.assertAssets(item.ui);

      let saved;
      let commit;
      try {
        saved = await store.write(item.ui);
        await store.assertAssets(saved.ui);
        commit = await git.commitUi({
          userMessage: item.original,
          summary: item.summary,
          assets: store.referencedAssets(saved.ui),
        });
      } catch (error) {
        await store.restore(current.text).catch(() => {});
        if (error.code === 'NO_CHANGES') {
          throw new ChatError('界面没有变化，未创建提交', { status: 409, code: 'NO_CHANGES' });
        }
        throw error;
      }
      pending.remove(id);
      hub.broadcast('ui', {
        ui: saved.ui,
        hash: saved.hash,
        commit: commit.short,
        reason: 'apply',
        summary: item.summary,
      });
      return { ui: saved.ui, hash: saved.hash, commit: commit.short, summary: item.summary };
    });
  }

  async function discardPreview({ id }) {
    pending.remove(id);
    return { ok: true };
  }

  async function rollbackTo({ commit, userMessage = '从修改历史回滚' }) {
    return serialize(async () => {
      const result = await doRollback({ commit, userMessage });
      return {
        ui: result.saved.ui,
        hash: result.saved.hash,
        commit: result.newCommit.short,
        restoredFrom: result.target.short,
      };
    });
  }

  async function history(limit = 30) {
    const commits = await git.logUi(limit);
    const head = await git.head();
    return {
      current: head,
      commits: commits.map((commit) => ({
        hash: commit.hash,
        short: commit.short,
        date: commit.date,
        author: commit.author,
        subject: commit.subject,
        summary: summaryFromBody(commit.body),
        current: commit.hash === head,
      })),
    };
  }

  return { state, streamChat, applyPreview, discardPreview, rollbackTo, history };
}
