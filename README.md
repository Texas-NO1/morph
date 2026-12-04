# MORPH

一个住在网页里的 AI Agent。它首先是一个正常的对话 Agent：能聊天、答疑、写作、翻译、总结、分析、做计划；特别之处是，还能用自然语言修改自己所在的这个页面。

你只需要说：

> 在画面正中间加一个圆形头像

MORPH 会把它识别为界面修改指令，生成一份结构化的界面预览；确认后立即应用到所有打开的页面、持久化到 `ui.json`，并自动创建一个只包含界面配置和素材的 git commit。

底层默认由 **qodercli / 翔小弟** 提供对话与界面规划能力。

- GitHub：https://github.com/Texas-NO1/morph
- 在线演示：http://8-211-179-165.sslip.io（当前仅 HTTP）

![登录页](docs/screenshots/login.png)

![默认界面](docs/screenshots/home.png)

![翔小弟对话](docs/screenshots/chat.png)

![编辑人设，也可以直接在对话框改](docs/screenshots/persona.png)

---

## 功能

- 三类身份登录：**翔哥**（密码 `xiang`）、**you**（密码 `you`）、**人机**（默认密码 `123456`）。
- 登录页用下拉框选择身份，默认选中人机；三种身份都必须输入密码。
- 翔小弟人设：Markdown 人设文件、头像、名字，可在页面内编辑；每次调用 qodercli 都会注入人设与部署上下文。
- 流式对话、多轮上下文、Markdown 渲染、思考过程折叠。
- 界面由声明式 JSON 描述：布局容器、头像、图片、文字、按钮、卡片、背景、主题色。
- 白名单校验：未知组件/字段、任意 HTML、非法 URL、超限尺寸一律拒绝。
- 改动先预览，用户确认后应用；所有打开的页面通过 SSE 立即同步。
- 界面、上传素材、人设、修改历史全部持久化；刷新或重启后保持。
- 每次成功应用自动 git commit，提交信息保留用户原话；回滚生成新 commit，不重写历史。
- 全量审计日志：登录、对话、改界面、上传、回滚、失败请求都记录来源 IP 与 User-Agent，按大小自动轮转。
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

默认账号：

| 用户 | 密码 | 说明 |
| --- | --- | --- |
| 翔哥 | `xiang` | 管理员；可在 `.env` 用 `XIANG_PASSWORD` 修改 |
| you | `you` | 管理员；可在 `.env` 用 `YOU_PASSWORD` 修改 |
| 人机 | `123456` | 默认选中；可在 `.env` 用 `RENJI_PASSWORD` 修改 |

`.env` 与 `data/` 都不会进入 git。

> Windows 上如果 `node` / `git` 不在 PATH，可以写绝对路径，例如：
>
> ```powershell
> $env:GIT_BIN='C:\Program Files\Git\cmd\git.exe'
> & 'C:\Program Files\nodejs\node.exe' server.js
> ```

### 部署到 Linux 服务器

仓库内已带 `deploy/` 参考配置（systemd + nginx）。以 Ubuntu、`/opt/morph` 为例：

```bash
# 1. Node 22 + qodercli
sudo mkdir -p /opt/node
curl -fsSL https://nodejs.org/dist/v22.23.5/node-v22.23.5-linux-x64.tar.xz \
  | sudo tar -xJ --strip-components=1 -C /opt/node
curl -fsSL https://qoder.com/install | bash
qodercli login

# 2. 解压仓库到 /opt/morph 后写 .env
cd /opt/morph
cp .env.example .env
# 修改 SESSION_SECRET、XIANG_PASSWORD、YOU_PASSWORD、RENJI_PASSWORD
# 公网 HTTPS 时设置 COOKIE_SECURE=1、PUBLIC_URL=https://你的域名

# 3. systemd
sudo cp deploy/morph.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now morph

# 4. nginx
sudo cp deploy/nginx-morph.conf /etc/nginx/sites-available/morph
sudo ln -sf /etc/nginx/sites-available/morph /etc/nginx/sites-enabled/morph
sudo nginx -t && sudo systemctl reload nginx
```

`deploy/` 中的文件路径、端口、域名请按实际环境修改。

---

## 配置

所有配置都可以写在 `.env`，或直接用环境变量覆盖。

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `XIANG_PASSWORD` | `xiang` | 翔哥的密码（管理员） |
| `YOU_PASSWORD` | `you` | you 的密码（管理员） |
| `RENJI_PASSWORD` | `123456` | 人机的密码 |
| `HOST` | `127.0.0.1` | 监听地址；公网部署时放在 nginx 后面 |
| `PORT` | `3000` | 监听端口 |
| `SESSION_SECRET` | 自动生成 | 会话签名密钥，至少 32 字符 |
| `SESSION_TTL_HOURS` | `12` | 登录有效期 |
| `COOKIE_SECURE` | `0` | 公网 HTTPS 时设为 `1` |
| 审计日志 | `data/audit.log` | JSONL、自动轮转；管理员可用 `/api/audit` 查看 |
| `DEPLOY_PATH` | `/opt/morph` | 注入人设上下文的部署路径 |
| `PUBLIC_URL` | 空 | 公网地址，注入人设上下文 |
| `GIT_BIN` | `git` | git 可执行文件路径 |
| `MODEL_PROVIDER` | `qoder` | `qoder` / `mock` / `openai` / `cli` |
| `MODEL_TIMEOUT_MS` | `90000` | 普通模型调用超时 |
| `QODER_BIN` | 自动查找 | qodercli 可执行文件 |
| `QODER_MODEL` | 账号默认 | 传给 qodercli 的模型名 |
| `QODER_TIMEOUT_MS` | `180000` | qodercli 单次调用超时 |
| `QODER_WORK_DIR` | `data/qoder` | qodercli 的干净工作目录 |
| `OPENAI_BASE_URL` | `http://127.0.0.1:11434/v1` | OpenAI-compatible 接口 |
| `OPENAI_API_KEY` | 空 | 远端接口密钥 |
| `OPENAI_MODEL` | `qwen2.5:7b` | 模型名 |
| `MODEL_CLI_COMMAND` | 空 | JSON 数组形式的本地命令 |

会话密钥默认写入 `data/session-secret`；修改任意密码或密钥会让已有登录失效。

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

`--tools ""` 关闭内置文件/命令工具。MORPH 只解析 qodercli 的文本结果，把其中的 JSON 当作**不可信建议**，再用服务端白名单校验；CLI 的任何输出都不能直接改文件或提交 git。超长上下文会自动落成临时附件，避免 Windows 命令行长度限制。

**`mock`（离线备用）**

内置一个确定性的中文意图引擎，不联网、不需要模型，覆盖验收场景：头像/图片/文字/按钮/卡片、深浅色、主题色、背景、圆角、字号、撤销、恢复默认。适合本机无模型环境验收和演示，但不是通用大模型。设置 `MODEL_PROVIDER=mock` 启用。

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

不合法输出会把错误回传给模型重试一次，仍失败则拒绝并保持界面不变。

---

## 人设（翔小弟）

人设文件是 `persona/xiangxiaodi.md`，顶部 frontmatter 保存名字和头像：

```markdown
---
name: 翔小弟
avatar: /assets/avatars/xiangxiaodi.jpg
---

# 翔小弟
...
```

- 聊天页右上角的人设按钮可以修改名字、头像地址、人设 Markdown，保存后自动提交 git，并通过 SSE 推送到所有打开的页面。
- 也可以直接在对话框里说「把你头像换成 you 那张」「改名叫小翔」「人设改活泼一点」；模型返回 `action: "persona"` 的变更，服务端校验后立即保存并提交 git，再通过 SSE 同步所有页面。人设弹窗里也有提示。头像可选用内置头像、本地上传，或聊天中附带的图片。
- 每次调用 qodercli 都会把人设正文和运行环境（部署路径、公网地址、当前用户）注入提示词。
- 问「你能干嘛」时，人设要求原样回答：**我是翔小弟，一个智能agent，大肥鱼能干的活我都能干。** 然后说明聊天、写作、分析、规划、解释代码等普通 Agent 能力，改页面只是额外技能。

---

## 界面模型

`ui.json` 保存完整界面，而不是 diff：

```json
{
  "version": 1,
  "theme": {
    "mode": "light",
    "accent": "#0d9488",
    "background": "#f7fbf9",
    "surface": "#ffffff",
    "text": "#17332c",
    "muted": "#647a74",
    "border": "#dbeae4",
    "radius": 22,
    "fontScale": 1
  },
  "background": { "color": "#f7fbf9", "image": null, "overlay": 0.32, "blur": 0 },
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
- 图片只接受：本地上传的 `/assets/uploads/<sha256>.<png|jpg|webp|gif>`、内置头像 `/assets/avatars/<name>.<ext>`、`/assets/placeholder-avatar.svg`，或 `https://` 外链。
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
- 保存人设后：只提交 `persona/xiangxiaodi.md` 和本地头像，主题为 `persona: ...`。
- 回滚不是 `reset --hard`：读取目标版本的 `ui.json`，写回，然后创建一个新的回滚 commit。历史只增不减。
- 如果工作区里的 `ui.json` 没有实际变化，则不会产生空提交。

---

## 安全设计

- 密码使用 SHA-256 + `timingSafeEqual` 比较；登录失败有固定延迟与按真实来源 IP 限流（10 分钟 8 次）。
- 会话 Cookie：`HttpOnly`、`SameSite=Strict`、`Path=/`，HMAC 签名并绑定用户 + 密码指纹；改密码即失效。
- 所有身份（含人机）都必须输入密码；人机会话只能访问对话和界面预览，不能查看审计日志。
- 所有 `/api/*` 需要登录；所有写操作校验 `Origin` 与 `Host` 同源。
- 审计日志 `data/audit.log`（JSONL，5 MB × 4 自动轮转）：记录登录成功/失败/限流、退出、未授权访问、跨站拒绝、对话、应用/放弃/回滚界面、人设修改、上传、HTTP 状态、来源 IP、User-Agent 与耗时；不记录密码或 Cookie。管理员可 `GET /api/audit?limit=100` 查看。
- 反向代理后只信任来自回环地址的 `X-Forwarded-For` / `X-Real-IP`，直连客户端无法伪造来源 IP。
- CSP：`default-src 'self'; script-src 'self'; object-src 'none'; frame-ancestors 'none'`，禁止内联脚本和 iframe。
- 前端渲染界面时只用 `textContent` / `setAttribute`，从不把模型输出拼进 `innerHTML`。
- 上传只接受 PNG/JPEG/WebP/GIF，校验 magic bytes，最大 2 MB，文件名由内容 SHA-256 决定。
- SSE 只广播服务端已校验的界面对象。
- 默认只监听 `127.0.0.1`；公网部署请使用 HTTPS 反向代理并设置 `COOKIE_SECURE=1`。

---

## 目录结构

```text
morph/
├─ server.js              # 零依赖 HTTP 服务、路由、静态文件、SSE
├─ src/
│  ├─ chat.js             # 对话编排、预览/应用/回滚、SSE 输出
│  ├─ accounts.js         # 三类用户定义
│  ├─ auth.js             # 多用户密码、会话 Cookie、HMAC
│  ├─ audit.js            # JSONL 审计日志、来源 IP、轮转
│  ├─ persona.js          # 人设 Markdown 读写与校验
│  ├─ ui-schema.js        # 界面 JSON 白名单校验、diff、提示词 schema
│  ├─ ui-store.js         # ui.json 原子读写与素材校验
│  ├─ git.js              # git 调用、自动提交、历史与回滚
│  ├─ security.js         # 注入检测
│  ├─ images.js           # magic bytes 与素材命名
│  ├─ pending.js          # 待确认预览（带 TTL）
│  ├─ sse.js              # 页面实时广播
│  └─ model/              # qoder / mock / openai-compatible / cli 适配器
├─ public/                # 无构建步骤的 HTML/CSS/JS
├─ persona/               # 翔小弟人设 Markdown
├─ assets/avatars/        # 内置用户与翔小弟头像
├─ assets/uploads/        # 上传素材（git 跟踪被引用的文件）
├─ deploy/                # systemd + nginx 参考配置
├─ test/                  # node:test 测试
├─ ui.json                # 当前界面
└─ data/                  # 密钥、审计日志、运行缓存（git 忽略）
```

前端没有打包步骤：`public/index.html` 直接加载 `app.js`，`app.js` 加载 `renderer.js` 和 `markdown.js`。

---

## API

所有接口都需要登录 Cookie，`/api/login` 与 `/healthz` 除外。

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `POST` | `/api/login` | `{ username, password }`；三种身份都必须带密码 |
| `POST` | `/api/logout` | 清除 Cookie |
| `GET` | `/api/state` | 当前界面、用户、人设、部署信息 |
| `GET` | `/api/audit?limit=100` | 管理员读取最近的审计日志 |
| `GET` | `/api/events` | SSE：`ui`、`persona` 广播、心跳 |
| `POST` | `/api/chat` | SSE 流式对话；事件：`status` `meta` `token` `preview` `error` `done` |
| `POST` | `/api/ui/apply` | `{ previewId, baseHash }` 应用预览 |
| `POST` | `/api/ui/discard` | `{ previewId }` 放弃预览 |
| `GET` | `/api/history?limit=40` | 最近的界面提交 |
| `POST` | `/api/ui/rollback` | `{ commit }` 回滚并产生新 commit |
| `GET` | `/api/persona` | 读取人设 |
| `PUT` | `/api/persona` | 保存人设并提交 |
| `POST` | `/api/upload` | 原始图片二进制，返回 `{ url, sha256, bytes }` |
| `GET` | `/healthz` | 健康检查 |

---

## 测试

```bash
npm test
npm run check     # 语法检查 + 全部测试
```

覆盖：界面 schema、多用户登录令牌、人设读写、对话修改人设、审计日志与来源 IP、注入检测、Markdown 消毒、预览/应用/提交/广播、过期预览拒绝、qodercli stream-json 解析。共 25 个测试。

浏览器验收使用无头 Edge + CDP，脚本在 `data/`（已忽略，不属于交付物）。

---

## 验收路径

1. 在登录页下拉框选择「人机」，输入 `123456` 登录；也可以切换到「翔哥」/「you」并输入各自密码。
2. 输入「在画面正中间加一个圆形头像」→ 出现预览 → 确认 → 头像立即出现 → `git log` 多一条 `ui: 在画面正中间加一个圆形头像` → 刷新后仍在。
3. 输入「背景换成深色」或「主题色改成蓝色」→ 生效并自动提交。
4. 打开右上角历史 → 可看到每次修改与摘要；点击「回滚到此版本」→ 生成一条新的回滚提交。
5. 输入「加一段 `<script>alert(1)</script>` 脚本」→ 被拒绝，界面不变，没有新提交。
6. 打开人设按钮，修改名字/头像/人设并保存 → 页面立即更新，`git log` 多一条 `persona: ...`。
7. 直接在对话框里说「把你头像换成 you 那张」→ 头像和名字立即更新，所有打开的页面同步，`git log` 多一条 `persona: ...`。
8. 用翔哥登录后访问 `/api/audit?limit=20`，可看到登录、对话、界面操作及来源 IP。
9. 多轮对话、流式输出、Markdown、思考过程折叠均可用。

---

## 免费域名 / 公网访问

- **免费主机名**：`<ip-with-dashes>.sslip.io` / `nip.io` 可把一个公网 IP 映射成免费域名，例如 `8-211-179-165.sslip.io`。它不需要注册，但只是 DNS 映射。
- **HTTPS**：Let's Encrypt 可以给 sslip.io 域名签发证书；前提是云服务器安全组放行 80/443。
- **Cloudflare**：免费套餐提供 DNS、CDN、Tunnel；`*.pages.dev` 只适合静态站点，不适合这个 Node 服务。Cloudflare Tunnel 可以免公网 IP/端口暴露服务，但自定义域名仍需要自己拥有一个域名（域名本身通常要付费）。
- **localhost.run / Cloudflare Quick Tunnel**：可临时获得免费 HTTPS 地址，无需账号；缺点是地址会变化、免费线路可能限速。适合演示，不适合长期生产。

如果 443 被云防火墙挡住，可以先用 HTTP + 免费主机名做演示，或改用 Cloudflare Tunnel / localhost.run 提供 HTTPS。

---

## 已知边界

- 默认 `qoder` 依赖本机 `qodercli` 已登录；没有 Qoder 账号时设置 `MODEL_PROVIDER=mock` 离线体验，或配置 `openai` / `cli` 后端。
- 预览只保存在内存中，默认 20 分钟过期；服务重启后未确认的预览失效。
- 单进程、单实例设计；多实例部署需要额外的共享存储与广播。
- 没有数据库；`ui.json` 是唯一界面真源。
- 免费临时隧道地址会变化；长期部署建议自有域名 + HTTPS 反向代理。
- 审计日志保留 4 个 5 MB 文件（`audit.log` + `.1..3`），更早记录会轮转删除；没有内置可视化审计界面，管理员直接读 API 或 `data/audit.log`。

---

## License

MIT
