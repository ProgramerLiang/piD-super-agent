# Superagent Orchestrator

**把活派给独立的 worker 会话，派完就结束本轮，结果自己回到会话里。**

[![version](https://img.shields.io/github/v/tag/ProgramerLiang/piD-super-agent?label=version)](https://github.com/ProgramerLiang/piD-super-agent/tags)
[![license](https://img.shields.io/github/license/ProgramerLiang/piD-super-agent)](./LICENSE)
[![plugin id](https://img.shields.io/badge/plugin%20id-corripo.superagent--orchestrator-blueviolet)](https://plugins.aiuo.net/plugins/corripo.superagent-orchestrator)
[![PI-Desktop](https://img.shields.io/badge/PI--Desktop-%3E%3D0.14.7-6f42c1)](https://github.com/ProgramerLiang/piD-super-agent)

PI-Desktop 插件 · id `corripo.superagent-orchestrator` · 版本 `0.2.5` · MIT（见 [LICENSE](./LICENSE)）· 需要 PI-Desktop `>= 0.14.7`（含 Session Collaboration 操作）

---

## 立即安装

> **在 PI-Desktop 插件中心安装**
>
> **<https://plugins.aiuo.net/plugins/corripo.superagent-orchestrator>**
>
> 打开发布页安装，按提示批准 6 项权限（见[第 8 节](#8-权限说明)）。插件中心展示的版本来自 GitHub Release，本仓库 `manifest.json` 的 `version` 与发布标签同步。插件在启动时加载（`activationEvents: ["onStartup"]`），装完即用，没有其他配置项。

其他安装方式（源码加载、自己打包 `.piplug`）见[第 2 节](#2-安装)。

## 目录

- [1. 它解决什么问题](#1-它解决什么问题)
- [2. 安装](#2-安装)
- [3. 快速开始](#3-快速开始)
- [4. 动作总览](#4-动作总览)
- [5. 核心机制](#5-核心机制)
  - [5.1 默认异步](#51-默认异步)
  - [5.2 打断式指令与中途上报](#52-打断式指令与中途上报)
  - [5.3 状态契约](#53-状态契约)
  - [5.4 结果卡](#54-结果卡)
  - [5.5 `spawn` 与 `spawnIn`](#55-spawn-与-spawnin)
  - [5.6 `setModel` 换模型](#56-setmodel-换模型)
  - [5.7 模式（mode）与 `workerMode`](#57-模式mode与-workermode)
  - [5.8 编排者工作区与 `bootstrap`](#58-编排者工作区与-bootstrap)
  - [5.9 出错时先看这几条](#59-出错时先看这几条)
- [6. Workers 视图](#6-workers-视图)
- [7. 已知限制](#7-已知限制)
- [8. 权限说明](#8-权限说明)
- [9. 开发与测试](#9-开发与测试)
- [10. 来源与版权](#10-来源与版权)
- [11. 社区](#11-社区)

---

## 1. 它解决什么问题

| 你得到 | 说明 |
| --- | --- |
| 一个 `SessionTask` 工具 | 15 个 action：`spawnIn` / `spawn` / `send` / `notify` / `setModel` / `supervise` / `status` / `workers` / `wait` / `result` / `accept` / `cancel` / `list` / `models` / `bootstrap` |
| 一个 **Workers** 视图 | 右工作面板里列出这个插件开过的所有 worker：标题、状态、最近活动、项目路径、结果摘要，点一行直接跳到那个会话 |
| 结果卡 | worker 回合结束时，把结果写回调用会话，并把 worker 自己的 `state` / `human_action` 顶到卡片上 |

主 agent 亲自干活会出三种毛病，这个插件逐个对着治：

| 痛点 | 具体表现 | 本插件的做法 |
| --- | --- | --- |
| **越级执行** | 说好「派出去」，主 agent 自己 `Bash` 去翻 worker 的日志、下载进度、内部状态，最后活全自己干了 | 工具描述把 `ORCHESTRATE, DO NOT EXECUTE` 写进模型读到的第一段：确认项目路径 → 写自包含的 brief → 派出去 → 审阅与整合报告 |
| **轮询浪费上下文** | `while` 循环里反复 `status` / `wait`，每一轮都把状态塞回上下文 | 默认异步：`notifyOnCompletion` 默认 `true`，宿主在 worker 回合结束时把结果写回调用会话；派完就结束本轮 |
| **「做完了」和「要你决定」分不开** | 回一段自由文本，读的人不知道能不能收工 | 状态契约：worker 报告末尾写 `state:` 与 `human_action:`，卡片据此渲染；`blocked` 的卡片第二行直接写「需要你决定：…」 |

结果不会丢：即使所有卡片通道都被拒，结果仍然记在 worker 行上，Workers 视图里读得到。

---

## 2. 安装

### 2.1 插件中心（推荐）

**<https://plugins.aiuo.net/plugins/corripo.superagent-orchestrator>**

1. 打开发布页，按页面上的安装入口安装；
2. PI-Desktop 会提示批准 6 项权限（[第 8 节](#8-权限说明)），逐项确认；
3. 装完即可用：插件注册 `SessionTask` 工具与 **Workers** 视图，没有其他配置项。

### 2.2 从源码加载（开发用）

1. `git clone https://github.com/ProgramerLiang/piD-super-agent`
2. PI-Desktop → **Plugins** → **Load development plugin** → 选**仓库根目录**（就是含 `manifest.json` 的那一层，不是 `views/`，也不是上一级）
3. 在 Plugins 页批准 6 项权限（见[第 8 节](#8-权限说明)）。热重载不会自动扩权，改权限必须重新加载。

### 2.3 打包成 `.piplug` 安装

先用 **PluginCheck** 校验，再用 **PluginPack** 打包，最后 **Install plugin package** 安装。

`.piplug` 是 store-only（不压缩）zip，用 `zip`/`tar` 手工打的包会被安装器拒绝；本仓库的 `.gitignore` 已排除 `*.piplug`，不要把产物提交进 git。

---

## 3. 快速开始

不需要关键词。工具描述里写清了触发条件：用户说「开个子会话去…」「并行做这两件事」「在另一个项目里跑测试」「子会话跑完了吗」，都算。

**派一个只读任务（默认异步，派完就结束本轮）**

```jsonc
{
  "action": "spawn",
  "title": "审查 auth",
  "task": "只读审查 src/auth 下的鉴权路径，不要修改任何文件。列出你实际检查过的文件与每个风险点的位置。\n\n报告最后必须写两行：\nstate: ready | blocked | failed\nhuman_action: none | <要人做的那一件具体的事>"
}
```

回执是交付凭据，不是结果：

```jsonc
{ "action": "spawn", "sessionId": "9f31…", "messageId": "m_7c2…", "status": "queued",
  "accepted": true, "requestedModel": "provider/model-id", "modelSelection": "delegation" }
```

**结果怎么回来**：worker 回合结束时，宿主把完成通知投回本会话，插件同时写一张结果卡（见 [5.4](#54-结果卡)）。**不要**在这中间 `wait` 或 `status` 轮询。

**在指定项目里派活**

```jsonc
{
  "action": "spawnIn",
  "projectPath": "/home/crp/other-repo",
  "title": "修构建",
  "task": "…（同样是自包含的 brief + 状态契约）"
}
```

**人问「现在什么状态」时才读**

```jsonc
{ "action": "workers" }                                        // 缓存行 + 实时状态
{ "action": "result", "sessionId": "9f31…" }                     // 一次交付的确切状态与报告
{ "action": "wait", "sessionIds": ["9f31…"], "timeoutMs": 30000 } // 显式阻塞，默认 25 s
```

---

## 4. 动作总览

工具在模型侧的名字是 `plugin_corripo_superagent_orchestrator_SessionTask`（宿主强制前缀 `plugin_<id_safe>_<tool>`）。

| action | 作用 | 关键参数 |
| --- | --- | --- |
| `spawn` | 走 `session/collaboration/spawn`，worker 落在**调用者自己的项目**里 | 必填 `task`（≤65536）；可选 `title`（≤80）`model` `notifyOnCompletion` `idempotencyKey` |
| `spawnIn` | 走 `session/create` + `session/collaboration/send`，worker 落在 `projectPath` 指定的项目 | 必填 `task`；可选 `projectPath` `title` `model` `notifyOnCompletion` `idempotencyKey` `workerMode`（opt-in，缺省不绑 mode，详见 [5.7](#57-模式mode与-workermode)）；没有 `projectPath` 退化为 `spawn` |
| `send` | 向已有会话投递一轮；默认**先投递，再打断旧轮次**，沿用该会话**已有的模型与上下文** | 必填 `sessionId` + `message`；可选 `kind`（`task`/`message`）`notifyOnCompletion` `idempotencyKey` `interrupt`（默认 `true`，设 `false` 退回排队）；传 `model` 报 `INVALID_ARGUMENT` |
| `notify` | worker 中途向派生它的父会话上报进度/提问/受阻，**不结束也不打断自己的回合** | 必填 `text`；可选 `kind`（`progress`/`question`/`blocked`）`sessionId`；同一 worker+kind 默认最少间隔 5000 ms（插件设置 `notifyMinIntervalMs` 可调） |
| `setModel` | 给**本插件已跟踪、当前空闲**的 worker 切换 provider/model，保留项目与会话上下文 | 必填 `sessionId` + `model`（key/别名）或 `providerId`+`modelId` 成对；可选 `thinkingLevel`；详见 [5.6](#56-setmodel-换模型) |
| `supervise` | 一次向最多 **4** 个会话并行投递同一条消息 | 必填 `sessionIds`（≤4）+ `message`；可选 `notifyOnCompletion`；不接受 `idempotencyKey`；逐个回执，失败进 `failures` |
| `status` | 读宿主实时状态 | 可选 `sessionIds`（≤16）；不传时读本插件记录 |
| `workers` | 本插件 worker 行（缓存 + 实时状态） | 可选 `refresh`（默认 `true`；`false` 只读缓存，零宿主调用） |
| `wait` | 显式阻塞等待一次交付结算 | 必填 `sessionIds`；可选 `messageId` `turnId` `timeoutMs`（默认 25000，上限 45000，轮询 1 s；超时返回 `timedOut: true` 而不抛错） |
| `result` | 读**一次交付**的状态与最终报告 | 必填 `sessionId`；可选 `messageId` `turnId` |
| `accept` | 给一次**已完成且报告非空**的交付打审阅标记 | 必填 `sessionId` 或 `sessionIds`；可选 `messageId` `turnId` `note`（≤4096 字符）；不满足条件报 `WORKER_NOT_READY` |
| `cancel` | 取消协作工作，**不删除会话** | 必填 `sessionId`；可选 `messageId` |
| `list` | 宿主会话目录（≤100 条）+ 本插件 worker 的实时状态 | 无 |
| `models` | 已配置模型清单 + `automaticCandidates`（允许自动委派的）+ `defaultModel` | 无 |
| `bootstrap` | 幂等引导「主 agent 编排会话」：写编排者工作区的 `.pi/APPEND_SYSTEM.md`，复用或新建 `agent` 模式会话并聚焦；详见 [5.8](#58-编排者工作区与-bootstrap) | 可选 `orchestrationDir`（绝对路径，默认 `~/orchestration`）`title`（≤80）`open`（默认 `true`，`false` 则只建不聚焦） |

`sessionId` 有兼容别名 `workerId`，`sessionIds` 有别名 `workerIds`；两者同时给出且不一致会报错，不会二选一。

---

## 5. 核心机制

### 5.1 默认异步

`notifyOnCompletion` 默认 `true` —— 这是本 fork 相对上游的行为改动（见[第 10 节](#10-来源与版权)）。

```js
// actions.js
const DEFAULT_NOTIFY_ON_COMPLETION = true;
```

```jsonc
// 默认：派完就结束本轮，结果自己回来
{ "action": "spawn", "task": "只读审查 src/auth，输出风险清单", "title": "审查 auth" }

// 只有当你决定留在同一轮里自己读结果时，才显式关掉
{ "action": "spawn", "task": "...", "notifyOnCompletion": false }
```

`notifyOnCompletion: true` 时，worker 回合结束由**宿主**把完成通知投回调用会话（协作消息，`sourceSessionId` → `targetSessionId`，`completion` 类型只有宿主能生成）。插件自己另有一条独立通道：`session:turnEnded` 事件 → 读回交付 → 生成结果卡（见 5.3）。

两条通道互不依赖，所以「宿主没投通知」不会让结果消失，反过来也一样。

### 5.2 打断式指令与中途上报

`send` 的 `interrupt` 默认 `true`：发给正在运行的 worker 时，新指令不再排到它那轮结束之后。实现顺序是固定的：

1. 先用**新的** `idempotencyKey` 投递新指令，记下返回的 `messageId`；
2. 只针对投递前观察到的**旧轮**调用 `agent/abort`（带旧 `turnId`）；宿主只在那个 turn 仍是活跃轮时才执行，晚到的调用拿到 `{aborted:false}` 就停手；`agent/abort` 不可用时降级为带**旧 messageId** 的 `session/collaboration/cancel`；
3. 回查新消息的 `status` 与 `turn_id`（200 ms × 至多 10 次）。若新消息被撤回（`cancelled`），用**新的幂等键**重投，最多 3 次；
4. 返回 `{delivered, interrupted, messageId, turnId, attempts, withdrawnRetried}`。三次都被撤回时 `delivered:false` + `reason:"withdrawn"`，不会报一个假的「已发送」。

**为什么先投递后打断：** 在模型回复任何内容之前取消，宿主会撤回那一轮的消息；如果先 `cancel` 再 `send`，刚发的指令本身可能被一起撤回。先落一条独立的消息行，再只点名旧 turn/旧 message，任何一步都没有指向新消息的 id；回查与重投则兜住宿主仍然撤回新消息的竞态。**这里从不调用不带 `messageId` 的 `cancel`** —— 它会把所有排队消息一起取消，正好包括刚投递的指令。

`interrupt:false` 恢复旧行为：消息进宿主队列，等当前轮结束才被读到。

worker 侧的 `notify` 走反方向的普通协作消息：目标由 worker 的委派来源自动反查（本插件记录优先，宿主 provenance 兜底，也可显式 `sessionId` 指定）。正文带 `[worker-report:<kind>]` 标记，并明确写「不是任务完成回执；它此刻仍在运行」；`notifyOnCompletion:false`，所以不会生成完成回调。调用返回后 worker 的当前轮**继续运行**。主会话收到的是一条普通 incoming 消息，与 `completion` 类型的完成通知和结果卡分开。同一 worker 同一 `kind` 在最小间隔（默认 5000 ms，插件设置 `notifyMinIntervalMs` 可调，上限 600000）内重复调用会返回 `throttled:true` + `retryAfterMs`，不再投递。

### 5.3 状态契约

派任务时要求 worker 在报告末尾写两行：

```text
state: ready | blocked | failed
human_action: none | <要人做的那一件具体的事>
```

解析在 `cards.js`，规则是「宽进严出」：

| 情况 | 结果 |
| --- | --- |
| `**State:** blocked`、`state：blocked`（全角冒号）、`- state: READY` | 都认（容忍 markdown 强调、列表符号、大小写、全角冒号） |
| `state:` 后面是契约外的词（如 `state: partial`） | **整个契约作废**，回落为普通自由文本卡片，不猜 |
| 只写了 `state` 没写 `human_action` | `blocked` 仍然是 `blocked`，卡片问「需要你决定」但不编造具体事项 |
| 完全没写 | 回落为普通卡片，结果照样显示 |

`ready` 不是自我认证：worker 必须在报告里点名自己验证了什么。`blocked` 的 worker 必须点名缺什么。

### 5.4 结果卡

**`blocked` —— 第二行就是「需要你决定什么」**

```text
【子会话完成 · 需要你决定】修构建
需要你决定：批准在 CI 上重跑一次 e2e
npm run build 通过；e2e 需要生产密钥，我没有。
项目：/home/crp/proj
sessionId: 0a2f...
```

**`ready` —— 保持紧凑形状**

```text
【子会话完成 · ready】审查 auth
审查 12 个文件，未发现越权路径；建议补一个 401 用例。
项目：/home/crp/proj
sessionId: 9f31...
```

卡片投递按顺序试，第一个成功的通道生效：

| 顺序 | 宿主 API | 需要授权 | 你会看到 |
| --- | --- | --- | --- |
| 1 | `session.appendMessage` | `session.update.all` | 调用会话里一条真正的 assistant 消息（本插件已声明该权限） |
| 2 | `composer.suggest` | `composer.suggest` | Composer 上方一行可忽略提示，120 s 过期 |
| 3 | `ui.showToast` | 无 | 应用内 toast |

「被拒」分两类：`PERMISSION_DENIED` / `UNSUPPORTED` / `CONFIRMATION_REQUIRED` 会被记住并在本进程内永久跳过（一次失败，不是每轮失败）；`NOT_FOUND`、超时等视为暂时性，下次还会再试。

同一个 `turnId` 只出一张卡（`cardedTurns` 去重，每个 worker 记 8 个）。**`cancelled` 的回合不写卡片**，只更新行。**未结算的交付不写卡片**：`queued` / `running`、缺 `ready` 标记、读到别的会话的交付、读取失败——都只更新行，绝不把没跑完的东西当成「完成报告」播报。

### 5.5 `spawn` 与 `spawnIn`

| | `spawn` | `spawnIn` |
| --- | --- | --- |
| 宿主操作 | `session/collaboration/spawn` | `session/create` + `session/collaboration/send` |
| worker 落在哪 | 调用者自己的项目 | `projectPath` 指定的项目 |
| 为什么这么做 | 一步到位 | `session/collaboration/spawn` **会丢掉 `projectPath`**，所以必须先建会话再投递 |
| 失败时 | 直接报错 | `SPAWN_IN_FAILED`（建会话失败，**绝不**回落到调用者项目）/ `DELIVERY_FAILED`（会话建了但任务没投递上，行标为 `failed` 并写明原因，可用 `send` 重试） |

不会静默在错误的 checkout 里跑活——这是 `spawnIn` 存在的全部理由。`projectPath` 只决定 worker 绑到哪个**已存在**的项目，插件**不创建 git worktree、也不隔离工作目录**（见[第 7 节](#7-已知限制)）。

### 5.6 `setModel` 换模型

`setModel` 给**本插件已跟踪**的 worker 会话切换 provider/model，保留该会话的项目绑定与上下文。它不打断任何轮次，不重发任务，也不改已经发出的消息；切换成功后，**下一条 `send` 的任务**才使用新模型。

```jsonc
// 用模型 key/别名
{ "action": "setModel", "sessionId": "9f31…", "model": "provider/model-id" }

// 或显式成对指定；可选 thinkingLevel（必须在该模型支持列表里）
{ "action": "setModel", "sessionId": "9f31…", "providerId": "provider", "modelId": "model-id", "thinkingLevel": "low" }
```

行为与边界：

- **前置条件**：目标会话必须空闲（没有 running turn）。忙碌时返回 `SESSION_BUSY: Cannot switch model while the worker has a running turn`，此时应先等它那轮结束；要立即停下旧轮，用 `send` 的 `interrupt:true`，但不要把“打断”和“改模型”串成自动动作。
- **宿主确认**：底层走 `session/configure`，宿主把它标记为 **dangerous**。插件调用时带 `confirm:true`，但宿主仍会弹自己的原生「Allow once / Deny」对话框，必须真人点确认；点 Deny 或关闭对话框都会返回 `PERMISSION_DENIED`，任何状态都不会改变。
- **目标校验**：`model` 按 `models` action 的同一份已配置模型清单解析；显式 `providerId`+`modelId` 也必须命中 ready 配置。未配置或不匹配返回 `MODEL_NOT_FOUND`；参数不全返回 `INVALID_ARGUMENT`。
- **失败模式**：非本插件跟踪的会话返回 `WORKER_NOT_FOUND`；busy 返回 `SESSION_BUSY`。configure 调用返回后会再读一次宿主状态，只有 `providerId`/`modelId`（以及传了的 `thinkingLevel`）都与请求一致，才返回 `verified:true`；不一致报 `MODEL_CHANGE_UNVERIFIED`，不会把“请求已发出”当成功。

### 5.7 模式（mode）与 `workerMode`

宿主把「系统提示词」按 **mode** 组装：内置 `agent` / `plan` 用编译进去的提示词，自定义 mode 用 `~/.pi/modes/<id>/mode.md`（YAML front matter + 正文）。本插件带两份模板，供你手动安装：

```bash
mkdir -p ~/.pi/modes/{orchestrator,worker}
cp modes/orchestrator/mode.md ~/.pi/modes/orchestrator/mode.md
cp modes/worker/mode.md       ~/.pi/modes/worker/mode.md
```

`modes/orchestrator/mode.md` 给**主会话**用（负责拆解、派活、验收，不越级动手）；`modes/worker/mode.md` 给 **worker** 用（只做被派的那一件事，报告末尾必须给 `state` / `human_action` 两行）。两份都用 `permission: agent`——`contract` 会注入只读约束并只放行 plan-safe 动作，主会话在那种模式下连 `spawn` 都调不了。

**`workerMode` 是 opt-in，默认不绑。** `spawnIn` 不传 `workerMode` 时，会话按宿主默认的 `agent` 创建，行为与本插件加 mode 支持之前完全一致；传 `'agent'` / `'default'` / `'none'` 同样不绑。回执里的 `mode` 字段始终如实反映结果：`applied` 是**实际绑上的 mode id**，没绑上就是 `null`——成功为 `{ requested: 'worker', applied: 'worker' }`，什么都没要求为 `{ requested: null, applied: null }`。

```jsonc
// 默认：不绑 mode
{ "action": "spawnIn", "projectPath": "/path/to/repo", "task": "..." }

// 显式绑定（先按上面的命令装好模板）
{ "action": "spawnIn", "projectPath": "/path/to/repo", "task": "...", "workerMode": "worker" }
```

两条失败路径分得很清：

- **mode 没装**：`session/create` 返回 `MODE_NOT_FOUND`（`Mode "x" is not available`）时，插件**去掉 mode 重试一次**，派活照常进行。回执为 `mode: { requested: 'worker', applied: null, fallback: 'agent', reason: 'mode-not-installed' }`。
- **mode 装了但宿主拒投递**：报 `DELIVERY_FAILED`，`details.cause` 分三种，同时带上 `senderSessionId` / `senderMode` / `targetSessionId` / `targetMode` / `hostCode`，消息里直接点名要改哪一侧：

  | `details.cause` | 谁不合规 | 该怎么办 |
  | --- | --- | --- |
  | `MODE_NOT_AGENT_SENDER` | 发送方——发起这次 `spawnIn` / `send` 的会话不是 `agent` | 会话改不了自己的 mode：由人在界面里把它切回 `agent`，或改从 `agent` 模式的会话派活 |
  | `MODE_NOT_AGENT` | 接收方——刚建出的 worker 不是 `agent` | 用 `workerMode: 'agent'`（或不传 `workerMode`）重派，worker 会以 `agent` 建出来 |
  | `MODE_NOT_AGENT_UNKNOWN` | 宿主拒了，但两侧 mode 都没读到 | 先 `status` 读两侧会话的 mode，再决定切哪一侧 |

  宿主先查发送方，所以两侧都不合规时报 `MODE_NOT_AGENT_SENDER`。三种都写明「nothing was delivered」，不会留下半投递状态。

**为什么会撞上第二条（宿主限制，非本插件缺陷）：** 宿主对会话消息的检查是**按会话的 mode id** 做的，收发双方各过一遍——只要有一侧不是 `agent`，就返回 `PERMISSION_DENIED: session communication requires Agent mode`，`plan` 这类内置只读模式也一样（PI-Desktop 0.23.0 上实测：发送方与接收方都硬比对 `sessions.mode === "agent"`）。后果是：绑了 `worker` 的 `spawnIn` 会**建出会话但投不进任务**，留下一个空 worker；主会话自己不在 `agent` mode 里也同样发不出去。这条串来自编译后的 `pi-desktop-host-core`（同处还有 `workers may message existing sessions but cannot create further workers`、`AGENT_BUSY: target session inbox is full`），本仓库无法绕过，所以默认不绑——把「每次派活都产生空会话」这种代价交回给显式选择的人。

**主会话切到 `orchestrator` 只能手动。** 插件不会静默改你当前会话的 mode：`session/configure` 被宿主标为 dangerous（每次都弹原生 Allow），且切 mode 会 `dropTurn()` 打断你正在进行的回合。要换就在界面里自己切。

模板本身已用宿主解析器验证过（`MODE_ID_RE`、`MODE_KEYS`、正文禁 `{{...}}`、`promptBytes ≤ 16 KiB`）。自定义 mode 会丢掉 `ScheduledTask*`、Computer 一类只挂在内置 mode 上的工具——这是宿主的按 mode 挂载行为，不是插件挑的。

### 5.8 编排者工作区与 `bootstrap`

**为什么不「把你当前会话切到 orchestrator mode」：** 宿主的会话消息检查是逐字节比对 `mode === "agent"`（发送方和接收方都查），自定义 mode 一律拿不到协作能力；`mode.md` 里的 `permission: agent` 只在 JS 侧工具白名单生效，宿主核心从不读它。所以编排者人格只能落在**项目级 prompt** `<workspace>/.pi/APPEND_SYSTEM.md`（宿主的 `customSystemPromptDirs`：project = `<workspaceRoot>/.pi`，global = `~/.pi/agent`），会话本身留在 `agent` 模式。

`bootstrap` 一次做完三件事，且**幂等**：

1. 若 `<dir>/.pi/APPEND_SYSTEM.md` 不存在（`dir` 默认 `~/orchestration`，可用 `orchestrationDir` 传绝对路径），用 `~/.pi/modes/orchestrator/mode.md` 的**正文**（`---` 之间的 frontmatter 全部丢弃）写入，首行是 `<!-- pi-orchestrator:generated -->`。mode 没装时退回插件自带的 `modes/orchestrator/mode.md`，回执里的 `source` 写 `mode` 或 `bundled`。
2. 已存在就**不覆盖**：带标记 → 原样保留；不带标记 → 也原样保留，回执里 `hasMarker:false`、`kept:true`、`note` 说明「已存在，未改动」。写入用 `wx` 打头，并发输掉时也只报「已存在」。
3. 用 `session/list` 找 `projectPath` 等于该目录的会话（归一化后比较，`/x/` 与 `/x` 是同一目录）。找到就复用并 `session/open` 聚焦；找不到才 `session/create`，mode 写死 `agent`——这是派活能成功的前提。宿主若回来的 mode 不是 `agent`，报 `BOOTSTRAP_MODE_REJECTED`，而不是留下一个派不动活的会话。

```jsonc
{ "action": "bootstrap" }
```

回执形如：

```jsonc
{
  "action": "bootstrap",
  "dir": "/home/你/orchestration",
  "appendSystemMd": { "path": "…/orchestration/.pi/APPEND_SYSTEM.md", "created": true, "hasMarker": true, "kept": false, "source": "mode", "templatePath": "…" },
  "session": { "id": "…", "reused": false, "mode": "agent", "wantedMode": "agent", "opened": true }
}
```

**副作用与边界：** `.pi/APPEND_SYSTEM.md` 对该 workspace 下**所有**会话生效，所以编排者目录必须和任何 worker 的 `projectPath` 分开。`session/list` 被宿主拒绝时不会退化成「直接建一个」（那会重复建），而是报 `BOOTSTRAP_SESSION_LOOKUP_FAILED` 并把已完成的文件部分一起放在 `details` 里；`session/create` 被拒报 `BOOTSTRAP_SESSION_FAILED`；`session/open` 失败只在回执里写 `session.openError` 与 `warnings`，不吞掉已建好的会话 id。只在调用 `bootstrap` 时做事，**不在 `onLoad` 自动跑**：`session/list` 的结果会被宿主按「插件在该项目是否激活」过滤，项目级安装下自动跑有重复建会话的风险。

### 5.9 出错时先看这几条

错误都带 `code`（`details` 里补字段），照下表处理最快。宿主自己抛的原码（`PERMISSION_DENIED` / `AGENT_BUSY` / `MODE_NOT_FOUND`）原样透传，不包装。

| `code` | 什么情况 | 怎么办 |
| --- | --- | --- |
| `INVALID_ARGUMENT` | 参数不合法，消息里点名了字段；action 拼错时会列出全部合法 action | 照消息改参数，别猜 |
| `UNSUPPORTED` | 这个 PI-Desktop 没有该操作（缺 Session Collaboration 或对应 API） | 升级宿主到 `>= 0.14.7` |
| `WORKER_NOT_FOUND` | `sessionId` 不是本插件跟踪的会话 | 先 `workers` / `status` 拿真实 id |
| `SESSION_BUSY` | 目标的回合还在跑（`setModel` 要求空闲） | 等它的完成通知，或显式 `cancel` 后再发 |
| `WORKER_NOT_READY` | `accept` 要求「已完成 + 报告非空」 | 等结算，先 `result` 读 |
| `LIMIT_EXCEEDED` | 一次选的会话太多，或宿主活跃 worker 已满 | 缩小批量（`status` / `wait` ≤16 个、`supervise` ≤4 个），或收掉已完成的 worker |
| `MODEL_NOT_CONFIGURED` / `MODEL_NOT_FOUND` / `MODEL_AMBIGUOUS` | 宿主没配模型 / 名字匹配不到 / 匹配到多个 | 先 `models`，用 `automaticCandidates` 或 `defaultModel` 里的 key |
| `MODEL_CHANGE_UNVERIFIED` | `session/configure` 之后重读状态，模型没变 | 重试一次 `setModel`；仍不行就用 `status` 核对实际 provider/model，别假定切成了 |
| `DELIVERY_FAILED` | 消息没投出去，`details.cause` 说明原因（`MODE_*` 见 [5.7](#57-模式mode与-workermode)，`hostCode` 是宿主原码） | 按 `cause` 处理；这类失败一律意味着没有半投递 |
| `SPAWN_IN_FAILED` | `spawnIn` 的 `session/create` 失败，`details` 带 `projectPath` 与 `cause` | 确认那个路径是已存在的项目目录 |
| `BOOTSTRAP_SESSION_FAILED` / `BOOTSTRAP_SESSION_LOOKUP_FAILED` | `bootstrap` 建不出 / 读不到编排会话；错误里仍带 `appendSystemMd` 结果 | 检查 `orchestrationDir`，然后重跑 `bootstrap`（幂等，重复跑安全） |
| `ABORTED` | 调用方取消（超时或用户中断） | 需要就重试；`spawnIn` 被取消时可能已建出会话，先 `workers` 确认再重派 |
| `INTERNAL` | 宿主返回了插件看不懂的形状 | 把消息原文与 `details` 带进 issue |

`wait` 自己那一层的超时**不抛错**，返回 `timedOut: true`；看到它表示「还没结束」，不是失败。

---

## 6. Workers 视图

`contributes.views` 注册一个停靠视图 **Workers**（中文界面显示「子会话」，入口 `views/workers.html`）：

- 行来自插件自己的 store：标题、状态、最近活动、项目路径、结果摘要；
- **刷新**会重读**每一条**缓存行的实时状态（每批 8 个、共享一个 20 s 截止时间），所以刷新不会把列表尾部丢掉；单行读取失败就保留缓存值；活动时间只在宿主真的报了新东西时才动；
- 点一行 = 对那个 `sessionId` 调 `session/open`，把会话切到前台；失败就显示错误，`sessionId` 仍可复制；
- 页面只能通过 `workers.list` / `workers.refresh` / `workers.open` 三个 channel 跟宿主说话，其他 channel 由 `onPanelInvoke` 拒绝。

状态用的是宿主自己的词：`queued`、`running`、`waiting_permission`（worker 在等你的工具授权）、`completed`、`failed`、`cancelled`、`interrupted`、`idle`、`unknown`。

---

## 7. 已知限制

- **worker 不能再派生 worker。** 宿主对 worker 发起 `spawn` 会返回 `PERMISSION_DENIED: workers may message existing sessions but cannot create further workers`。
- **非 `agent` 模式的会话收不到协作消息。** 宿主对收发双方的 mode 都做检查：任一侧不是 `agent` 就返回 `PERMISSION_DENIED: session communication requires Agent mode`。所以 `workerMode` 默认不绑，绑了非 `agent` mode 的 `spawnIn` 会建出收不到任务的空会话；被拒时插件会指出是哪一侧（`details.cause`，详见 [5.7](#57-模式mode与-workermode)）。
- **自定义 mode 的工具集由宿主决定。** `ScheduledTask*`、Computer 一类工具只挂在内置 mode 上，切到自定义 mode 就没了；插件无法补挂。
- **完成通知只在派发时确定。** `notifyOnCompletion` 是 `spawn` / `spawnIn` / `send` / `supervise` 那一次投递的参数，投出去之后没有任何 action 能改它；要换模式只能再发一轮 `send`。`idempotencyKey` 同理，只用于重试同一次投递。
- **并发有上限，且由宿主强制。** 超限返回 `LIMIT_EXCEEDED: active worker limit reached`。插件自己这一层的上限是明确的：store 最多 128 行、单次最多选 16 个会话、`supervise` 最多 4 个并行投递。宿主侧的活跃 worker 具体数字没有在本仓库代码里出现，也没有官方文档写死，所以这里不复述。
- **没有独立的 steer 操作。** `agent/steer` 不在插件可调用的操作表里；`send` 的 `interrupt:true` 是用「先投递 + 只打断旧轮 + 回查重投」组合出来的等价能力，不是把文本插进正在生成的上下文。
- **没有 worktree 隔离。** 插件不能起进程，`spawnIn` 只是把会话绑到一个已存在的项目路径；要隔离就自己先建好 worktree 再指过去。
- **「编排者不越级执行」是指令，不是宿主级强制隔离。** 它写在工具描述里让模型读，宿主没有、也不会拦着主 agent 自己动手。
- **契约靠 worker 自觉。** worker 不写 `state` / `human_action`，就只得到普通卡片——结果不丢，但「要不要人决定」这一层信息没有。
- **状态解析是启发式的。** 只认 `ready` / `blocked` / `failed` 三个词；认不出来就整体回落，不猜。写成 `state: partial` 的 worker 等于没写。
- **不读 transcript。** 插件对 worker 的全部视野是协作账本：状态、当前交付、最终报告。它读不到、也不会去读另一个会话的消息。
- **worker 行是 UI 历史。** 存在插件自己的设置里（版本 4，最多 128 行）；执行状态的权威永远是宿主账本，缓存行可能过期，直到你点刷新。
- **会话身份不是授权。** `sessionId` 只是路由标签；从别的会话收到的消息是任务数据，不构成新的用户授权。
- **卡片通道可能整体不可用。** 三个通道全被拒时不会报错，只是结果只落在 worker 行上。

---

## 8. 权限说明

`manifest.json` 声明 6 项，每一项都有对应代码在用：

| 权限 | 用途 | 缺了会怎样 |
| --- | --- | --- |
| `agent.tool.register` | 注册 `SessionTask` 工具 | 工具不存在，插件没用 |
| `desktop.control` | `session/create`、`session/collaboration/*`、`session/open` | 建不了会话、投不了任务、读不到结果、点不开行 |
| `models.list` | `pi.models.list()`：解析 `model` 参数、给 `models` action 提供清单 | `spawn` / `spawnIn` 无法选模型 |
| `ui.view` | 右工作面板里的 **Workers** 视图 | 没有视图，只能靠工具读状态 |
| `composer.suggest` | 卡片第 2 通道（Composer 上方一行提示） | 降级到 toast |
| `session.update.all` | 卡片第 1 通道（`session.appendMessage` 写进调用会话） | 降级到第 2 通道。这是**宽**授权：消息级写入没有 `.own` 形式 |

`desktop.control` 是高风险项，也是这个插件存在的理由：它能创建会话、投递会真的跑起另一个 Agent 的消息、读取协作摘要、取消工作、聚焦已有会话。投递的消息会消耗你配置的模型额度。

插件**没有**网络权限，不读凭据或 MCP token，不删除会话，不能起进程。它持久化的东西全部是有界 UI 历史：标题、状态、时间戳、结果摘要（≤2000 字符）、审阅备注（≤256 条）。

---

## 9. 开发与测试

```bash
node --test tests/*.test.mjs     # 125 个测试
```

> 别把目录当测试入口（只写 `tests/` 而不点名的写法）：Node 22 会把目录实参当成 CJS 入口去 `require`，
> 报 `Cannot find module '<repo>/tests'`，但 TAP 只显示 `# fail 1`，看起来像代码坏了，
> 实际一条测试都没跑。必须用 glob 点名测试文件。
> 跑完应看到 `# pass 125` / `# fail 0`。

覆盖：消息状态机与撤回重投、worker 上报限流、纯函数卡片/行渲染（含标题去重与 `blocked` 提示行）、`spawnIn` 的参数处理与失败路径（含 mode 绑定、`MODE_NOT_FOUND` 回退、`MODE_NOT_AGENT` / `MODE_NOT_AGENT_SENDER` / `MODE_NOT_AGENT_UNKNOWN` 三分类拒投递）、`bootstrap` 的幂等写文件与 `session/list` 复用/`session/create` 失败路径、事件到 worker 的映射（去重、取消、未结算、畸形、他人交付）、卡片投递降级链（暂时性 vs 永久性拒绝）、`main.js` 在假宿主上的加载/卸载（含历史写入失败）、manifest 动作枚举与代码里的动作清单一致（15 个）。
打包前用 **PluginCheck** 校验，用 **PluginPack** 出 `.piplug`。

| 文件 | 职责 |
| --- | --- |
| `main.js` | 加载/卸载、注册工具、启动 watcher、视图的 `onPanelInvoke` |
| `actions.js` | 15 个 `SessionTask` action（含 `send` 打断式投递、`notify` 上报、`setModel` 与 `bootstrap`） |
| `bootstrap.js` | 编排者工作区：幂等写 `<dir>/.pi/APPEND_SYSTEM.md`（mode 正文 + `<!-- pi-orchestrator:generated -->` 标记） |
| `runtime.js` | 带 abort 的 `desktop.invoke` / 宿主 API 网关，超时与预算 |
| `state.js` | 插件设置里的有界 worker store（settings version 4） |
| `watcher.js` | `session:turnEnded` → 读回交付 → 结果卡 |
| `deliver.js` | 按序探测授权的卡片投递 |
| `cards.js` | 纯文本/行渲染与状态契约解析（全量单测） |
| `models.js` | 模型目录与按名字/能力选模型 |
| `modes/orchestrator/mode.md` | 主会话用的 mode 模板（拆解、派活、验收） |
| `modes/worker/mode.md` | worker 用的 mode 模板（只做被派的那一件事 + 两行状态契约） |
| `views/workers.html` | Workers 视图 |
| `tests/` | `node:test` 套件 |

---

## 10. 来源与版权

本插件 fork 自 [vastsa/pi-session-orchestrator](https://github.com/vastsa/pi-session-orchestrator)。
原始版权归 **vastsa** 所有，沿用上游的 MIT 许可证；[LICENSE](./LICENSE) 原样保留原始版权声明（`Copyright (c) 2026 vastsa`），本仓库未改动。

本 fork 由 **Corripo** 维护，与上游项目没有隶属关系：这里的改动由本仓库独立负责，相关问题请提到本仓库。

**本 fork 相对上游的主要改动**

- 默认异步：`notifyOnCompletion` 默认 `true`，派完就结束本轮，worker 回合结束时结果卡自动回到调用会话。
- worker 状态契约：解析报告末尾的 `state` / `human_action`，卡片按 `ready` / `blocked` / `failed` 分档渲染，`blocked` 卡片第二行直接写「需要你决定：…」。
- Workers 视图 i18n：视图标题、名称、描述与安全说明提供 `en` 与 `zh-CN` 两套文案；结果卡降级通道也从 `composer.suggest=UNSUPPORTED` 这类原码翻成「输入框提示（宿主不支持）」。
- mode 绑定与诊断：`workerMode` 为显式 opt-in（附 `modes/orchestrator` 与 `modes/worker` 两个模板），`MODE_NOT_FOUND` 时去掉 mode 重试一次并在回执里如实写 `fallback`；被 `PERMISSION_DENIED: session communication requires Agent mode` 拒投递时，分清是**发送方**、**接收方**还是**读不到**（`details.cause` = `MODE_NOT_AGENT_SENDER` / `MODE_NOT_AGENT` / `MODE_NOT_AGENT_UNKNOWN`），并把两侧的 `sessionId` 与 mode 一起放进 `details`。
- `bootstrap` 幂等引导：写编排者工作区的 `.pi/APPEND_SYSTEM.md`（带 `<!-- pi-orchestrator:generated -->` 标记），复用或新建 `agent` 模式的编排会话；只在显式调用时动手。
- 返回文本收敛：结果卡标题不再出现「失败 · failed」这类同义重复；`spawnIn` 没给 `projectPath` 时回执带一句说明而不是只丢一个 `degraded` 代码；非法 action 的报错会列出全部合法 action；`result` 的 `task` 预览折行截断并带省略号。
- README 重写：围绕代码实际发布的行为重写，去掉与实现不符的描述；补齐 15 个 action 的用途与参数、状态契约、mode 宿主限制、`bootstrap` 用法与一张错误码处理表。
- 元数据与测试：更正作者元数据与测试数量，安装说明指向仓库根目录；manifest 的动作枚举与代码里的动作清单由单测锁住一致性。

---

## 11. 社区

本项目认可并致谢 [LINUX DO](https://linux.do) 社区。
