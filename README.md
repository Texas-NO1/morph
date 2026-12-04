# MORPH

一个会用自然语言修改自己界面的 AI 对话应用。

你只需要说：

> 在画面正中间加一个圆形头像

MORPH 会把它识别为界面修改指令，生成一份结构化的界面预览；确认后立即应用到所有打开的页面、持久化到 `ui.json`，并自动创建一个只包含界面配置和素材的 git commit。

![登录页](docs/screenshots/login.png)

![默认界面](docs/screenshots/home.png)

---

## 功能

- 流式对话、多轮上下文、Markdown 渲染、思考过程折叠。
- 简单密码登录，所有 `/api/*` 接口与会话历史都受保护。
- 界面由声明式 JSON 描述：布局容器、头像、图片、文字、按钮、卡片、背景、主题色。
- 白名单校验：未知组件/字段、任意 HTML、非法 URL、超限尺寸一律拒绝。
- 改动先预览，用户确认后应用；所有打开的页面通过 SSE 立即同步。
- 界面、上传素材、修改历史全部持久化；刷新或重启后保持。
- 每次成功应用自动 git commit，提交信息保留用户原话；回滚生成新 commit，不重写历史。
- 零 npm 依赖，单 Node 进程，纯文件存储，适合 1 GB 内存的小机器。

---

## 快速开始

要求：

- Node.js **20.11+**
- 一个已经 `git init` 的项目根目录（本仓库已包含 `.git`）
- 默认模型后端需要本机安装并登录 `qodercli`（`qodercli login`）；没有 Qoder 账号时可用 `MODEL_PROVIDER=mock` 离线运行

```bash
# 1. 可选：复制配置
copy .env.example .env        # Windows
# cp .env.example .env        # macOS / Linux

# 2. 确认 qodercli 可用（默认后端）
qodercli login
qodercli status

# 3. 启动（不需要 npm install）
node server.js
```

打开 <http://127.0.0.1:3000>。

如果没有设置 `APP_PASSWORD`，首次启动会随机生成一个密码，保存在 `data/password.txt`，并打印在启动日志里。`.env` 与 `data/` 都不会进入 git。

> Windows 上如果 `node` / `git` 不在 PATH，可以写绝对路径，例如：
>
> ```powershell
> $env:GIT_BIN='C:\Program Files\Git\cmd\git.exe'
> & 'C:\Program Files\nodejs\node.exe' server.js
> ```

---

## 配置

所有配置都可以写在 `.env`，或直接用环境变量覆盖。

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `APP_PASSWORD` | 自动生成 | 登录密码，6–200 字符 |
| `HOST` | `127.0.0.1` | 监听地址；默认只允许本机 |
| `PORT` | `3000` | 监听端口 |
| `SESSION_SECRET` | 自动生成 | 会话签名密钥，至少 32 字符 |
| `SESSION_TTL_HOURS` | `12` | 登录有效期 |
| `COOKIE_SECURE` | `0` | 设为 `1` 时 Cookie 带 `Secure`（需要 HTTPS） |
| `GIT_BIN` | `git` | git 可执行文件路径 |
| `MODEL_PROVIDER` | `qoder` | `qoder` / `mock` / `openai` / `cli` |
| `MODEL_TIMEOUT_MS` | `90000` | 普通模型调用超时 |
| `QODER_BIN` | 自动查找 | qodercli 可执行文件；找不到时自动尝试 QoderWork 内置路径 |
| `QODER_MODEL` | 账号默认 | 传给 qodercli 的模型名 |
| `QODER_TIMEOUT_MS` | `180000` | qodercli 单次调用超时 |
| `QODER_WORK_DIR` | `data/qoder` | qodercli 的临时工作目录 |
| `OPENAI_BASE_URL` | `http://127.0.0.1:11434/v1` | OpenAI-compatible 接口 |
| `OPENAI_API_KEY` | 空 | 远端接口密钥 |
| `OPENAI_MODEL` | `qwen2.5:7b` | 模型名 |
| `MODEL_CLI_COMMAND` | 空 | JSON 数组形式的本地命令 |

自动生成的密码写入 `data/password.txt`，会话密钥写入 `data/session-secret`。修改密码会使已有登录失效。

### 模型后端

**`qoder`（默认，本机 qodercli）**

```bash
qodercli login       # 首次使用
qodercli status      # 应显示 Username: ...
```

```bash
MODEL_PROVIDER=qoder
# QODER_BIN=C:\Users\you\AppData\Local\Programs\QoderWork\resources\bin\qodercli.exe
# QODER_MODEL=...    # 留空使用账号默认模型
```

服务端用 `spawn` 直接调用（不经过 shell）：

```text
qodercli -p -o stream-json --tools "" --session-id <uuid> -w data/qoder -- "<完整提示词>"
```

`--tools ""` 关闭文件/命令工具，模型只负责“提出界面 JSON”，无法读写仓库或执行命令；应用和 git 提交始终由 MORPH 服务端完成。每次请求都会携带当前完整界面与最近对话，不依赖 CLI 的会话持久化，因此多标签页/多轮上下文彼此隔离。超长上下文会自动落成临时附件，避免 Windows 命令行长度限制。

**`mock`（离线备用）**

内置一个确定性的中文意图引擎，不联网、不需要模型，覆盖验收场景：头像/图片/文字/按钮/卡片、深浅色、主题色、背景、圆角、字号、撤销、恢复默认。它适合本机无模型环境验收和演示，但不是通用大模型。设置 `MODEL_PROVIDER=mock` 启用。 

**`openai`（本地 Ollama / LM Studio / 远端兼容接口）**

```bash
MODEL_PROVIDER=openai
OPENAI_BASE_URL=http://127.0.0.1:11434/v1
OPENAI_MODEL=qwen2.5:7b
# OPENAI_API_KEY=...        # 远端服务才需要
```

只允许 `https://`，或本机 `http://127.0.0.1 / localhost / ::1`，避免把 API Key 发到明文远端。

**`cli`（任意本地命令）**

```bash
MODEL_PROVIDER=cli
MODEL_CLI_COMMAND=["ollama","run","qwen2.5:7b"]
```

命令通过 stdin 接收完整提示词，stdout 输出 JSON（可以包在 ```json 代码块里）。shell 不参与拼接。

无论使用哪种后端，模型输出都只被当作**不可信建议**，服务端会再次执行白名单校验；不合法时会把错误回传给模型重试一次，仍失败则拒绝并保持界面不变。

---

## 界面模型

`ui.json` 保存完整界面，而不是 diff：

```json
{
  "version": 1,
  "theme": {
    "mode": "light",
    "accent": "#4f46e5",
    "background": "#f5f6fb",
    "surface": "#ffffff",
    "text": "#171923",
    "muted": "#667085",
    "border": "#e4e7ec",
    "radius": 20,
    "fontScale": 1
  },
  "background": { "color": "#f5f6fb", "image": null, "overlay": 0.32, "blur": 0 },
  "layout": { "type": "center", "id": "root", "children": [] }
}
```

允许的节点：

| 类型 | 用途 |
| --- | --- |
| `center` `column` `row` `grid` | 布局容器 |
| `card` | 卡片容器 |
| `avatar` | 圆形/圆角头像，无图时显示占位字母 |
| `image` | 图片 |
| `text` | 标题、正文、说明、品牌字 |
| `button` | 仅支持内置动作：新对话、历史、退出 |
| `chat` | 系统聊天插槽，全界面必须且只能有一个 |

限制：

- 颜色只接受 `#rrggbb`。
- 尺寸、间距、圆角、字号都有上限。
- 图片只接受：本地上传的 `/assets/uploads/<sha256>.<png|jpg|webp|gif>`、`/assets/placeholder-avatar.svg`，或 `https://` 外链。
- 外链禁止 IP、localhost、账号密码、非 443 端口。
- 文本禁止 HTML；任何 `<script>`、事件处理器、`javascript:` URL 都会被直接拒绝。
- 未知字段、未知组件、重复 id、多个 chat 插槽都会被拒绝。

`ui.json` 损坏或引用了不存在的上传素材时，服务会拒绝启动/读取，而不是带着坏配置运行。

---

## Git 行为

启动时会检查项目根目录确实是 git 仓库的顶层。

- 应用一次界面修改后：
  - 只 `git add` `ui.json` 和它引用到的上传素材；
  - 提交主题为 `ui: <用户原话第一行>`；
  - 提交正文包含「用户原话」「变更摘要」，回滚时还包含「回滚到 <commit>」；
  - 不会提交 `.env`、`data/`、Cookie、日志、临时文件。
- 修改历史来自 `git log -- ui.json`，每条记录显示 commit、时间、主题、摘要。
- 回滚不是 `reset --hard`：它读取目标版本的 `ui.json`，写回，然后创建一个新的回滚 commit。历史只增不减。
- 如果工作区里的 `ui.json` 没有实际变化，则不会产生空提交。

初始提交为项目骨架；之后每次成功应用界面修改都会自然形成可审查的历史。

---

## 安全设计

- 密码使用 SHA-256 + `timingSafeEqual` 比较；登录失败有固定延迟与按 IP 限流（10 分钟 8 次）。
- 会话 Cookie：`HttpOnly`、`SameSite=Strict`、`Path=/`，HMAC 签名并绑定密码指纹；改密码即失效。
- 所有 `/api/*` 需要登录；所有写操作校验 `Origin` 与 `Host` 同源。
- CSP：`default-src 'self'; script-src 'self'; object-src 'none'; frame-ancestors 'none'`，禁止内联脚本和 iframe。
- 前端渲染界面时只用 `textContent` / `setAttribute`，从不把模型输出拼进 `innerHTML`。
- 上传只接受 PNG/JPEG/WebP/GIF，校验 magic bytes，最大 2 MB，文件名由内容 SHA-256 决定。
- SSE 只广播服务端已校验的界面对象。
- 默认只监听 `127.0.0.1`；如需公网访问，请放在 HTTPS 反向代理后并设置 `COOKIE_SECURE=1`。

---

## 目录结构

```text
morph/
├─ server.js              # 零依赖 HTTP 服务、路由、静态文件、SSE
├─ src/
│  ├─ chat.js             # 对话编排、预览/应用/回滚、SSE 输出
│  ├─ ui-schema.js        # 界面 JSON 白名单校验、diff、提示词 schema
│  ├─ ui-store.js         # ui.json 原子读写与素材校验
│  ├─ git.js              # git 调用、自动提交、历史与回滚
│  ├─ auth.js             # 密码、会话 Cookie、HMAC
│  ├─ security.js         # 注入检测
│  ├─ images.js           # magic bytes 与素材命名
│  ├─ pending.js          # 待确认预览（带 TTL）
│  ├─ sse.js              # 页面实时广播
│  └─ model/              # qoder / mock / openai-compatible / cli 适配器
├─ public/                # 无构建步骤的 HTML/CSS/JS
├─ test/                  # node:test 测试
├─ assets/uploads/        # 上传素材（git 跟踪被引用的文件）
├─ ui.json                # 当前界面
└─ data/                  # 密码、会话密钥、运行缓存（git 忽略）
```

前端没有打包步骤：`public/index.html` 直接加载 `app.js`，`app.js` 加载 `renderer.js` 和 `markdown.js`。

---

## API

所有接口都需要登录 Cookie。

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `POST` | `/api/login` | `{ password }`，成功设置 Cookie |
| `POST` | `/api/logout` | 清除 Cookie |
| `GET` | `/api/state` | 当前界面、hash、commit、模型信息 |
| `GET` | `/api/events` | SSE：`ui` 广播、心跳 |
| `POST` | `/api/chat` | SSE 流式对话；事件：`status` `meta` `token` `preview` `error` `done` |
| `POST` | `/api/ui/apply` | `{ previewId, baseHash }` 应用预览 |
| `POST` | `/api/ui/discard` | `{ previewId }` 放弃预览 |
| `GET` | `/api/history?limit=40` | 最近的界面提交 |
| `POST` | `/api/ui/rollback` | `{ commit }` 回滚并产生新 commit |
| `POST` | `/api/upload` | 原始图片二进制，返回 `{ url, sha256, bytes }` |
| `GET` | `/healthz` | 健康检查 |

---

## 测试

```bash
npm test
npm run check     # 语法检查 + 全部测试
```

覆盖：界面 schema、登录令牌、注入检测、Markdown 消毒、预览/应用/提交/广播、过期预览拒绝、qodercli stream-json 解析。

浏览器验收使用无头 Edge + CDP，脚本在 `data/`（已忽略，不属于交付物）。

---

## 验收路径

1. 登录。
2. 输入「在画面正中间加一个圆形头像」→ 出现预览 → 确认 → 头像立即出现 → `git log` 多一条 `ui: 在画面正中间加一个圆形头像` → 刷新后仍在。
3. 输入「背景换成深色」或「主题色改成蓝色」→ 生效并自动提交。
4. 打开右上角历史 → 可看到每次修改与摘要；点击「回滚到此版本」→ 生成一条新的回滚提交。
5. 输入「加一段 `<script>alert(1)</script>` 脚本」→ 被拒绝，界面不变，没有新提交。
6. 多轮对话、流式输出、Markdown、思考过程折叠均可用。

---

## 已知边界

- 默认 `qoder` 依赖本机 `qodercli` 已登录；没有 Qoder 账号时设置 `MODEL_PROVIDER=mock` 离线体验，或配置 `openai` / `cli` 后端。
- 预览只保存在内存中，默认 20 分钟过期；服务重启后未确认的预览失效。
- 单进程、单实例设计；多实例部署需要额外的共享存储与广播。
- 没有数据库；`ui.json` 是唯一界面真源。

---

## License

MIT
