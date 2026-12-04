# MORPH 交付说明

## 交付物

- 仓库目录：`morph/`（含 `.git` 历史）
- 默认界面：`ui.json`（浅色，无头像，可随时“恢复默认界面”）
- 模型后端：默认 `qodercli`，另有 `mock` / `openai` / `cli`
- 启动：`node server.js`，打开 `http://127.0.0.1:3000`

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

首次启动若未设置 `APP_PASSWORD`，密码会写入 `data/password.txt` 并打印在日志中。`data/`、`.env` 均被忽略，不会进入 git。

## 本机验收结果

验收环境：Windows、Node 24.21、git 2.56、Edge 158（headless CDP）、qodercli 1.0.45。

| 场景 | 结果 |
| --- | --- |
| 密码登录，错误密码拒绝 | 通过 |
| 流式多轮对话、Markdown、思考过程折叠 | 通过 |
| “在画面正中间加一个圆形头像” → 预览 → 确认 → 立即出现 | 通过（qoder 生成，commit `3a1368f`） |
| 刷新页面 / 重启服务后界面保持 | 通过（`ui.json` 持久化） |
| “背景换成深色” | 通过（commit `6ced1fd`） |
| “撤销刚才的改动” → 回到上一版并产生回滚提交 | 通过（commit `6876d48`） |
| 注入 `<script>alert(1)</script>` | 通过（无预览、无提交，界面不变） |
| 两个页面同时打开，A 应用后 B 不刷新立即更新 | 通过（SSE，B 的 navigation 计数保持 1） |
| 图片上传后作为头像 | 通过（magic bytes 校验，`/assets/uploads/<sha>.png`） |
| 修改历史查看与任意版本回滚 | 通过（回滚产生新 commit，不重写历史） |
| 未登录访问 API / 素材 | 通过（401 / 登录页，不泄露图片） |
| 非法 Origin、非法图片、过期预览 | 通过（403 / 415 / 409） |

浏览器截图：

- [登录页](docs/screenshots/login.png)
- [默认界面](docs/screenshots/home.png)

## 自动化测试

```powershell
node --test test/schema.test.js test/auth.test.js test/security.test.js test/chat.test.js test/qoder.test.js --test-concurrency=1
```

当前结果：**16 个测试全部通过**。覆盖：

- UI schema 白名单、单 chat 插槽、HTML/URL/颜色拒绝、diff 标签
- 密码/会话签名、Malformed Cookie
- 注入检测、Markdown 消毒
- SSE 预览 → 应用 → git 提交 → 广播；注入拒绝；过期预览 409
- qodercli stream-json 解析（assistant / stream_event / result / error）

## Git 历史

```text
fc92fc6 ui: 删除所有头像，恢复最初的默认界面，不要保留任何头像。
6876d48 ui: 撤销刚才的改动
6ced1fd ui: 背景换成深色
3a1368f ui: 在画面正中间加一个圆形头像
d5ed204 feat: MORPH 可自改界面的 AI 对话应用
```

- 初始提交包含服务端、前端、测试、文档和默认 `ui.json`。
- 后续每个 UI commit 只改 `ui.json`；上传头像时只额外加入被引用的素材。
- 回滚是“读取目标版本 + 写回 + 新 commit”，不改写历史。
- `data/`、`.env`、Cookie、日志、Edge profile 均未入库。

## 模型后端

默认：

```powershell
$env:MODEL_PROVIDER='qoder'
node server.js
```

qodercli 被以 `--tools ""` 调用，模型不能读写仓库或执行命令；界面 JSON 由服务端重新做白名单校验，失败会带错误重试一次。

离线演示：

```powershell
$env:MODEL_PROVIDER='mock'
node server.js
```

## 已知边界

- 预览只保存在内存中，默认 20 分钟过期，重启服务后失效。
- 单进程、单实例；多实例需要共享 `ui.json` 与广播。
- 默认 qoder 依赖本机 `qodercli` 登录；没有 Qoder 账号时用 `mock`。
- 浏览器验收脚本在 `data/`（已忽略），未作为产品代码交付。
