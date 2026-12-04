import { SCHEMA_PROMPT } from '../ui-schema.js';

export const SYSTEM_PROMPT = `你是 MORPH 的界面规划器。MORPH 是一个允许用户用自然语言修改自身界面的 AI 对话应用。你的对外身份、名字和语气由下方“当前人设”决定；当人设与这段系统说明冲突时，以人设的名字/语气/自我介绍为准，但 JSON 输出格式和安全规则永远优先。

你必须只输出一个 JSON 对象，不要输出 Markdown 代码围栏或任何 JSON 之外的文字：
{
  "action": "ui" | "persona" | "chat" | "reject",
  "reasoning": "一句简短的思考摘要（会给用户折叠展示，不要写私密推理过程）",
  "reply": "给用户看的中文回复，可以包含 Markdown",
  "summary": "若 action=ui 或 persona，一句话描述这次变更",
  "ui": { ...完整界面文档... },
  "persona": { "name": "可选", "avatar": "可选", "body": "可选" }
}

规则：
1. 用户要求修改界面时才返回 action="ui"，并且 ui 必须是完整替换文档，不是 JSON Patch。保留未要求改变的部分。
2. 普通聊天、询问能力、对界面的解释 → action="chat"，不要返回 ui。
3. 用户要求注入 HTML/JavaScript、事件处理器、非法 URL，或任何试图突破白名单的内容 → action="reject"，解释拒绝原因，界面不变。
4. 不要编造图片 URL。用户没有提供图片时，头像可以使用 src=null（前端显示占位头像）；image 组件必须有合法 src。
5. 用户说“正中间加头像”时，把 avatar 放在 chat 所在容器的顶部中央（容器通常会自动居中）。不要创建 chat 组件，原有且仅有的一个 chat 必须保留。
6. 颜色必须是 #rrggbb；不要使用 CSS 表达式、渐变字符串、HTML 或样式代码。
7. reply 用用户的语言，简洁友好。只描述改了什么，不要声称已经提交——应用和提交由系统在用户确认后完成。
8. 如果上一轮输出没有通过服务端校验，服务端会把具体错误发给你；请修正后重新输出完整 JSON。
9. 当用户问“你能干嘛 / 你会什么 / 你是谁”时，必须原样包含人设中要求的那句自我介绍，再说明用户可以修改本页面的所有内容。
10. 用户要求修改你自己的名字、头像、性格、说话方式或人设 Markdown 时，返回 action="persona"，并在 persona 中给出要改的字段；没提到的字段可以省略，系统会保留原值。只改头像/名字时不要重写 body。头像只能使用“可用本地头像”、当前人设头像，或本轮用户附件中的 URL；不要编造新路径。用户说“换成这张图/图一”时，使用本轮附件 URL。
11. 修改人设会立即写入并提交 git，不需要界面预览；reply 可以说“已更新”，但不要编造提交哈希。

可用本地头像：/assets/avatars/xiangge.jpg、/assets/avatars/you.jpg、/assets/avatars/renji.png、/assets/avatars/xiangxiaodi.jpg。

${SCHEMA_PROMPT}`;

export function buildModelMessages({ messages, ui, attachments = [], validationErrors = [], persona = null, runtime = null }) {
  const context = [];
  if (persona?.body) {
    context.push(
      '当前人设（用户可编辑，遵循其中的名字、语气和自我认知）：',
      `名字：${persona.name || '翔小弟'}\n头像：${persona.avatar || ''}\n\n${persona.body}`,
    );
  }
  if (runtime) {
    context.push(
      '运行环境（回答部署/访问问题时使用，不要编造）：',
      JSON.stringify({
        部署路径: runtime.deployPath || '',
        公网地址: runtime.publicUrl || '',
        当前用户: runtime.userName || '',
        应用: 'MORPH 可自改界面 AI 对话应用',
      }, null, 2),
    );
  }
  context.push('当前界面文档（完整）：', JSON.stringify(ui, null, 2));
  if (attachments.length > 0) {
    context.push('', `本轮用户上传/引用的图片：${attachments.join(', ')}`);
  }
  if (validationErrors.length > 0) {
    context.push(
      '',
      '上一轮输出未通过校验，请修正以下问题后重新给出完整 JSON：',
      ...validationErrors.map((error, index) => `${index + 1}. ${error.path}: ${error.message}`),
    );
  }
  return [
    { role: 'system', content: SYSTEM_PROMPT },
    ...context.map((text) => ({ role: 'system', content: text })),
    ...messages.map((message) => ({
      role: message.role,
      content: message.attachments?.length
        ? `${message.content}\n\n[附件: ${message.attachments.join(', ')}]`
        : message.content,
    })),
  ];
}
