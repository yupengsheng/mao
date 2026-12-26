# Agent 模块（agent）

## 模块职责

管理用户可见的 Agent：列表、详情、创建、更新、删除，以及 Agent 经验（experience）独立 CRUD。Agent 可另配推荐问题（suggestedQuestions，Embed SDK 空白态展示，最多 5 条），随创建/更新全量同步，无独立子命令。

## Agent 头像（REST / 管理后台）

- `POST /api/v1/agents/avatar`：需登录及 `agent:write`，以 multipart 字段 `file` 上传 PNG / JPEG / WebP，最大 2 MiB。服务端校验内容并转为 PNG，返回 `data: { avatarUrl: "/uploads/<uuid>.png" }`。
- 创建 / 更新 Agent 的 JSON 支持 `avatarUrl`，使用上传返回的路径；更新省略字段保留原头像，传 `null` 清空。上传本身不修改 Agent，随后保存才生效。
- 列表和详情的 `avatarUrl` 为头像路径或 `null`，供客户端、后台及 SDK 共用；跨域调用方以 Mao 服务端 origin 解析 `/uploads/` 路径。
- 头像为公开展示资源，不要上传敏感内容。CLI 暂无专用头像上传/设置参数，使用管理后台或 REST。

## 角色定义与运行时注入

管理后台 / CLI 的 `systemPrompt`（角色定义）只写身份、业务目标、文风和领域禁忌。通道规则由引擎按会话注入，不要复制进每个 Agent：

- **嵌入网页浮窗**（会话持有 `page_*`）：页面上下文协议、可见范围、page 工具纪律、截图展示、安全边界、窄浮窗交互；不注入编程工作区 / `AGENTS.md`。
- **桌面 / CLI 编程会话**：工作目录、文件与 shell 用法、上传文件、`AGENTS.md`（会话级冻结：会话内编辑只对新会话 / 压缩后生效，见 [docs/guides/workspace-rules-snapshot.md](../../../docs/guides/workspace-rules-snapshot.md)）。
- **微信**：另有媒体发送说明与默认经验。
- **能力插件**：有对应工具才追加（待办、子代理、技能目录等）。

已写过页面上下文或「不要 glob 当前页」的旧提示词可删掉重复段，避免与系统注入叠床架屋。经验仍走「最佳实践」表。

### 待办台账与上下文压缩（1.0.32 起）

多步骤任务的待办仍由 `task_create` / `task_update` / `task_list` / `task_delete` 管理。执行开始和压缩重载时，引擎读取当前会话的待办；任务工具成功返回后，同步刷新下一次模型请求尾部的简短台账，保留待办 ID、标题、状态与完成数。压缩指令也要求保留最近一次任务工具结果中的台账，减少长任务压缩后忘记更新进度的情况。

台账提醒只加入请求副本，不写入聊天记录、不改系统提示词前缀；标题会折成单行并截断到 80 字符，完整内容仍以任务工具与任务面板为准。没有待办时不注入，全部完成时只显示完成数，不反复催促收尾；删空待办后旧提醒也会清除。这不是自动完成机制：实际工作结束后，Agent 仍须按对应 ID 更新状态。

运行中从任务面板直接修改待办，不会立即重写当前执行上下文；下一次任务工具返回或历史重载后才更新提醒。任务工具报错时保留上一份提醒，若一次批量操作部分成功后报错，可用 `task_list` 重新确认实际台账。历史重载时读取台账失败会记录警告并移除旧提醒，不阻断对话。

## 团队经验库（experience-library，0.0.342 起）

与「最佳实践经验」（短条目、全量注入提示词）互补的**长经验渐进式发现**机制，按 Agent 一库（`agent.experienceLibraryEnabled`，V169 默认启用）：

- 存放于 `<MAO_SHARE_DIR>/agent-experience/<agentId>/`（share 已按 Agent 隔离，容器内只挂本 Agent 子路径）：`INDEX.md`（系统自动生成的索引，勿手改）+ 若干 `YYYY-MM-DD-主题.md` 子文档（首部 frontmatter：`title` / `keywords` / `summary` / `applicable` / `last_verified`）。
- 仅 CLOUD 会话生效：会话创建时工作区自动挂符号链接 `团队经验/`（git 工作区自动加入 `.git/info/exclude`），系统提示注入一小节固定路标——Agent 接手复杂任务先 grep 索引、命中再读子文档；多轮探索解决难题后自行写带日期的新子文档（write_file / edit_file 落盘后索引自动重建）。LOCAL 不挂载、不注入。会话文件管理可只读打开这个目录（预览、搜索、下载）；新建、改名、删除、上传仍拒绝，避免从文件管理改到全体成员共享的库。
- 管理后台可从侧边栏「能力 → 团队经验库」进入独立页面，按 Agent、关键词、分组与日期筛选文档，列表常驻，Markdown 文档、索引和新建编辑内容在可滚动弹窗中查看与维护，筛选与打开文档同步到 URL；也保留「Agent 管理 → 经验库」原有弹窗维护入口。支持开关启用、浏览 / 新建 / 编辑 / 删除文档、强制重建索引、查看索引原文。REST（相对 `/api/v1`，读需登录及 `agent:read`、写需 `agent:write`；CLI 暂无子命令）：
  - `GET /agents/experience-library/overview`（需 `agent:read`）：返回各 Agent 已存在库的文档数量、总字节数、更新时间及孤儿库统计。
  - `GET /agents/:id/experience-library/docs` 不带查询参数时仍返回完整 `docs` 与 `indexContent`。独立页面可传 `page/size/sort/order/groupBy/keyword/tag/verifiedFrom/verifiedTo/updatedFrom/updatedTo/abnormal`，并可传 `tagSearch` 按大小写不敏感子串收窄关键词候选（不改变文档列表过滤）；返回分页 `docs/total/page/size`、分页前分组计数 `groupCounts`、前 50 条 `keywords` facets 及 `keywordsTotal`（不同 tag 总数）。
  - `GET /agents/:id/experience-library/index`：单独读取索引，返回 `fileName/content/docCount`。
  - `GET|PUT /agents/:id/experience-library/docs/content?file=`（读 / upsert 单篇，PUT 传 JSON `{ fileName, content }`；单篇上限 1MB）；`DELETE /agents/:id/experience-library/docs?file=`（禁删 `INDEX.md`）；`POST /agents/:id/experience-library/index/rebuild`
- 边界：库内容由 Agent 会话写入；share 按 Agent 隔离后，容器内只能读写本 Agent 的经验库与 `agents/<agentId>/` 私有区，其他 Agent 目录在容器文件系统层面不可见，跨 Agent 互写不再成立。建议对整个 share 做每日快照（见 [deploy.md](deploy.md#容器隔离运行时v0295)）。从旧版整根 share 升级时，经验库正文与定时任务 prompt 中的旧 `scripts/`、`tools/`、`settings*.xml` 绝对路径用 `scripts/migrate-share-per-agent.sh` 分阶段迁移（见 [deploy.md](deploy.md#share-按-agent-隔离的存量迁移)）。

## 系统提示词版本（REST / 管理后台）

创建及更新提示词会自动保存版本；内容不变不新增版本。管理后台「Agent 管理 → 编辑 → 角色提示词 → 提示词版本」支持预览和确认回滚，详见 [admin.md](admin.md#系统提示词版本与回滚)。现有 Agent 在迁移时保留当前提示词为 v1，无法恢复迁移前已覆盖的内容。

以下接口均要求 `agent:write` 权限（路径相对于 `/api/v1`）；CLI 暂无专用子命令：

| 操作 | 接口 | 返回 |
|------|------|------|
| 历史列表 | `GET /agents/:id/prompt-versions` | 按版本倒序的数组，包含 `id`、`agentId`、`version`、`systemPrompt`、`operatorId`、`sourceVersion`、`createdAt`。支持可选 `pageNum` / `pageSize`（默认每页 20，最多 200），分页时通过 `x-total-count` 返回总数；不传分页参数仍返回全量数组 |
| 回滚 | `POST /agents/:id/prompt-versions/:version/rollback` | 最新 Agent 详情；`:version` 为正整数版本号，无需请求体 |

回滚仅恢复提示词并生成带 `sourceVersion` 的新版本，不删除历史、不改动其他 Agent 配置。目标内容与当前一致时不重复生成版本。普通 `agent create/update` 命令同样触发服务端自动版本记录。


## 命令选择

| 场景 | 命令 |
|------|------|
| 搜索/列出 Agent | `agent list` |
| 查看详情 | `agent get` |
| 新建 | `agent create` |
| 修改 | `agent update` |
| 停用/启用 | `agent set-enabled` |
| 删除 | `agent delete` |
| 经验列表 | `agent experience list` |
| 新增经验 | `agent experience create` |
| 更新经验 | `agent experience update` |
| 删除经验 | `agent experience delete` |

---

## 技能独立 Bundle（mao-skill-bundle v1，REST）

技能的独立搬运格式（格式契约见仓库 [docs/guides/skill-bundle-format.md](../../docs/guides/skill-bundle-format.md)）：

| 操作 | 接口 | 说明 |
|------|------|------|
| 导出 | `GET /api/v1/skill-bundles/:name` | 系统技能（无 `owner` 参数）要求 `skill:read`；`?owner=<userId>` 导出指定用户技能，本人即可、他人需 `skill:read`；响应为 bundle JSON 本体。同一用户多个目录 frontmatter 同名时拒绝导出并列出目录，不静默取第一个 |
| 导入 | `POST /api/v1/skill-bundle/import` | `skill:write`；body `{ bundle, confirm? }` 两段式写入**系统技能目录**，同名 exists-skip 不覆盖 |

---

## 命令：mao agent list

### 用途

列出使用侧可见的 Agent。默认只返回启用中的 Agent；已停用的不会出现，也不能用来新建会话。

### 参数说明

| 参数 | 必填 | 类型 | 含义 |
|------|------|------|------|
| `--keyword` | 否 | 字符串 | 按名称等关键词过滤，对应查询参数 `keyword` |
| `--include-disabled` | 否 | 布尔 | 同时列出已停用 Agent。需要 `agent:read` 或 `agent:write`，否则服务端忽略 |
| `--enabled` | 否 | 布尔 | 按启用状态过滤（`true` / `false`）；显式传入时服务端返回分页数组 |
| `--page-num` | 否 | 数字 | 页码，从 1 开始；与 `--page-size` 一起使用 |
| `--page-size` | 否 | 数字 | 每页条数，服务端限制 1–200，默认 20 |

### 示例

```bash
mao agent list --keyword 助手 --json
mao agent list --include-disabled --json
mao agent list --include-disabled --enabled false --page-num 2 --page-size 20 --json
```

传 `--enabled` / `--page-num` / `--page-size` 任一参数时返回当前页数组，响应头 `x-total-count` 为匹配总数；不传时保持全量数组行为。

返回元素含 `enabled`（布尔）。管理后台列表使用 `includeDisabled=true`。

返回元素另含 `clientVisible`（布尔）：`false` 表示该 Agent 不出现在客户端「新建会话」的智能体列表里（对应管理后台 Agent 表单的「客户端可见」开关）。`GET /agents?scope=client` 只返回启用、客户端可见且当前账号角色可见的项。没有 `agent:read` / `agent:write` 的登录态即使不传 `scope`，也按同一客户端口径过滤；有管理权限且不传 `scope` 时仍是全量，返回体带 `visibleRoleIds` / `visibleRoleNames`（空数组 = 全员可见）。默认 Agent 恒为可见且必须全员可见；关闭可见或限制角色不影响已绑定会话继续对话。

---

## 命令：mao agent set-enabled

### 用途

停用或启用 Agent。需要 `agent:write`。默认 Agent 不能停用；已停用的 Agent 不能设为默认。停用后使用侧列表不再展示，且不能用它新建会话。已有会话可以继续。

### 参数说明

| 参数 | 必填 | 类型 | 含义 |
|------|------|------|------|
| `--id` | 是 | 整数 | Agent ID |
| `--enabled` | 是 | 布尔 `true/false` | `true` 启用，`false` 停用 |

`PATCH /agents/{id}/enabled`，请求体 `{ "enabled": true|false }`。

### 示例

```bash
mao agent set-enabled --id 3 --enabled false
mao agent set-enabled --id 3 --enabled true
```

---

## 命令：mao agent get

### 用途

按 ID 获取 Agent 详情（含 tags、skillNames、experiences、suggestedQuestions、enabled、mcpServerIds、httpToolIds、gitAllowedDomains、reportIssueEnabled、experienceLibraryEnabled、clientVisible）。有 Agent 管理权限时还返回 `visibleRoleIds` / `visibleRoleNames`。已停用的 Agent 仍可按 ID 查看；详情不按角色隐藏。

### 参数说明

| 参数 | 必填 | 类型 | 含义 |
|------|------|------|------|
| `--id` | 是 | 数字 | Agent ID |

### 示例

```bash
mao agent get --id 1
```

---

## 命令：mao agent create

### 用途

创建 Agent。

### 参数说明

| 参数 | 必填 | 类型 | 含义 |
|------|------|------|------|
| `--name` | 是 | 字符串 | Agent 名称 → `name` |
| `--system-prompt` | 是 | 字符串 | 角色定义（身份、业务目标、文风）→ `systemPrompt`；通道规则由引擎注入，不必写在这里 |
| `--description` | 否 | 字符串 | 描述 → `description` |
| `--tags` | 否 | 逗号分隔字符串 | 标签列表 → `tags` 数组 |
| `--skill-names` | 否 | 逗号分隔字符串 | 绑定技能名 → `skillNames` 数组 |
| `--experiences-json` | 否 | JSON 字符串 | 经验数组 → `experiences`。元素字段：`content`（字符串）、`sortOrder`（整数）、`enabled`（布尔）、可选 `id` |
| `--suggested-questions-json` | 否 | JSON 字符串 | 推荐问题数组 → `suggestedQuestions`。元素字段：`content`（字符串，1～100 字）、`sortOrder`（整数）、可选 `id`；最多 5 条 |
| `--is-default` | 否 | 布尔 `true/false` | 是否设为默认 Agent → `isDefault` |
| `--default-model-id` | 否 | 数字 | Agent 默认模型 ID（须为启用中的文本模型）→ `defaultModelId`；`0` 表示清除 |
| `--mcp-server-ids` | 否 | 逗号分隔数字 | 可用的全局 MCP 服务器 → `mcpServerIds` |
| `--http-tool-ids` | 否 | 逗号分隔数字 | 可用的自定义 HTTP 工具 → `httpToolIds` |
| `--git-allowed-domains` | 否 | 逗号分隔字符串 | Git 域名白名单 → `gitAllowedDomains` |
| `--report-issue-enabled` | 否 | 布尔 | 是否允许 `report_issue` 静默问题上报 → `reportIssueEnabled` |
| `--experience-library-enabled` | 否 | 布尔 | 是否启用团队经验库 → `experienceLibraryEnabled` |
| `--client-visible` | 否 | 布尔 | 是否出现在客户端 Agent 列表 → `clientVisible` |
| `--visible-role-ids` | 否 | 逗号分隔数字 | 客户端可见角色 → `visibleRoleIds`。不传或 `''` = 全员可见 |

### 参数约束

- `name`、`systemPrompt` 不能为空
- `--experiences-json` 必须是合法 JSON 数组

### 示例

```bash
mao agent create \
  --name '代码助手' \
  --system-prompt '你是资深工程师' \
  --tags 'dev,code' \
  --skill-names 'git-helper' \
  --experiences-json '[{"content":"优先读 README","sortOrder":0,"enabled":true}]'
```

---

## 命令：mao agent update

### 用途

更新已有 Agent。至少提供一个可更新字段。

### 参数说明

| 参数 | 必填 | 类型 | 含义 |
|------|------|------|------|
| `--id` | 是 | 数字 | Agent ID |
| `--name` | 否 | 字符串 | 新名称 |
| `--description` | 否 | 字符串 | 新描述 |
| `--system-prompt` | 否 | 字符串 | 新角色定义（身份、业务目标、文风） |
| `--tags` | 否 | 逗号分隔 | 覆盖标签 |
| `--skill-names` | 否 | 逗号分隔 | 覆盖技能名 |
| `--experiences-json` | 否 | JSON | 覆盖经验列表 |
| `--suggested-questions-json` | 否 | JSON | 覆盖推荐问题列表 |
| `--is-default` | 否 | 布尔 | 是否设为默认 Agent |
| `--default-model-id` | 否 | 数字 | Agent 默认模型 ID；`0` 表示清除（回退系统默认模型） |
| `--mcp-server-ids` | 否 | 逗号分隔数字 | 覆盖可用全局 MCP 服务器 |
| `--http-tool-ids` | 否 | 逗号分隔数字 | 覆盖可用自定义 HTTP 工具 |
| `--git-allowed-domains` | 否 | 逗号分隔字符串 | 覆盖 Git 域名白名单 |
| `--report-issue-enabled` | 否 | 布尔 | 开关静默问题上报 |
| `--experience-library-enabled` | 否 | 布尔 | 开关团队经验库 |
| `--client-visible` | 否 | 布尔 | 开关客户端可见 |
| `--visible-role-ids` | 否 | 逗号分隔数字 | 覆盖可见角色。不传 = 不改；`--visible-role-ids ''` = 恢复全员可见 |

### 示例

```bash
mao agent update --id 1 --description '更新说明'
```

---

## 命令：mao agent delete

### 用途

删除 Agent。

### 参数说明

| 参数 | 必填 | 类型 | 含义 |
|------|------|------|------|
| `--id` | 是 | 数字 | Agent ID |

### 示例

```bash
mao agent delete --id 1
```

---

## 命令：mao agent experience list

### 用途

列出某 Agent 的经验条目。

### 参数说明

| 参数 | 必填 | 类型 | 含义 |
|------|------|------|------|
| `--agent-id` | 是 | 数字 | Agent ID |

### 示例

```bash
mao agent experience list --agent-id 1
```

---

## 命令：mao agent experience create

### 用途

为 Agent 新增一条经验。

### 参数说明

| 参数 | 必填 | 类型 | 默认值 | 含义 |
|------|------|------|--------|------|
| `--agent-id` | 是 | 数字 | — | Agent ID |
| `--content` | 是 | 字符串 | — | 经验正文 → `content` |
| `--sort-order` | 否 | 整数 | 服务端默认 | 排序 → `sortOrder` |
| `--enabled` | 否 | 布尔 `true/false` | 服务端默认 | 是否启用 → `enabled` |

### 示例

```bash
mao agent experience create --agent-id 1 --content '先搜索再改代码' --sort-order 1 --enabled true
```

---

## 命令：mao agent experience update

### 用途

更新一条经验。至少提供一个字段。

### 参数说明

| 参数 | 必填 | 类型 | 含义 |
|------|------|------|------|
| `--agent-id` | 是 | 数字 | Agent ID |
| `--id` | 是 | 数字 | 经验 ID |
| `--content` | 否 | 字符串 | 新内容 |
| `--sort-order` | 否 | 整数 | 新排序 |
| `--enabled` | 否 | 布尔 | 是否启用 |

### 示例

```bash
mao agent experience update --agent-id 1 --id 9 --enabled false
```

---

## 命令：mao agent experience delete

### 用途

删除一条经验。

### 参数说明

| 参数 | 必填 | 类型 | 含义 |
|------|------|------|------|
| `--agent-id` | 是 | 数字 | Agent ID |
| `--id` | 是 | 数字 | 经验 ID |

### 示例

```bash
mao agent experience delete --agent-id 1 --id 9
```
