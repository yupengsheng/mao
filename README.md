[![CI](https://github.com/yupengsheng/mao/actions/workflows/ci.yml/badge.svg)](https://github.com/yupengsheng/mao/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

<p align="center">
  <img src="docs/assets/logo.png" alt="Mao Logo" width="96" />
</p>

<h1 align="center">Mao</h1>

<p align="center">
  <strong>团队级 AI Agent 自托管平台</strong><br/>
  一次部署，全员共用。按岗位构建智能体，在 Web、移动端、终端与办公软件中直接工作。
</p>

<p align="center">
  <a href="#快速开始">快速开始</a> ·
  <a href="skills/mao-cli/reference/project.md">项目说明</a> ·
  <a href="USER_GUIDE.md">用户手册</a> ·
  <a href="skills/mao-cli/reference/deploy.md">自托管部署</a> ·
  <a href="#参与贡献">参与贡献</a>
</p>

---

> **适用边界**：尚未经过企业级生产环境充分验证。MIT 开源，只提供源码与自部署文档，没有官方 SaaS。LLM 需在管理后台自行配置 API Key；界面目前为中文。

## 它是什么

Mao 不是又一个 ChatGPT 套壳，也不是 Dify / n8n 那样的低代码工作流。它是一套**面向团队的自托管 Agent 平台**：集中管理多个 Agent、模型和权限，用内置 Harness 跑 Think-Act-Observe 循环，让模型真正去读文件、跑命令、搜网页、拆子任务。

三件事构成产品内核：

1. **数据与密钥留在你这边** — 自托管，工作区、会话、模型 Key 不出内网。
2. **执行边界可切换** — **CLOUD** 在服务器工作区干活；**LOCAL** 在本机目录干活，并走权限档位与工具审批。
3. **Agent 是一等公民** — 多 Agent、Skill、MCP、提示词版本、用量与审计；对话只是入口，治理才是平台。

适合：需要私有化、自选模型、服务端与本地工具边界可切换的个人与团队。  
不适合：想要开箱 SaaS、低代码画布，或英文界面。

<p align="center">
  <img src="docs/assets/client.png" alt="Mao 桌面客户端：任务、对话、文件变更与边路任务" width="960" />
</p>

## 核心能力

| | |
|---|---|
| **Harness 引擎** | Think-Act-Observe 循环、流式输出、上下文压缩、崩溃恢复；检查器上下文徽标展开「上下文详情」抽屉透视下一轮请求的容量与构成（容量进度条三段式色调 + 系统提示词 / 系统工具 / 消息 / 摘要 / 注入记忆等分节的估算 token 占比，构成合计与容量同口径），支持手动整理上下文与阅读压缩摘要全文；点检查器的任务状态徽标（执行中 / 已完成）打开「运行轨迹」Tab，顶部是会话总览（最近 N 次任务的成败分布、总耗时 / token / 成本、工具成功率），往下按 run 逐轮透视模型调用耗时 / 首字 / 重试 / token / 成本与轮内工具（含审批标记），每个 run 带开始时间与结果状态图标，重试 / 慢 / 贵 / 压缩等关注点与消息同行展示（轮级的重试 / 慢 / 贵也是彩色徽标，能指到具体哪一轮），执行中实时显示第几轮与工具已耗时，可导出 JSON / CSV；支持在当前已加载的 run 内搜索并高亮定位、自动展开命中轮次，Enter / Shift+Enter 上下切换，Esc 清空，不发额外请求；边路任务 / 子代理视图点徽标打开对应会话的轨迹，与主会话轨迹可同时对照（右侧边栏跟着轨迹所属会话走，主会话自身的轨迹保持主会话视角）；不是 LLM 网关。 |
- **浏览器直播与回放** | CLOUD 会话内提供浏览器直播、输入注入、剪贴板读写、sidecar 生命周期和固定二进制 JPEG 帧；网页端协作输入与画质 / 帧率控制通过已认证 WS 上行，录制可在本地热存储和私有对象存储之间冷归档，LOCAL 始终留在 Electron 执行设备。会话有直播或历史回放时输入框上方出现「浏览器」状态条，点击在中心页签打开直播视图；Electron 还可把画面收进可置顶的画中画窗口。 |
- **执行可观测性** | 连续静默工具轮旁路播报执行进展，WS、历史会话、飞书 / 钉钉和 mao-agent 统一展示并去重；LLM 调用流水额外记录请求体估算字节数，未记录的历史调用保持可区分。 |
| **管理后台配置** | 系统设置按分类、集成组和专属面板展示；已废弃的 `oss.sts.*` 历史配置不再出现在分类卡片、搜索结果或通用表单校验中，避免继续引导旧 STS 配置。 |
| **定时探测与安全边界** | 信号哨兵统一从定时任务入口管理，可指定已有 CLOUD 主会话；脚本探针限制在属主项目工作区，并向执行链注入 `MAO_SESSION_ID`、`MAO_BASE_URL` 等白名单上下文。 |
| **数据库与会话搜索** | MySQL 连接池统一管理连接生命周期，支持连接获取 / 查询 / 事务超时和失效连接销毁；会话搜索采用最多 7 个上海自然日、100 个候选和 20 个结果的有界窗口，返回 `truncated` 并在繁忙时返回 `SEARCH_BUSY`。 |

| **CLOUD / LOCAL** | 云端在服务器执行；本地经 Electron 或 `mao-agent --local` 在本机执行，支持只读 / 读写 / 智能预审 / 替我审批 / 完全权限五档，审批卡片点过的「总是允许」规则可在「设置 → 审批规则」按用户级 / 会话级查看、一键提升为跨会话生效或删除（恢复审批）。CLOUD 可选每用户 Docker 容器隔离（默认关闭）：执行类工具与终端在该用户独立容器内运行，只挂载本人数据目录，跨用户数据不可读、平台凭据不进容器；全局开关在管理后台「系统设置 → 运行环境 → 用户运行时模式」切换（保存即生效，环境变量 `MAO_CLOUD_RUNTIME` 仅作缺省值），也可按用户覆盖。运行时预检失败后 30 秒内工具调用立即返回「原因 + 处置」错误（不再等待 15 秒连接超时），同一页面可查看镜像 / 依赖指纹 / 最近预检 / 在线容器连接的健康状态。REST 文件服务与 MCP stdio 环境继承在两种模式下都做了越界收紧。 |
| **多 Agent** | 角色提示词、Skill、MCP、经验、推荐问题；提示词可版本化与回滚。可在管理后台停用，停用后使用侧列表不再展示。每个 Agent 可配置 **Git 凭据域**（未配置 / 显式禁止 / 白名单三态），会话内 Shell、终端、容器与 Git 操作只注入「用户凭据与系统默认凭据按域合并（个人优先）∩ Agent 允许域」。每个 Agent 另有**团队经验库**：跨会话、跨成员共享的长经验沉淀在服务器共享目录，系统提示只注入一小节固定路标，Agent 接手复杂任务时先 grep 索引按需读取、多轮探索解决难题后自动写成带日期的子文档；索引由系统自动生成，管理后台可按 Agent 浏览、编辑、删除与开关；会话文件管理可只读打开工作区里的「团队经验」（仅 CLOUD 会话生效）。 |
| **工具与扩展** | Shell、文件、搜索、网页、文生图/改图、子代理委派；Skill + 全局/用户级 MCP。工具调用按自然形态渲染：编辑 diff、终端会话块、带行号的文件内容与语法高亮、按文件分组的搜索命中、网页搜索结果与正文、生成/编辑图片网格、已回答问答回放与子代理进度，原始 JSON 收在「查看原始输入输出」开关后；列表型结果可切「表格 / 原文」并复制为 CSV，视图偏好按工具记忆；失败摘要统一带上原因。 |
| **回复引用溯源** | 模型用联网搜索 / 打开网页作答时，正文说法旁出现可点击引用上标，回复末尾「来源」区列出本轮引用的网页标题与域名：点上标跳到对应来源，点条目在新标签页打开原网页。来源由服务端从真实工具结果构建白名单，模型编造或编号越界的标记自动失效，不会显示成无效上标。 |
| **协作** | 边路任务、后台子代理（`default` / `explorer` / `worker` / `reviewer`）、定时任务、完成通知、会话只读分享与 JSONL 导出；任务列表可多选批量归档，每行带最近用户消息副标题与未发送草稿标记，长会话用轮次目录定位历史轮次。 |
| **任务收件箱** | 站内通知中心：任务完成 / 失败、提问待答、审批待办、子代理结果回传统一汇入顶栏铃铛，实时未读数，一键跳回会话；每日运营摘要（昨日任务 / 定时任务 / 哨兵 / 审批 / 成本 / 开放接口汇总，点开详情可逐项跳转）默认每天 09:30 送达，可在「消息通知」改时间或关闭；Electron 桌面端由主进程投递系统通知（窗口最小化 / 隐藏到托盘也可达，点击回到会话，macOS dock 角标跟随未读数）。删除会话或边路任务提升后，旧会话尚未发出的钉钉 / 飞书 / 邮件提醒不再外推，已在途或待重试的投递行同步抑制。 |
| **开放接口** | API Token 远程触发 Agent 运行（`POST /api/v1/open/agents/:id/run`，异步 202，会话忙时自动排队，支持 `Idempotency-Key` 持久化去重）；入站 Webhook 触发器（HMAC-SHA256 验签，支持 `X-Mao-Event-Id` 事件去重，连续失败自动停用并通知）；出站事件订阅把任务完成 / 失败 / 提问待答推送到自建 HTTPS 端点（失败自动退避重试），订阅卡片可用真实 secret 发送 `test: true` 示例事件验证连通与签名且不写投递历史；滞留超过 2 小时的 `pending` / `queued` 流水由后台 Job 按可确定的 Session 终态或队列中断状态自动收敛。 |
| **信号哨兵** | 按固定间隔探测判定对象：HTTP(S) 接口（内容哈希 / JSON 字段 / 状态码）或项目工作区里的 Shell 脚本（stdout 为判定值，支持多步采集 / 多源聚合 / 服务器本机状态检查，非零退出计失败）；判定值变化时自动开一次 Agent 会话；可选「复用会话」让每次变化接着同一个会话聊（上下文持续累积）；支持一键复制（敏感请求头与请求体自动继承）；哨兵数量无上限；会话归入独立「信号哨兵」分组，不计未读但通知照常。连续失败自动停用并通知，HTTP 探测地址禁私网；Docker 模式脚本在用户运行时容器内执行。 |
| **工作区** | 云端新建 / 复用 / Git HTTPS clone；文件树与 Git diff 浏览，CSV / zip / xlsx / docx / 音视频 / HTML（沙箱内渲染，本地工作区还能交给系统浏览器打开）可直接预览阅读，Markdown 的 YAML front matter 展示为元信息卡片；文本 / 代码预览工具条支持自动换行（偏好记忆）、复制全文、引用到对话、刷新与 CLOUD 下载；CLOUD 可直接管理工作区文件（文件树增删改传，或「文件管理」页签整幅操作，图标视图带图片 / SVG 缩略图）；CLOUD 可开服务端交互终端；「Git 管理器」中央页签集中看变更 / 历史 / 分支 / Stash，可提交、拉取、推送、获取远端、切换分支（自动 stash 并恢复），变更视图可撤销全部 / 单文件 / 单目录改动（确认框说明后果，撤销全部按确认清单摘要核对，改动在确认后变化即拒绝）；历史支持路径与提交信息双筛选、展开看正文，提交和文件可加入对话；分支可从当前 HEAD 新建本地分支。LOCAL 会话的文件树列表 / 目录展开 / 文件名搜索 / 文本读取与图片预览由绑定的桌面执行端按需回传，服务端不直读用户磁盘。工作区文件可拖入聊天生成 `@` 引用，或拖到中心页签栏直接预览；跨工作区文件按来源工作区路由。中心页签支持拖拽排序、中键关闭、右键关闭右侧文件与 `Ctrl/Cmd+Alt+←/→` 循环切换；批量关闭不影响边路任务与子代理页签。 |
| **治理** | RBAC、管理 API 审计（保留天数可配，默认 180 天并按小时自动清理）、[用量分析](skills/mao-cli/reference/analytics.md)（含成本口径）、管理后台「在线设备」实时快照（WS 在线端 / 连接数 / 去重设备数 / 按用户连接列表）、管理后台「主机状态」资源快照（后端所在主机的 CPU / 内存趋势、磁盘、进程、磁盘吞吐与运行时容器）、[调用流水](skills/mao-cli/reference/llm-call.md)（保留天数可配，默认 180 天、最低 90 天并按小时自动清理）、会话活动 / 运行轨迹工具明细（保留天数可配，默认 180 天、最低 90 天并按小时自动清理）、会话压缩事件 / 时间线标记（保留 180 天并按小时自动清理，压缩摘要仍保留）、子智能体执行记录（终态且结果已收口后保留 180 天并按小时自动清理，仍存在的子会话保留最新一条）、[月度用量预算](skills/mao-cli/reference/budget.md)（全局 / 用户 / Agent，超额提醒或拦截，开放接口一并生效；用户在「我的用量」抽屉「预算」Tab 看与己相关的生效预算）；任务结果消息点踩反馈（管理后台汇总与明细）、消息队列终态行（保留 30 天并按小时自动清理，`PENDING` 不清理）；飞书 / 钉钉 / 微信入站幂等记录、登录 state 与待绑定消息保留 30 天并按小时自动清理；飞书 / 钉钉群消息日志保留 30 天（飞书待富化行兜底 90 天）并按小时自动清理；飞书私聊消息 → 会话映射、飞书完成卡终态快照保留 180 天并按小时自动清理（超期旧卡不再按最新回复兜底点踩归属）；飞书进度卡映射保留 180 天并按小时自动清理（活跃相位不清理，超期旧卡不能续更 / 无法回查会话）；钉钉进度卡映射保留 180 天并按小时自动清理（活跃相位不清理，超期旧卡不能重试 / 无法回查回复上下文）；本地账号 / LDAP / 飞书登录、本地密码自助修改；会话管理支持按活跃时间窗筛选（默认最近 7 天，可选 30 / 90 天、自定义区间或全部时间），关键词检索与列表同窗。 |
| **多端** | 管理后台（右下角浮窗助手，见「通道」）、Web / Electron、安卓 / iOS APP（CLOUD，移动端历史会话为 ChatGPT 式可折叠抽屉）、终端 `mao-agent`、REST `mao-cli`；桌面 / Web 支持 `Ctrl/Cmd+Shift+P` 全局命令面板、`?` 快捷键速查表，命令面板可按 Agent 直接新建会话，并在会话内直达文件管理 / 运行轨迹 / 我的用量，面板内按 `?` 可查看快捷键；审批待决卡片可直接按 `Y` 执行 / `N` 拒绝，以及强调色与界面字号外观设置。多会话并行时窗口标题按「等待审批 > 失败 > 运行中」显示前缀；Electron 可在「消息通知」开启等待审批时闪烁任务栏。 |
| **通道** | 飞书机器人、钉钉机器人、微信 Bot、页面 Embed SDK（可操作宿主页面；管理后台已内置接入，管理员登录即用，Agent 在「系统设置 → 集成配置」选择）。飞书 / 钉钉在未启用对应 IM 登录时支持通过 Mao 账号密码登录确认绑定。 |

任意 [OpenAI 兼容](skills/mao-cli/reference/admin.md#模型管理) 模型均可接入。若你要的是画布编排或托管服务，更适合看 Dify、n8n；若要对齐 Codex 类编码助手但数据不出域，看 [与 Codex 的对比](skills/mao-cli/reference/project.md#与-openai-codex-对比)。

## 近期功能

- Git 管理器「变更」视图支持撤销全部 / 单文件 / 单目录改动：确认框说明后果，Agent 运行中追加提示，撤销全部按确认清单的摘要核对，确认后改动变化即拒绝执行；未跟踪新文件删除、空目录清理，嵌套仓库与子模块跳过。
- LOCAL 会话的文件树与图片预览改由绑定的桌面执行端按需回传：列表 / 目录 / 搜索 / 文本读取走 `file_op_request`，图片按 512KB 分片回传（单图 10MB），服务端不直读用户磁盘。

- Electron 本地会话的浏览器直播可在中心页签或置顶画中画窗口查看，会话输入框上方「浏览器」状态条只在有直播或历史回放时出现，登出时随账号清理。
- macOS 自动更新改为退出后由独立脚本替换应用，遇到只读卷 / App Translocation / 无写权限时提示手动下载 dmg；sha512 校验或网络失败自动重试最多 3 次。
- 内置 browser-use 技能支持 Windows 本地执行：新增 PowerShell 入口，自动探测系统 Chrome 与 Playwright Chromium，缺失时给出可解释提示。
- browser-live 支持 CLOUD 浏览器直播、输入注入、剪贴板读写、sidecar 与 JPEG 二进制帧；浏览器能力不跨越 CLOUD / LOCAL 边界，LOCAL 录制仍只在 Electron 执行设备可见。
- 浏览器回放支持私有 OSS / COS / OBS 冷归档：本地 TTL 到期后先上传并回读校验 manifest，成功才删除本地；归档不可用或删除失败不会伪装成回放不存在。
- 静默工具轮可通过 `session_progress` 旁路播报执行进展，WS、历史、飞书 / 钉钉和 mao-agent 按执行锚点去重展示，不写入普通聊天消息。
- 信号哨兵统一从定时任务入口创建，可复用或指定已有 CLOUD 主会话；脚本仅能使用属主项目工作区内的相对路径，并注入 `MAO_SESSION_ID` 等白名单上下文。
- LLM 调用流水新增请求体估算字节数；历史记录和图片生成调用显示未记录，管理后台、桌面轨迹和 CSV 口径一致。
- MySQL query / execute / transaction 统一管理连接生命周期，连接获取、SQL / 事务控制有超时；失效连接销毁，`MYSQL_QUERY_TIMEOUT_MS=0` 表示不限制 SQL / 事务控制超时。
- 会话关键词搜索要求完整日期窗口，最多 7 个上海自然日、100 个候选和 20 个结果，响应带 `truncated`；并发闸门或超时返回 `SEARCH_BUSY`，移动端搜索弹窗使用整体滚动。
- 飞书消息撤回或机器人离开会话导致回复锚点失效时，文本、图片和文件发送会降级为普通消息；其他错误不重复发送，并保留业务码和原因。
- Electron macOS 菜单栏使用可随深浅背景适配的单色羽毛剪影，Windows / Linux 继续使用彩色托盘图标。
- 安卓飞书授权完成后，系统浏览器成功页提供 `mao://return` 返回 Mao App；安卓客户端更新提示关闭后不再永久忽略版本，仍会刷新清单并在新版本或强制状态变化时再次提示。
- `mao approval-rule` 支持审批规则的本人增删改查、会话级规则提升和管理端只读清单；`mao digest` 支持每日运营摘要偏好读取、修改和立即试发。
- 待办台账在执行开始和上下文压缩后从当前会话重建，任务工具成功后同步刷新；后续请求仍能看到待办 ID 与进度，不依赖模型从摘要里猜测。
- 进入设置再返回会话时，未发送草稿保留换行与空行；长回复等待 Markdown 排版和代码高亮时会显示渲染提示。

- 飞书话题绑定的会话被删除后，下一条通过消息门禁的消息会重建会话并更新话题映射，不再一直指向已删除会话；切换新会话重置话题上下文水位线，同会话重试则保留。
- 多仓库 Git 面板会等待仓库识别完成再读取状态，切换会话时不再误报工作区根目录「不是 Git 仓库」；识别失败可重试，过期请求不会触发新仓库的远端确认。
- LOCAL 技能同步包下载被客户端取消或超时中断时，后端会结束传输，不再因压缩流的未处理拒绝退出；真实压缩和写出错误仍会上报。
- CLOUD 终端默认提示符改为 `[会话ID] 工作目录 $`，避免长任务标题占满一行；新建终端会精确升级旧默认提示符，保留自定义 PS1 和别名。
- CLOUD 文件管理支持多选文件与目录合并为一个 ZIP 下载，避免多次下载被浏览器拦截。
- 管理后台提供独立团队经验库阅读 / 管理页面，以及跨用户记忆管理与用户详情记忆 Tab；记忆系统区分用户忽略和容量淘汰，只有系统淘汰项可自动复活。
- 管理后台新增「主机状态」页，可查看后端所在主机的实时资源快照与最近 5 分钟 CPU / 内存趋势；CLI 可用 `mao runtime host` 输出同一快照。
- 管理员可维护系统默认 Git 凭据，个人同域凭据优先，所有注入仍受 Agent 凭据域限制。
- 编辑已发送的消息也能选择指令、技能与文件引用；任务标准列表按整棵任务树活跃状态优先排序。

## 执行任务记录

后端为实际执行过的 Session 惰性建立 Task，记录首次来源、当前阶段及历次执行的状态、失败原因和入口来源。当前每个 Session 对应一个 Task；历史会话不批量回填，仅排队的请求尚无记录。Harness 统一登记普通、事件、子代理、边路与崩溃恢复的执行开始，覆盖飞书、钉钉和微信通道；恢复开始会登记新尝试并失败关闭被进程中断的旧尝试。提问待答或工具审批期间显示「等待处理」（BLOCKED），全部请求结束后恢复执行中；已结束或取消中的执行不会因此重新开启。缺少真实执行 ID 或开始持久化失败时仍可能只有终态补建记录。

登录后点击顶栏「执行记录」（`/execution-records`），可按状态、首次来源筛选并分页浏览，查看最近 50 次执行的状态、实际来源、时间和失败原因，一键打开关联会话。筛选「等待处理」可找到需要回答或审批的任务，处理仍在原会话中进行。页面可见时每 10 秒刷新，也可手动刷新。边路任务定位到根会话下的对应页签，子代理打开只读页签。

也可使用用户 JWT 调用 `GET /api/v1/tasks`（支持 stage、source、agentId、sessionId、page、size）及 `GET /api/v1/tasks/:id`，或使用 `mao task list`、`mao task get --id <id>`。开放触发（API / Webhook / Signal）任务的 `agent_task.policy_version` 记录 `open-run-admission/v1`，供审计触发准入策略；手工、定时与 IM 通道任务保持为空，后续手工重跑不会清空已有版本，该字段不在查询响应中返回。API 的 `Idempotency-Key` 与 Webhook 的 `X-Mao-Event-Id` 除调用流水外，还会在任务域按 `token:<id>` / `trigger:<id>` 作用域认领执行；同一外部事件只生成一条 Trigger / Execution，重复请求返回 `deduplicated: true`，不重复调用 Agent。飞书、钉钉补写取消会优先使用当前执行 ID，内存清空时可回查任务记录，避免一次运行被另记为一个取消尝试。删除会话会回收该会话的任务主档、执行与入口记录；边路任务提升时同样回收旧边路会话记录，清理失败不阻断删除。删除会话还会软删其定时任务，并把排队中或未开跑的运行记录置为已取消，避免残留非终态行；边路任务提升时，旧边路会话的定时任务改为绑定新主会话，未开始的运行同样取消。后台修复 Job 每分钟扫描一次：对终态超过 2 分钟仍存在未完成执行或 Task 指针不一致的记录做幂等收敛，不新增尝试；完全缺失的任务记录和跨渠道归并仍属于后续阶段。执行历史清理 Job 每小时删除超过 90 天的终态尝试（`COMPLETED` / `FAILED` / `CANCELLED`），每个 Task 至少保留最近 200 次，并同步删除对应 Trigger；`WORKING` / `BLOCKED` 不在清理范围内。二期在 `EXECUTION_WAIT_PERSISTENCE_ENABLED=true` 时把提问 / 工具审批旁路写入 `execution_wait`；`EXECUTION_LEASE_ENABLED=true` 时以 `agent_execution_lease` 为每个 Session 的当前执行提供唯一归属与 fencing：普通启动先检查 `PENDING` 等待，终态结算校验 token，崩溃恢复按过期租约接管并失败关闭旧尝试。恢复后的等待只投影为 `BLOCKED` 的只读通知（`pendingWait.recovered=true` / `actionable=false`），桌面聊天页与执行记录详情只展示类型、脱敏摘要与到期时间，不提供审批、拒绝、回答或提交入口，也不重建原 Agent Loop 调用栈。等待旁路写入、清理与恢复投影失败只降级告警；执行门禁与租约查询失败按 fail-closed 拒绝新执行，避免数据库不可用时无归属裸跑。使用前需由现有 Flyway 机制应用 V179 / V195 / V198 / V200 / V201 迁移。

接口、CLI 参数及限制见 [执行任务记录](skills/mao-cli/reference/task.md)，实现边界见 [第一期技术方案](docs/plan/2026-11-03-super-agent-task-domain-technical-design.md)、[执行记录界面方案](docs/plan/2026-11-03-task-execution-center-design.md)、[等待状态方案](docs/plan/2026-11-03-task-waiting-state-design.md)、[执行入口与取消方案](docs/plan/2026-11-03-task-execution-lifecycle-design.md)、[恢复执行登记方案](docs/plan/2026-11-04-persistent-execution-recovery-design.md)、[记录修复 Job 方案](docs/plan/2026-11-05-task-record-repair-design.md)、[执行历史保留方案](docs/plan/2026-11-05-task-execution-retention-design.md)、[任务域会话删除回收方案](docs/plan/2026-11-05-task-session-cleanup-design.md) 和 [二期等待状态与执行租约方案](docs/plan/2026-11-05-task-domain-phase2-technical-design.md)。

## 架构

<p align="center">
  <img src="docs/assets/mao-architecture-tech.jpeg" alt="Mao 技术架构：客户端经 REST / WebSocket 进入 NestJS 后端与 Agent Harness，工具在 CLOUD 或 LOCAL 执行边界上落地" width="960" />
</p>

生产环境单域名分流：桌面 `/`、管理后台 `/admin/`、API `/api/`、上传 `/uploads/`。

## 怎么用

日常路径很短：

```
管理员：配模型 → 建 Agent → 开账号 / 配权限
用户：选 Agent → 选 CLOUD 或 LOCAL → 选工作区 → 描述目标 → Agent 调工具做事
```

- **CLOUD**：浏览器、安卓、iOS、飞书、微信都能用；文件和命令跑在服务器工作区。
- **LOCAL**：Electron 或 `mao-agent --local`；改的是你电脑上的目录，高风险操作可审批。
- **拆活**：复杂任务用边路任务或子代理；重复劳动用定时任务，完成时钉钉 / 飞书 / 微信通知。
- **不漏结果**：任务完成 / 失败、提问待答、审批待办、子代理回传都会进顶栏「任务收件箱」，点铃铛查看并一键跳回会话；可在「消息通知 → 站内收件箱」按类型开关。
- **每日运营摘要**：默认每天 09:30 汇总昨天的任务成败、定时任务、哨兵触发、审批挂起、Token 成本与开放接口调用，写进收件箱（配了出站订阅可同步推送）；在「设置 → 消息通知 → 每日运营摘要」改推送时间、开关，或立即试发昨日摘要。
- **开放接口**：在「设置 → 开放接口」签发 API Token 或用入站 Webhook 触发器把外部系统（CI、客服工单、自建脚本）接入 Agent；Token 明文加密留存，可随时用列表里的「复制 Token」再次获取；外部系统超时重投时可带 `Idempotency-Key` / `X-Mao-Event-Id`，同一事件只执行一次，重复响应带 `deduplicated: true`；三类程序化触发在创建或复用会话前统一校验来源绑定与资源状态，准入未通过返回 403 / `3054`，准入依赖异常失败关闭为 503 / `3055`；触发器绑定的会话删除后自动回退为每次新建会话，历史残留首次触发也会自动解绑重试；超过 2 小时仍无终态且队列已无待执行消息的流水会自动收敛，避免重复请求永久停在 `processing`；需要把结果推回自建系统时配出站事件订阅，投递记录保留 90 天并自动清理。页面顶部的「接口文档」卡片可查阅完整调用说明，或下载 / 复制 Markdown 交给外部系统。详见 [skills/mao-cli/reference/open-api.md](skills/mao-cli/reference/open-api.md) 与 [自动收敛设计](docs/plan/2026-11-05-open-call-log-repair-design.md)。
- **信号哨兵**：在「设置 → 信号哨兵」盯一个外部接口（汇率、库存、发布状态、接口健康度）或一段 Shell 脚本（项目工作区相对路径，bash 执行、stdout 为判定值，超时 5~300 秒，非零退出计失败），按间隔自动探测，判定值变化时自动开一次 Agent 会话处理；可暂停、可立即测试探针（HTTP 看状态码、脚本看退出码），失败自动退避、连续失败自动停用并站内提醒。触发方式可选「每次新建会话」或「复用会话」（接着同一个会话聊，适合需要记住上次结论的场景），也可基于已有哨兵一键复制。终端用户可用 `mao signal-watcher` 命令行完成同样的新建 / 修改 / 启停 / 轮询记录查询 / 探针试跑；管理后台可按 `signal:read` 只读查看全站哨兵的配置详情（含探针类型、脚本路径与超时）与轮询记录（含脚本退出码）。哨兵产生的会话归入任务面板独立的「信号哨兵」分组，不计未读但通知照常。详见 [skills/mao-cli/reference/signal-watcher.md](skills/mao-cli/reference/signal-watcher.md)。
- **自定义 HTTP 工具**：在「设置 → 我的工具」把自己的 HTTP 接口封装成 Agent 可调用的工具——填端点 URL、方法、参数、固定请求头（Token 等敏感值加密存储）即可；Agent 按需查询参数并调用，请求由服务端直连目标地址（**无审批确认**，只封装可信端点），保存前可先「测试调用」实调一次看原始响应。默认拒绝访问内网地址，需要时由管理员按网段放行。详见 [skills/mao-cli/reference/user-tool.md](skills/mao-cli/reference/user-tool.md)。
- **环境变量**：设置 → 环境变量维护个人全局变量；右侧「任务」面板的工作区区块点「环境变量」查看当前会话生效变量（按来源分组）并维护当前工作区变量。优先级「工作区 > 用户全局 > 系统全局」，`PATH` / `HOME` / `MAO_TOKEN` 等平台保留键不可配置；值加密存储、保存后不回显，编辑备注时无需重填值（留空保留原值），最多 5 秒对新命令生效（已打开的交互终端需重开）。管理员在系统设置 → Shell 环境变量下发全站变量。

完整手册见 [USER_GUIDE.md](USER_GUIDE.md)。上线检查清单见 [business_process.md](skills/mao-cli/business_process.md)。

## 快速开始

先把服务跑起来，再打开网页。两条路：

| | 怎么跑 | 跑起来之后打开 |
|---|--------|----------------|
| **Docker** | Docker 20.10+（含 Compose v2），`docker compose up -d --build` | 工作台 `http://<host>/` · 管理后台 `http://<host>/admin/` |
| **本地** | Node.js 22+、MySQL 8、起 backend / admin / desktop | 工作台 `http://localhost:5201` · 管理后台 `http://localhost:5200/admin/` |
| **服务器** | Linux + Nginx + HTTPS，仓库 `/opt/mao`，数据 `/opt/mao-data` | 工作台 `https://your-mao.example.com/` · 管理后台 `https://your-mao.example.com/admin/` |

### 1. Docker Compose 一键部署

不想手工装 Node / Nginx / MySQL 时，直接在仓库根起完整栈（MySQL 8 + 后端 + 工作台 + 管理后台 + 入口 Nginx）：

```bash
git clone https://github.com/yupengsheng/mao.git
cd mao
docker compose up -d --build
```

打开工作台 `http://<host>/`、管理后台 `http://<host>/admin/`（初始 `admin` / `admin123`，登录后立即改密码并配置模型 Key）。安全密钥由后端首次启动自动生成并存进 `mao-secrets` 卷；数据全在 named 卷，升级只需 `git pull && docker compose up -d --build`。端口、MySQL 密码、外层反代与容器隔离的调整见 [Docker Compose 部署](skills/mao-cli/reference/deploy.md#docker-compose-一键部署)。

### 2. 本地运行

需要 Node.js 22+、MySQL 8.x，以及编译 `node-pty` 的 C/C++ 工具链。逐步说明见 [install.md](skills/mao-cli/reference/install.md)。

```bash
git clone https://github.com/yupengsheng/mao.git
cd mao
mysql -e "CREATE DATABASE mao CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;"

cd backend-ts && npm install && npm run start:dev   # :9080
cd admin && npm install && npm run dev              # 管理后台
cd desktop && npm install && npm run dev            # 工作台
```

Electron LOCAL（本机目录与工具审批）：`cd desktop && npm run dev:electron`。

### 2. 服务器部署

1. 准备 Linux、Node 22+、Nginx、MySQL 8，克隆到 `/opt/mao`，创建 `/opt/mao-data`
2. 构建 backend、admin、desktop，写好 `backend-ts/.env`（JWT、数据库、数据目录）
3. 启动后端，配置 Nginx + HTTPS（桌面 `/`、管理后台 `/admin/`、API `/api/`）
4. 登录管理后台，**立刻改掉默认密码**，再配真实模型 Key——顶栏的就绪横幅会逐项提醒这三步，全绿即就绪

完整步骤与升级见 [deploy.md](skills/mao-cli/reference/deploy.md)，环境变量见 [config.md](skills/mao-cli/reference/config.md)。

### 3. 打开网页

| 入口 | 本地 | 服务器 |
|------|------|--------|
| 工作台（对话、任务、工作区） | http://localhost:5201 | `https://your-mao.example.com/` |
| 管理后台（模型、Agent、用户） | http://localhost:5200/admin/ | `https://your-mao.example.com/admin/` |

默认管理员 `admin` / `admin123`（对外暴露后立刻改密）。先到管理后台 **模型管理** 换成真实 API Key，否则无法对话；然后在工作台选 Agent、建任务、描述目标。CLOUD 任务在浏览器里就能跑，用法见 [桌面端手册](skills/mao-cli/reference/desktop.md)。

### REST 运维（可选）

```bash
cd skills/mao-cli && npm install . -g
mao auth login --username admin --password '<your-password>'
mao agent list
```

`mao` 管配置与元数据，不负责对话。日常使用请打开工作台网页。

## 客户端与通道

| 入口 | 用途 |
|------|------|
| [管理后台](skills/mao-cli/reference/admin.md) | 模型、Agent、用户角色、Skill、MCP、审计、用量、预算 |
| [桌面 Web](skills/mao-cli/reference/desktop.md) | 日常任务与对话（CLOUD） |
| [Electron](skills/mao-cli/reference/electron.md) | LOCAL 本机工具、图形审批、LOCAL 附件、托盘 / 系统通知 / 全局快捷键（需自行打包，无官方签名安装包） |
| [安卓](skills/mao-cli/reference/android.md) | Capacitor 壳远程加载 Web，仅 CLOUD |
| [iOS](skills/mao-cli/reference/ios.md) | Capacitor 壳远程加载 Web，仅 CLOUD；需 Xcode / Apple 签名，分发走 TestFlight / App Store / Ad Hoc |
| [mao-agent](skills/mao-cli/reference/mao-agent.md) | 终端 REPL / CI（`-p`） |
| [飞书机器人](skills/mao-cli/reference/feishu-bot.md) | 私聊或群里 @ 机器人 |
| [钉钉机器人](skills/mao-cli/reference/dingtalk-bot.md) | 私聊或群里 @ 机器人 |
| [微信 Bot](skills/mao-cli/reference/weixin.md) | 扫码绑定后在微信里对话 |
| [Embed SDK](skills/mao-cli/reference/embed-sdk.md) | 内部网页嵌入对话浮窗，可操作当前页面 |

页面嵌入最小例子（把域名换成你的站点）：

```html
<script src="https://mao.example.com/embed/mao-chat.js"></script>
<script>
  MaoChat.init({
    serverUrl: 'https://mao.example.com',
    agentId: 1,
    getToken: () => fetch('/your-backend/embed-token').then(r => r.json()).then(d => d.accessToken),
    context: () => ({ page: location.pathname }),
  });
</script>
```

公司 SSO、页面操作授权与安全边界见 [embed-sdk.md](skills/mao-cli/reference/embed-sdk.md)，不要把 `agentId` 当成权限控制。

## 文档

产品说明的正文在可独立分发的 [`skills/mao-cli/`](skills/mao-cli/SKILL.md)：

| 文档 | 说明 |
|------|------|
| [project.md](skills/mao-cli/reference/project.md) | 定位、架构、特性、与 Codex 对比 |
| [install.md](skills/mao-cli/reference/install.md) / [deploy.md](skills/mao-cli/reference/deploy.md) | 本地开发 / 生产部署 |
| [config.md](skills/mao-cli/reference/config.md) | 环境变量、数据目录、默认账号 |
| [USER_GUIDE.md](USER_GUIDE.md) | 各端使用手册索引 |
| [troubleshooting.md](skills/mao-cli/reference/troubleshooting.md) | 排障 |
| [CHANGELOG.md](CHANGELOG.md) | 发版说明 |
| [docs/plan/2026-05-20-technical-design.md](docs/plan/2026-05-20-technical-design.md) | 早期技术方案（部分已过时，以源码与 mao-cli 为准） |

## 开发

```bash
cd backend-ts && npm test && npm run build
cd admin && npm run build
cd desktop && npm run build
cd agent-cli && npm test
cd sdk/embed && npm test && npm run build
```

根目录 `npm test` 为 Playwright E2E。首次运行前执行 `bash scripts/e2e-setup.sh` 搭建隔离环境（本地 MySQL 建 `mao_e2e` 库 + 迁移 + 种子数据）；之后测试会自动拉起隔离后端(:9180)与 admin/desktop dev server，跑完自动退出，不会触碰线上 9080。贡献方式见 [CONTRIBUTING.md](CONTRIBUTING.md)；AI 辅助开发见 [AGENTS.md](AGENTS.md)。

## 参与贡献

欢迎 Issue 与 PR。开始前请读 [CONTRIBUTING.md](CONTRIBUTING.md)。

- Bug / 功能 — [GitHub Issues](https://github.com/yupengsheng/mao/issues)
- 安全漏洞 — [SECURITY.md](SECURITY.md)，请勿公开披露

暂不接受：官方托管 / SaaS 化、界面国际化、官方签名 Electron 包分发。

## 许可证

[MIT License](LICENSE) — Copyright (c) 2026 Mao Contributors
