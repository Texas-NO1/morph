# MORPH 交付说明（v3）

## 交付物

- 本地仓库：`morph/`（含 `.git` 历史）
- 压缩包：`../morph-v3-delivery.zip`（包含 `.git`，不包含 `data/`、`.env`、Cookie）
- 默认界面：`ui.json`（清新浅色、青绿色主题、无头像）
- 模型后端：默认 `qodercli`，另有 `mock` / `openai` / `cli`
- 部署参考：`deploy/morph.service`、`deploy/nginx-morph.conf`

## 当前在线演示

- HTTP：<http://8-211-179-165.sslip.io>（免费主机名，直接解析到公网 IP）
- 备用：<http://8.211.179.165>
- 服务器：`jp`（阿里云 ECS，公网 IP `8.211.179.165`），应用目录 `/opt/morph`
- 进程：systemd `morph.service`，监听 `127.0.0.1:3000`；nginx 反向代理 80
- 账号：翔哥 / `xiang`，you / `you`，人机 / `123456`
- 登录：下拉框选择身份，默认人机；三种身份均需密码
- 审计：服务端写 `data/audit.log`（JSONL，自动轮转），记录来源 IP、UA、登录、对话、改界面、上传等；管理员可访问 `GET /api/audit?limit=100`

> 已为 `8-211-179-165.sslip.io` 签发 Let's Encrypt 证书，但云服务器安全组目前只放行 80，443 从公网访问会超时，因此演示地址使用 HTTP。放行 443 后重新启用 nginx 的 443 server 即可切换为 HTTPS。`sslip.io` 是免费的 DNS 映射，不是可注册的长期域名。

## 启动前检查

```powershell
qodercli status        # 需要已登录，显示 Username
node --version         # >= 20.11
git --version
```

如果 `node` / `git` 不在 PATH：

```powershell
$env:GIT_BIN='C:\Program Files\Git\cmd\git.exe'
& 'C:\Program Files\nodejs\node.exe' server.js
```

默认账号密码在 `.env` 中用 `XIANG_PASSWORD` / `YOU_PASSWORD` / `RENJI_PASSWORD` 修改，不要把 `.env` 提交到 git。

## 本机验收结果

验收环境：Windows、Node 24.21、git 2.56、Edge 158（headless CDP）、qodercli 1.0.45。

| 场景 | 结果 |
| --- | --- |
| 登录页下拉框选择身份，默认人机 | 通过（选项 renji/xiangge/you，头像与提示同步） |
| 三人密码登录（翔哥 / you / 人机） | 通过；人机初始密码 `123456`，错误密码 401 |
| 来源 IP 审计 | 通过（直连记录 `127.0.0.1`；模拟 nginx 转发记录 `203.0.113.88`） |
| 按 IP 登录限流 | 通过（同一来源第 9 次错误登录返回 429，审计记录 `retryAfter`） |
| 非管理员读取审计日志 | 通过（403） |
| 流式多轮对话、Markdown、思考过程折叠 | 通过 |
| “在画面正中间加一个圆形头像” → 预览 → 确认 → 立即出现 | 通过（预览/应用/自动提交链路） |
| 刷新页面 / 重启服务后界面保持 | 通过（`ui.json` 持久化） |
| “背景换成深色” / “主题色改成蓝色” | 通过（自动提交） |
| “撤销刚才的改动” → 回到上一版并产生回滚提交 | 通过 |
| 注入 `<script>alert(1)</script>` | 通过（无预览、无提交，界面不变） |
| 两个页面同时打开，A 应用后 B 不刷新立即更新 | 通过（SSE，B 的 navigation 计数保持 1） |
| 图片上传后作为头像 | 通过（magic bytes 校验，`/assets/uploads/<sha>.png`） |
| 修改人设名字/头像/Markdown 并保存 | 通过（commit `d860809` / `5b204ba`） |
| 直接在对话框说“把你头像换成 you 那张” | 通过（qoder 返回 `action:"persona"`，头像即时更新、SSE 同步、自动提交） |
| 未登录访问 API / 上传素材 | 通过（401 / 登录页，不泄露图片） |
| 非法 Origin、非法图片、过期预览 | 通过（403 / 415 / 409） |

jp 生产验收（qodercli 1.1.106）：

| 场景 | 结果 |
| --- | --- |
| 登录接口 / 状态接口 | 通过（翔哥身份、人设、后端模型 qoder） |
| 未登录页面不出现翔小弟 | 通过（只展示通用 Agent 介绍与三个登录身份） |
| 登录后展示翔小弟名字 / 头像 | 通过（`MORPH · 翔小弟`、头像、对话署名） |
| 界面隐藏模型名 | 通过（状态显示“在线”，页面无 `qoder` / `qodercli` 字样） |
| 普通 Agent 问题 | 通过（能说明聊天、写作、分析、规划、解释代码等能力） |
| 公网登录页 / 下拉默认人机 / 新标题 | 通过（HTTPS 隧道下 Edge CDP，无 console 异常） |
| 人机 / `123456` 公网登录 | 通过（用户 人机，非管理员） |
| 翔哥管理员读取审计 | 通过，记录真实公网 IP `117.147.56.40` |
| “你能干嘛？” | 通过，原样返回“我是翔小弟，一个智能agent，大肥鱼能干的活我都能干。” |
| “这个网页部署在哪个路径？” | 通过，qoder 从 runtime 回答 `/opt/morph` |
| “在画面正中间加一个圆形头像” → 预览 → 应用 | 通过，commit `1fddf79`，只改 `ui.json` |
| git 自动提交 / 工作区 | 通过，提交信息保留用户原话 |

截图：

- [登录页](docs/screenshots/login.png)
- [默认界面](docs/screenshots/home.png)
- [翔小弟对话](docs/screenshots/chat.png)

## 自动化测试

```powershell
node --test test/schema.test.js test/auth.test.js test/security.test.js test/chat.test.js test/persona.test.js test/persona-chat.test.js test/qoder.test.js test/audit.test.js --test-concurrency=1
```

当前结果：**25 个测试全部通过**。覆盖：

- UI schema 白名单、单 chat 插槽、HTML/URL/颜色拒绝、diff 标签
- 多用户密码/会话签名、Cookie、管理员标记、Malformed Cookie
- 人设 Markdown 解析、校验、原子保存；对话框 `action:"persona"` 保存、提交、SSE 广播与非法头像拒绝
- 审计日志 JSONL、轮转、来源 IP 信任边界
- 注入检测、Markdown 消毒
- SSE 预览 → 应用 → git 提交 → 广播；注入拒绝；过期预览 409
- qodercli stream-json 解析（assistant / stream_event / result / error）

## Git 历史（本地）

```text
6ab4588 feat: 支持对话修改人设、头像与名字
43e7a0c docs: 更新 v4 通用 Agent 文案与验收说明
3937c91 feat: 登录前隐藏人设，首页改为通用 Agent 介绍，界面隐藏模型名
5cca20a docs: 更新 v3 清新界面截图与交付说明
019f1bc feat: 清新界面、登录下拉、人机密码与来源 IP 审计
8473c3d docs: 更新交付包文件名
ba9c463 docs: 修正 HTTPS 部署说明
f95f9d4 fix: 登录页脚本就绪标记，更新生产验收截图
e9ac86e docs: 更新 jp 在线演示地址与 nginx 配置
02312b1 feat: 多用户、翔小弟人设与服务器部署
dde313b docs: 补充交付说明与最终界面截图
```

- 每个 UI commit 只改 `ui.json`；上传头像时只额外加入被引用的素材。
- 回滚是“读取目标版本 + 写回 + 新 commit”，不改写历史。
- `data/`、`.env`、Cookie、日志、Edge profile 均未入库。
- jp 上的 `/opt/morph` 是部署副本，v4.1 部署提交为 `1803f8e`；本地仓库历史以上表为准。
- GitHub 公开仓库：`https://github.com/Texas-NO1/morph`，`main` 分支与 jp 生产历史一致。

## 免费域名 / Cloudflare 结论

- **免费主机名**：`sslip.io` / `nip.io` 可以把公网 IP 变成免费域名，例如 `8-211-179-165.sslip.io`；它只是 DNS 映射，不需要注册。
- **HTTPS**：Let's Encrypt 已给该域名签好证书，但云服务器安全组没有放行 443，公网访问会超时；当前 nginx 仅启用 80。放行 443 后恢复 443 server 配置即可直接使用 `https://8-211-179-165.sslip.io`。
- **Cloudflare**：免费套餐的 DNS/CDN/Tunnel 都可用，但自定义域名需要自己拥有一个域名（域名本身要付费）；`*.pages.dev` 只适合静态站，不适合这个 Node 服务。
- **localhost.run / Cloudflare Quick Tunnel**：无需账号即可获得临时 HTTPS 地址，适合演示；地址会变化，免费线路可能限速。
- 结论：**能免费拿到临时 HTTPS 网址；想要稳定、可记忆的域名，建议买一个便宜域名（约 $10/年）接到 Cloudflare，再配 Tunnel 或放行 443。**

## 已知边界

- 预览只保存在内存中，默认 20 分钟过期，重启服务后失效。
- 单进程、单实例；多实例需要共享 `ui.json` 与广播。
- 默认 qoder 依赖本机 `qodercli` 登录；没有 Qoder 账号时用 `mock`。
- 免费临时隧道地址会变化；长期部署建议自有域名 + HTTPS。
- 审计日志最多保留 4 个 5 MB 文件（`audit.log` + `.1..3`），更早记录会轮转删除。
- 浏览器验收脚本在 `data/`（已忽略），未作为产品代码交付。
