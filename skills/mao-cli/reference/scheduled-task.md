# 定时任务模块（scheduled-task）

## 模块职责

查询、维护和手动试跑定时任务：列表、详情、创建、更新名称/提示词/cron/状态/一次性开关、Cron 预览、立即执行、删除。默认仅操作当前用户任务；持 `scheduled-task:read` 的管理端可跨用户查看（`list-all` / 详情），持 `scheduled-task:write` 的管理端可跨用户更新/删除/启停/立即执行。

任务名称上限 200 字符，提示词上限 10000 字符，均不允许为空（服务端校验，超限返回参数错误）。

cron 同时接受 6 位（秒 分 时 日 月 周）和标准 5 位（分 时 日 月 周，秒位按 0 处理）。固定「月 + 日」且「周」为通配的表达式会识别为一次性任务；创建或更新时会校验表达式能算出下次触发时间，像 2 月 30 日这类永远不存在的日期会直接返回参数错误。

表达式的日（DOM）与周（DOW）字段同时受限时按 Spring/Quartz 语义取交集（两者都满足才触发），不是 POSIX 的「任一命中即触发」；不需要限制的字段用 `?`。

## 明确不包含

创建入口有两类：Agent 内置工具 `create_scheduled_task` 与 `mao scheduled-task create`（桌面端「设置 → 定时任务」也可手动新建）；两者共用 `ScheduledTaskService.createTask` 校验。

`create_scheduled_task` 仅响应用户直接表达的定时处理需求；Agent 不得在自身任务执行中擅自创建（任务结束后仍会循环）。执行期内的轮询/检查走 Shell，不走定时任务。

一次性任务在目标会话正忙时会先入队。若这条排队消息在执行前被取消，任务回到未完结并重新计算下次触发时间，不会因为这次没跑成就永久完结。真正跑完或执行失败后仍按一次性完结。

启动补偿会逐条处理停机期间错过的档期：`nextFireTime` 为空串或非法类型的脏任务只记录告警并跳过，某条任务的历史记录写入或档期推进失败也不会中断其他任务。涉及 `DATETIME` 等值条件的档期推进与未开跑运行清理使用 MySQL 文本协议，以规避 MySQL 8.0.22 预处理语句的已知异常；脏档期不会被自动猜测修复，需由运维排查。

## 会话删除与运行记录

定时任务以 `session_id` 归属会话。删除会话时，该会话的任务在同一事务内软删；属于这些任务的 `QUEUED` 运行行，以及已认领但未开跑（`RUNNING` 且 `started_at IS NULL`）的行，置为 `CANCELLED`、错误摘要记为「会话已删除」并清空重试时间。已开跑的执行继续按会话终态收尾，历史终态行保留至 90 天清理周期。

边路任务提升为主会话时，旧边路会话的定时任务在同一事务内改绑到新主会话；未开始的运行行取消并记为「边路任务已提升」，已终态运行历史仍按原会话保留。

## 命令选择

| 场景 | 命令 |
|------|------|
| 列出任务 | `scheduled-task list` |
| 全量列表（跨用户） | `scheduled-task list-all` |
| 查看详情 | `scheduled-task get` |
| 创建任务 | `scheduled-task create` |
| 预览 Cron | `scheduled-task preview` |
| 更新任务 | `scheduled-task update` |
| 立即执行一次 | `scheduled-task run-now` |
| 删除任务 | `scheduled-task delete` |

---

## 命令：mao scheduled-task list

### 用途

列出当前用户的定时任务，按创建时间倒序。`GET /scheduled-tasks` 不过滤 `finished`，含已完结任务；Agent 内置工具 `list_scheduled_tasks` 默认只列未完结任务（`finished=1` 过滤掉），传 `include_finished=true` 才包含历史完结任务。传入 `--session-id <id>`（对应查询参数 `?sessionId=<id>`）时仅返回绑定到指定会话的定时任务。

### 参数说明

| 参数 | 必填 | 类型 | 默认 | 含义 |
|------|------|------|------|------|
| `--session-id` | 否 | 正整数 | - | 按绑定的会话 ID 过滤 |

### 示例

```bash
mao scheduled-task list --json
mao scheduled-task list --session-id 4038 --json
```

---

## 命令：mao scheduled-task list-all

### 用途

全量列出所有用户的定时任务（分页 + 筛选），需 `scheduled-task:read` 权限。管理排查用。

### 参数说明

| 参数 | 必填 | 类型 | 默认 | 含义 |
|------|------|------|------|------|
| `--page-num` | 否 | 数字 | 1 | 页码 |
| `--page-size` | 否 | 数字 | 20 | 每页数量 |
| `--keyword` | 否 | 字符串 | - | 任务名称/内容模糊匹配 |
| `--user-id` | 否 | 数字 | - | 按用户过滤 |
| `--agent-id` | 否 | 数字 | - | 按 Agent 过滤 |
| `--status` | 否 | 字符串 | - | `ACTIVE` 或 `PAUSED` |
| `--finished` | 否 | 布尔字符串 | - | `true` 已完结 / `false` 未完结（含暂停） |

`GET /scheduled-tasks/all`

### 示例

```bash
mao scheduled-task list-all --json
mao scheduled-task list-all --page-num 2 --page-size 50
mao scheduled-task list-all --user-id 7 --status PAUSED
mao scheduled-task list-all --keyword 报告 --finished false
```

---

## 命令：mao scheduled-task get

### 参数说明

| 参数 | 必填 | 类型 | 含义 |
|------|------|------|------|
| `--id` | 是 | 数字 | 定时任务 ID |

### 示例

```bash
mao scheduled-task get --id 3 --json
```

---

## 命令：mao scheduled-task create

### 用途

为本人创建定时任务（`POST /scheduled-tasks`），绑定到所选执行会话，任务 `agentId` 由会话推导、创建即 `ACTIVE`。与 Agent 内置工具 `create_scheduled_task` 共用同一套校验（名称 / 提示词长度、Cron 解析与下次触发时间、一次性判定、可靠性参数范围）。归属取登录用户，不需要 `scheduled-task:write`。

会话校验：所选会话必须归当前用户、为未归档主会话（拒绝子代理 `SUBAGENT` / 边路任务 `SIDE_TASK`）、且 `agentId` 非空；允许 `LOCAL` 会话，但设备离线时任务会等待或失败。他人会话与不存在的会话统一返回「指定的会话不存在」。

### 参数说明

| 参数 | 必填 | 类型 | 默认 | 含义 |
|------|------|------|------|------|
| `--session-id` | 是 | 正整数或 `current` | - | 执行会话 ID；`current` 读取 `MAO_SESSION_ID`（Mao 会话 shell 自动注入），裸终端需显式传数字 |
| `--name` | 是 | 字符串 | - | 任务名称，≤200 字符 |
| `--prompt` | 是 | 字符串 | - | 触发时 Agent 执行的任务本体，≤10000 字符 |
| `--cron-expression` | 是 | 字符串 | - | Spring cron 表达式（6 位秒 分 时 日 月 周；标准 5 位也接受） |
| `--once` | 否 | 布尔 `true`/`false`/`1`/`0` | - | 一次性任务开关；不传由服务端按 Cron 形态自动判定 |
| `--retry-max` | 否 | 数字 | 2 | 失败后再试几次（不含首次），0–5 |
| `--retry-interval-minutes` | 否 | 数字 | 5 | 固定重试间隔（分钟），1–60 |
| `--missed-policy` | 否 | 字符串 | `RUN_ONCE` | `RUN_ONCE` 补最近一次错过，`SKIP` 只记录不补（大小写不敏感） |

### 示例

```bash
mao scheduled-task create --session-id 4038 --name '每日汇总' --prompt '汇总昨天的销售数据' --cron-expression '0 0 9 * * ?'
mao scheduled-task create --session-id current --name '工作日巡检' --prompt '检查昨日任务失败项' --cron-expression '0 0 9 * * MON-FRI' --json
```

返回新建任务的完整行（与 `list` 列表行同形，含 `finished: 0`、`createdAt`、`nextFireTime` 等）。请求体字段：`{ sessionId, name, prompt, cronExpression, once?, retryMax?, retryIntervalMinutes?, missedPolicy? }`；`userId` / `agentId` / `status` 由服务端推导，传了也会被忽略。

---

## 命令：mao scheduled-task preview

### 用途

预览 Cron 表达式的未来触发时间（`POST /scheduled-tasks/cron-preview`，登录即可，无额外权限码）。与调度器同源（croner 解析 + Asia/Shanghai），预览看到的触发时间就是实际执行时间。

### 参数说明

| 参数 | 必填 | 类型 | 默认 | 含义 |
|------|------|------|------|------|
| `--expression` | 是 | 字符串 | - | Spring cron 表达式 |
| `--count` | 否 | 数字 | 3 | 返回的未来触发次数，1–10 |

### 示例

```bash
mao scheduled-task preview --expression '0 0 9 * * ?'
mao scheduled-task preview --expression '0 0 9 * * ?' --count 5 --json
```

返回 `{ valid, oneShot, nextFireTimes[], message }`：非法表达式以正常响应返回 `valid: false` 与 `message`，CLI 不当作命令失败（退出码 0）。

---

## 命令：mao scheduled-task update

### 用途

更新任务名称、提示词、cron 表达式或状态。服务端会校验 cron 表达式与名称/提示词长度，并在恢复 ACTIVE 时重新计算下次触发时间。本人任务直接可改；他人任务需 `scheduled-task:write`（管理端编辑/启停/删除）。

### 参数说明

| 参数 | 必填 | 类型 | 含义 |
|------|------|------|------|
| `--id` | 是 | 数字 | 定时任务 ID |
| `--name` | 否 | 字符串 | 任务名称 |
| `--prompt` | 否 | 字符串 | 定时触发时发送给 Agent 的提示词 |
| `--cron-expression` | 否 | 字符串 | Spring cron 表达式 |
| `--status` | 否 | 字符串 | `ACTIVE` 或 `PAUSED` |
| `--once` | 否 | 布尔 `true`/`false`/`1`/`0` | 一次性任务开关 |
| `--retry-max` | 否 | 数字 | 失败后再试几次（不含首次），0–5，默认 2 |
| `--retry-interval-minutes` | 否 | 数字 | 固定重试间隔（分钟），1–60，默认 5 |
| `--missed-policy` | 否 | 字符串 | `RUN_ONCE` 补最近一次错过，`SKIP` 只记录不补 |

至少提供一个更新字段。从暂停改回 `ACTIVE` 会把连续失败次数清零；暂停或删除会取消还没开始的重试。

### 示例

```bash
mao scheduled-task update --id 3 --status PAUSED
mao scheduled-task update --id 3 --cron-expression '0 0 9 * * *'
```

---

## 命令：mao scheduled-task run-now

### 用途

立即执行一次任务，不等待下一次 cron 档期。本次执行使用当前时间作为运行记录触发时间，**不会推进或改写** `nextFireTime`；一次性任务成功执行后照常完结。

任务正在执行或会话正忙时不会排队：前者返回参数错误，后者在运行历史中记一条 `CANCELLED`（错误摘要「会话正在执行，本次未执行」），且不增加触发次数。

### 参数说明

| 参数 | 必填 | 类型 | 含义 |
|------|------|------|------|
| `--id` | 是 | 数字 | 定时任务 ID |

### 示例

```bash
mao scheduled-task run-now --id 3 --json
```

---

## 命令：mao scheduled-task runs

### 用途

查看某个定时任务最近的运行记录（触发时间、触发方式、状态、第几次尝试、耗时、成本、错误摘要）。`triggerType=MANUAL` 表示手动立即执行，`SCHEDULED` 或空表示按计划触发。传 `--page-num` / `--page-size` 时按页返回，响应头 `x-total-count` 为运行记录总数；不传分页参数时保留旧的 `--limit` 行为（默认 20 条，最多 50 条）。

### 参数说明

| 参数 | 必填 | 类型 | 含义 |
|------|------|------|------|
| `--id` | 是 | 数字 | 定时任务 ID |
| `--page-num` | 否 | 数字 | 页码，从 1 开始；与 `--page-size` 一起使用 |
| `--page-size` | 否 | 数字 | 每页条数，1–50，默认 20 |
| `--limit` | 否 | 数字 | 兼容旧行为：不传分页参数时返回最近 N 条，1–50，默认 20 |

### 示例

```bash
mao scheduled-task runs --id 3 --limit 10 --json
mao scheduled-task runs --id 3 --page-num 2 --page-size 20 --json
```

---

## 命令：mao scheduled-task delete

### 用途

删除定时任务。本人任务直接可删；他人任务需 `scheduled-task:write`。

### 参数说明

| 参数 | 必填 | 类型 | 含义 |
|------|------|------|------|
| `--id` | 是 | 数字 | 定时任务 ID |

### 示例

```bash
mao scheduled-task delete --id 3
```

---

## Cron 预览（REST）

`POST /scheduled-tasks/cron-preview`（登录即可，无额外权限码），请求体 `{ "expression": "0 0 9 * * ?", "count": 3 }`，返回 `{ valid, oneShot, nextFireTimes[], message }`：

- `valid=false` 时带 `message`（该接口用正常响应对表达式的错误，方便编辑过程中反复预览）；`count` 取值 1..10。
- `nextFireTimes` 与调度器同源（同一 croner 解析 + Asia/Shanghai），即预览看到的触发时间就是实际执行时间。
- 管理后台定时任务「编辑」弹窗、桌面端新建/编辑对话框与 `mao scheduled-task preview` 均复用该接口。

## 返回字段

常见字段：`id`、`userId`、`agentId`、`sessionId`、`name`、`prompt`、`cronExpression`、`status`、`once`、`lastFireTime`、`lastExecutionStatus`、`nextFireTime`、`fireCount`、`finished`、`finishedAt`、`consecutiveFailures`、`retryMax`、`retryIntervalMinutes`、`missedPolicy`、`createdAt`、`updatedAt`。

执行状态取值：任务 `status` 为 `ACTIVE` / `PAUSED`；运行记录与 `lastExecutionStatus` 为 `RUNNING` / `QUEUED` / `COMPLETED` / `FAILED` / `CANCELLED` / `MISSED`。运行记录另有 `triggerType`：`SCHEDULED`=计划触发、`MANUAL`=手动立即执行。前端（桌面与管理后台）对这几个值都有汉化，出现其它值会原样展示。
