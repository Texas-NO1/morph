export class ModelError extends Error {
  constructor(message, { code = 'MODEL_ERROR', status = 0, detail = '' } = {}) {
    super(message);
    this.name = 'ModelError';
    this.code = code;
    this.status = status;
    this.detail = detail;
  }
}

export function normalizePlan(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new ModelError('模型输出不是 JSON 对象', { code: 'BAD_MODEL_OUTPUT' });
  }
  const actionAliases = {
    apply_ui: 'ui',
    update_ui: 'ui',
    none: 'chat',
    text: 'chat',
    refuse: 'reject',
    edit_persona: 'persona',
    update_persona: 'persona',
    persona_update: 'persona',
  };
  const action = actionAliases[value.action] || value.action;
  if (!['ui', 'persona', 'chat', 'reject'].includes(action)) {
    throw new ModelError(`模型返回了未知 action：${String(value.action)}`, { code: 'BAD_MODEL_OUTPUT' });
  }
  const reply = typeof value.reply === 'string' ? value.reply.trim() : '';
  if (!reply) throw new ModelError('模型没有返回 reply', { code: 'BAD_MODEL_OUTPUT' });
  if (reply.length > 12_000) throw new ModelError('模型回复过长', { code: 'BAD_MODEL_OUTPUT' });
  const reasoning = typeof value.reasoning === 'string' ? value.reasoning.trim().slice(0, 4000) : '';
  const summary = typeof value.summary === 'string' ? value.summary.trim().slice(0, 300) : '';
  if (action === 'ui' && !value.ui) {
    throw new ModelError('模型声明修改界面却没有返回 ui', { code: 'BAD_MODEL_OUTPUT' });
  }
  let persona;
  if (action === 'persona') {
    if (!value.persona || typeof value.persona !== 'object' || Array.isArray(value.persona)) {
      throw new ModelError('模型声明修改人设却没有返回 persona', { code: 'BAD_MODEL_OUTPUT' });
    }
    const fields = {};
    for (const key of ['name', 'avatar', 'body']) {
      if (typeof value.persona[key] === 'string') fields[key] = value.persona[key];
    }
    if (Object.keys(fields).length === 0) {
      throw new ModelError('persona 至少需要 name、avatar、body 其中一项', { code: 'BAD_MODEL_OUTPUT' });
    }
    persona = fields;
  }
  return {
    action,
    reply,
    reasoning,
    summary,
    ...(action === 'ui' ? { ui: value.ui } : {}),
    ...(action === 'persona' ? { persona } : {}),
  };
}

export function extractJson(text) {
  if (typeof text !== 'string') throw new ModelError('模型输出为空', { code: 'BAD_MODEL_OUTPUT' });
  let body = text.trim();
  const fence = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(body);
  if (fence) body = fence[1].trim();
  try {
    return JSON.parse(body);
  } catch {
    const start = body.indexOf('{');
    const end = body.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(body.slice(start, end + 1));
      } catch { /* fall through */ }
    }
    throw new ModelError('模型输出不是合法 JSON', {
      code: 'BAD_MODEL_OUTPUT',
      detail: body.slice(0, 500),
    });
  }
}
