# settings — 系统设置

## 用途

列出系统配置项，并按 key 更新 value。需 `settings:read` / `settings:write` 权限（0.0.82 起）。

集成配置类 key（`auth.ldap.*`、`auth.feishu.*`、`upload.*`、`tools.*`、`oss.*`、`agent.*`、`notify.*`、`harness.*` 等）已支持后台可视化编辑（`agent.*`/`ws.*`/`harness.*` 为启动时构建，保存后需重启后端生效，其余即时生效）；secret 类项（`is_secret`）写入后仅返回掩码，不可读回明文。

管理后台不再展示已废弃的 `oss.sts.*` 历史配置，也不会把它们加入系统设置搜索、分类卡片或通用表单的未保存检查；数据库历史行保留供兼容读取。需要维护对象存储时，请使用当前 `oss.*` 配置和对应的上传 / 回放归档能力，不要重新添加废弃 key。


### 执行进展播报

`harness.progressNote.*` 控制 Agent 连续静默工具轮时的进展播报：

| key | 默认值 | 说明 |
|-----|--------|------|
| `harness.progressNote.enabled` | `true` | 是否启用；微信与子代理执行会自动关闭 |
| `harness.progressNote.silentRounds` | `15` | 连续没有 assistant 正文的工具轮数，范围 3–100 |
| `harness.progressNote.cooldownRounds` | `5` | 两次播报的最小间隔轮数，范围 1–50 |
| `harness.progressNote.maxPerExecution` | `20` | 单次执行最多触发的播报调用数 |

播报使用 `session_progress` LLM 调用场景，每次生成一句第一人称说明（已得到的结果与下一步打算），旁路调用复用主请求参数，不写入会话消息；桌面/Web、终端 TUI 与飞书/钉钉进度卡展示，历史播报随会话首屏返回；输出超过 500 字时由后端按 Unicode 码点截断并追加省略号。设置保存后下一次执行生效。

Shell 环境变量的注入总开关是 `shell.envVars.enabled`（`true` / `false`，缺省视为开启）。三层变量本身不在本模块，用 `mao env`，见 [env.md](env.md)。

```bash
mao settings set --key shell.envVars.enabled --value false
```

## 公司 SSO 配置（0.0.111 起）

推荐通过管理后台「系统设置 → 登录认证 → 公司 SSO」维护。也可使用现有 `settings set`，键为 `auth.companySso.config`，value 必须是包含以下五个字段的完整 JSON 字符串：

```json
{"enabled":false,"allowedDomains":[],"allowedOrigins":[],"accessTtlSeconds":1800,"timeoutMs":3000}
```

启用时两个白名单均必填，校验域名匹配自身及子域；宿主 Origin 支持精确 HTTP/HTTPS Origin（含 localhost、IP，可指定非默认端口）、`https://*.example.com` 子域模式（仅 HTTPS，不含根域，端口严格匹配）或 `*` 全来源。TTL 为 60–3600 秒，timeout 为 1–30000 毫秒；未知字段、缺失字段及非法值拒绝保存，不接受 `requireHttps` 开关。保存后新换票即时生效，`SSO_*` 环境变量不再读取或导入。校验 URL 仍由业务系统 `MaoChat.init` 指定。详见 [配置参考](config.md#公司-ssoweb-embed-sdk)。

## 命令选择

| 场景 | 命令 |
|------|------|
| 列出设置 | `settings list` |
| 更新某项 | `settings set` |
| 批量保存 | `settings batch` |
| 测试集成配置连通性 | `settings test ldap\|feishu\|oss\|smtp` |

## 命令：settings list

| 参数 | 必填 | 类型 | 含义 | 后端字段 |
|------|------|------|------|----------|
| `--category` | 否 | 字符串 | 按分类过滤 | `category` |

`GET /system-settings`

```bash
mao settings list
mao settings list --category runtime
```

## 命令：settings set

| 参数 | 必填 | 类型 | 含义 | 后端字段 |
|------|------|------|------|----------|
| `--key` | 是 | 字符串 | 设置键（路径参数） | 路径 `{key}` |
| `--value` | 是 | 字符串 | 设置值 | body `value` |

`PUT /system-settings/{key}`  
Body: `{ "value": "..." }`

```bash
mao settings set --key some.key --value '123'
```

## 命令：settings batch

| 参数 | 必填 | 类型 | 含义 | 后端字段 |
|------|------|------|------|----------|
| `--items` | 是 | JSON 数组 | 批量项，如 `'[{"key":"a.b","value":"1"}]'` | body `items: [{key, value}]` |

`PUT /system-settings/batch`

```bash
mao settings batch --items '[{"key":"weixin.agentId","value":"1"},{"key":"session.titleModelId","value":"2"}]'
```

## 命令：settings test

测试集成配置连通性，需 `settings:write`。所有参数可省略：留空回落已存配置，仅传部分参数可测「未保存的修改」。

| 目标 | 参数（均可选） | 说明 |
|------|----------------|------|
| `ldap` | `--url` `--base-dn` `--user-dn` `--password` `--user-search-base` | LDAP 连接测试 |
| `feishu` | `--app-id` `--app-secret` | 飞书 OAuth 凭证测试 |
| `oss` | `--region` `--access-key-id` `--access-key-secret` `--bucket` `--sts-region-id` `--sts-endpoint` `--sts-access-key-id` `--sts-access-key-secret` `--sts-role-arn` | OSS 凭证与 STS 试签 |
| `smtp` | `--smtp-host` `--smtp-port` `--smtp-secure` `--smtp-user` `--smtp-password` `--from-addr` | 邮件（SMTP）配置：发一封测试邮件到当前管理员个人资料邮箱 |

`POST /system-settings/test/{ldap|feishu|oss|smtp}`

```bash
mao settings test ldap
mao settings test oss --region cn-hangzhou --access-key-id AK --access-key-secret SK
mao settings test smtp --smtp-host smtp.example.com --smtp-port 465 --smtp-secure 1 --smtp-user sender@example.com --smtp-password '***' --from-addr noreply@example.com
mao settings test smtp --smtp-host smtp.example.com --smtp-port 465 --smtp-secure 1 --smtp-user sender@example.com --smtp-password '***' --from-addr noreply@example.com
```

`smtp` 测试只发到**当前管理员本人**的 `user.email`：管理员未在个人资料填写邮箱时拒绝并提示；`--smtp-secure` 接受 `1/0` 或 `true/false`；留空项回落已存配置（可测未保存的修改），`enabled` 强制置 true（未启用也可先测通再开启）。

## 邮件通知配置（`notify.email.*`，0.0.318 起）

管理后台「系统设置 → 通知与消息 → 邮件（SMTP）」，即时生效（每次发送时实时读取，无需重启）。启用后，用户在桌面「设置 → 消息通知」的推送方式三选一（钉钉 / 飞书 / 邮件）；邮件渠道的收件地址固定取用户个人资料邮箱（保存偏好时从用户表读取并加密留存），用户后续修改邮箱会自动更新收件地址，清空邮箱则停止投递。

| key | 默认 | 说明 |
|-----|------|------|
| `notify.email.enabled` | `0` | 邮件通知渠道开关；关闭时用户保存邮件偏好被拒绝（「邮件通知未启用，请联系管理员」） |
| `notify.email.smtpHost` | 空 | SMTP 服务器地址；启用时必填 |
| `notify.email.smtpPort` | `465` | SMTP 端口（1-65535）；TLS 隐式 465 / STARTTLS 587 |
| `notify.email.smtpSecure` | `1` | 是否隐式 TLS：`1`=是（465），`0`=STARTTLS（587）；接受 `1/0` 或 `true/false` |
| `notify.email.smtpUser` | 空 | SMTP 登录用户名；为空时不带 AUTH |
| `notify.email.smtpPassword` | 空（secret） | SMTP 登录密码；加密存储，保存后仅掩码回显，留空表示不修改 |
| `notify.email.fromAddr` | 空 | 发件人地址；留空回落 `smtpUser`；启用时必填且须为合法邮箱格式 |

启用时的跨字段校验：host / port / fromAddr 必填（批量保存同一事务内整体判定）；密码非必填（适配无需认证的内网中继）。投递失败可见性与钉钉 / 飞书一致：重试耗尽后只落 `task_notification_delivery`（FAILED + 原因），用户侧无提醒；「配置缺失/已停用」为不可重试失败，不会无谓重试 20 分钟。

删除会话或对边路任务执行提升时，该会话尚未发出的任务通知（`WAITING_WS` / `PENDING` / `SENDING`）会同步置为 `SUPPRESSED_WS`，不再外推或重试；已成功 / 已失败的历史投递记录保留。删除路径抑制失败只记录后端日志，不影响会话删除；边路提升的抑制与提升在同一事务内完成。

等价命令：`mao settings test smtp`（见上）。注意自托管实例的发信信誉（SPF / DKIM / 中继）决定邮件是否进收件箱而非垃圾箱，部署建议见 [DEPLOY.md](../../../DEPLOY.md#邮件通知渠道smtp)。

## 云端终端配置（`terminal.*`，0.0.97 起）

管理后台「系统设置 → 工具与终端 → 云端终端」，均为**启动时构建，保存后需重启后端生效**。

| key | 默认 | 说明 |
|-----|------|------|
| `terminal.maxSessionsPerTask` | 5 | 单个任务同时存在的终端数上限 |
| `terminal.maxSessionsGlobal` | 50 | 全局终端数上限 |
| `terminal.idleTimeoutMinutes` | 120 | 无客户端接入且无输入的空闲回收时间（分钟） |
| `terminal.maxLifetimeHours` | 24 | 终端最长存活时间（小时），到点强制回收 |
| `terminal.outputBufferBytes` | 262144 | 断线重连回放用的输出环形缓冲字节数 |

值必须为正整数。终端使用还需 `terminal:use` 权限（默认只授管理员角色），详见 [desktop.md](desktop.md#终端)。

## 审批配置（`approval.*`，0.0.223 起）

管理后台「系统设置 → Agent 与模型 → 审批」，即时生效（每次工具审批决策时读取，无需重启）。

| key | 默认 | 说明 |
|-----|------|------|
| `approval.modelId` | 空 | LOCAL 模式工具审批（智能预审/替我审批）使用的 LLM 模型；留空则使用会话模型 |
| `approval.decisionModelId` | 空 | 前置决策模型（模型管理 → 决策模型）；留空则关闭前置决策，直接由审批模型推理 |

Jev 前置决策：由系统设置选中的 `decision` 模型发起——低风险工具调用直接放行（跳过审批模型推理），高风险才交审批模型；工具名与参数会发往该决策模型对应的第三方服务。前置决策异常/未配置时仍自动降级为直接走审批模型。决策模型的维护与连通性测试在「模型管理 → 决策模型」的「测试决策」，系统设置页不再提供测试按钮；测试探针只发送固定的只读载荷，不写调用流水。

## 云端智能审批（`cloudApproval.policy`，2026-12-16 起）

管理后台「系统设置 → 工具与终端 → 云端智能审批」独立面板，**全局默认关闭**。云端（CLOUD）任务的必审工具调用（shell.exec / write_stdin、MCP 实际调用、浏览器 page_* 等）执行前由决策模型评分，危险评分达到阈值（默认 80 分）即拒绝本次调用并提示 Agent 改用安全方案；只读文件工具、write_file / edit_file、shell 的 await_async / list / close、ask_user_questions 与子代理等待协调工具免审。评分数据为工具名与参数（可能含口令），发往所选决策模型端点，请选择可信端点。

- 故障可用性：单次评分 3 秒超时；连续失败 3 次熔断 60 秒，期间与模型不可用时均**放行**（降级不是低风险判定），原有权限、沙箱与 shell 黑名单限制不变。
- 用户三态：用户管理中可为每个用户设置「跟随全局 / 强制开启 / 强制关闭」（`GET/PUT /v1/users/:id/cloud-approval`）；强制开启覆盖全局关闭。仍有强制开启用户时清空决策模型会被拒绝。
- 接口：策略 `GET/PUT /v1/cloud-approval/policy`（settings:read/write）；规则测试 `POST /v1/cloud-approval/test`（settings:write，内置 12 案例批测，用草稿评分、不执行工具、不连样例业务系统，记 `cloud_approval_test` 场景流水）。
- 拒绝只针对本次调用；Agent 拿到分数、阈值与改用安全方案的提示继续任务。客户端各处（实时事件、摘要、回放、飞书卡片）把拒绝显示为普通工具失败，评分与阈值只在内部工具消息里。实际评分请求以 `cloud_tool_approval` 场景记入 `llm_call`。

## 上下文压缩模型（`compaction.modelId`，0.0.243 起）

管理后台「系统设置 → Agent 与模型」，即时生效（每次压缩前读取，无需重启）。

| key | 默认 | 说明 |
|-----|------|------|
| `compaction.modelId` | 空 | 上下文压缩（长会话自动摘要）使用的 LLM 模型；留空则使用会话主模型 |

压缩是长任务里 token 量最大的辅助调用（把整段对话喂进去做摘要），用主模型跑摘要通常是最贵的组合，配一个便宜模型收益最直接；压缩产生的调用开销按该配置计入成本（见 [analytics.md](analytics.md)）。是否触发压缩仍按会话主模型的上下文窗口计算；压缩模型自己的窗口只用来避免摘要请求超出该模型的上限。

留空、填非数字、或指向的模型已删除 / 已停用 / 非文本模型时，自动回退会话主模型并照常压缩。

## 执行进展播报（`harness.progressNote.*`，2026-11-30 起）

管理后台「系统设置 → Agent 与模型」。改完**下一轮会话生效**：配置在执行开始时快照，执行中不随保存变动，无需重启后端。

| key | 默认 | 说明 |
|-----|------|------|
| `harness.progressNote.enabled` | `true` | 总开关；关闭后不再生成播报 |
| `harness.progressNote.silentRounds` | 15 | 连续多少轮只调工具、不输出正文后触发一次播报 |
| `harness.progressNote.cooldownRounds` | 5 | 两次播报之间至少要经过的轮数 |
| `harness.progressNote.maxPerExecution` | 20 | 单次执行（一次用户提问）内播报条数上限 |

Agent 连续静默执行时，由一次旁路 LLM 调用生成一句话进展说明（复用主请求前缀与会话模型，45 秒超时、即发即忘），展示在飞书 / 钉钉进度卡、桌面 / Web 流式气泡与终端 TUI；播报统一使用 Agent 第一人称（我）；桌面 / Web 会按触发轮次把播报插回当前气泡的时间线，不被后轮思考或工具顶到下方，刷新后仍按轮次内联在历史消息里，任务完成后随执行步骤一起折叠，展开步骤后才显示。模型输出超过 500 字时由后端按码点截断并追加省略号。实时与历史播报按来源隔离：锚点不在当前历史窗口的旧播报会等加载更早轮次后再显示，不会串到后续执行的气泡底部。播报文本不进上下文、不进消息表、不参与压缩。微信渠道（无进度卡）与子代理（无展示面）不生成播报，也不计入成本。数值越界按区间钳制，改完下一轮会话生效。

播报按**增量口径**生成：首条概述当前状态，之后每条只描述「上一次播报之后」的新进展（尾部提示带上上一次播报文本与覆盖轮次，要求不复述已说过的内容），长任务里不会反复重述整体进度。旁路请求沿用主请求的全部生成参数（`temperature` / `reasoning_effort` / `thinking` 不另设），只改非流式并在尾部追加提示——网关的前缀缓存按「参数组合 + 前缀」分桶，另设参数会掉出主循环已养热的缓存桶，导致播报按全价输入计费。

## 会话搜索阈值（`session.search*`，2026-12-20 起）

管理后台「系统设置 → 模型任务 → 会话搜索」，**保存后即时生效**（每次搜索现读，无需重启）。同时约束三处：顶部搜索面板（`GET /v1/sessions/search`）、左侧任务列表过滤（`GET /v1/sessions/filter`）与管理后台会话列表的关键词搜索。迁移 V245 写入缺省值。取值必须是区间内的整数，越界保存被拒绝。

| key | 默认 | 取值范围 | 说明 |
|-----|------|----------|------|
| `session.searchMaxDays` | `90` | 1–3650 | 搜索面板可选时间区间的跨度上限（自然日，含首尾）；也是「全部工作区」范围内按消息正文搜索时只看最近多少天内活跃的会话。工作区内搜索的标题与正文都不受它限制 |
| `session.searchScanSessions` | `500` | 1–5000 | 单次搜索的正文最多覆盖多少个最近活跃的会话；超出即停下并返回已得结果（界面提示「结果可能不全」）。面板与列表过滤共用 |
| `session.searchTimeoutMs` | `1500` | 200–10000 | 单次搜索扫正文的总时限（毫秒）；超时同样返回已得结果并标记可能不全 |
| `session.searchConcurrencyPerUser` | `3` | 1–20 | 同一用户同时在途的搜索数，超出直接提示搜索繁忙 |
| `session.searchConcurrencyGlobal` | `5` | 1–50 | 全进程同时在途的搜索数；小于每人上限时按每人上限生效。多实例部署时每实例独立计数 |

这些阈值取决于数据库规模：`message` 表越大，扫描越慢，可适当调小扫描会话数或超时、调大并发；调大扫描会话数能让更多旧任务被正文搜到，但更费数据库。客户端经 `GET /v1/sessions/search-limits` 读取 `maxDays` 与 `scanSessions`（日期校验与快捷档位跟随上限），其余三项只在服务端使用。

## 成功失败判断

- 成功：`settings test *` 返回 `{ ok: true }`；set/batch 返回更新后的设置对象
- key 不存在或无权限：业务错误
