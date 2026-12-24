# llm-call — LLM 调用流水

## 用途

查询逐次 LLM 调用明细（场景、模型、Token、耗时、成败）。与 `analytics summary` 的聚合报表互补。

结果三态：**成功 / 失败 / 取消**。用户点「停止」产生的取消（`errorMessage` 含 `Cancelled by user`）不是失败——不计入失败数，也不进成功率分母；筛选时 `--success false` 只查纯失败，取消用 `--cancelled true` 单查。

## 保留期

调用流水不是永久数据。后台每小时按「系统设置 → 平台与运维 → 用量 → LLM 调用流水保留天数」（设置键 `usage.llmCallRetentionDays`）分批清理过期记录：

- 默认保留 180 天，最低 90 天；低于 90 天的旧配置或直接写库值在读取时按 90 天执行，设置接口也会拒绝小于 90 天的值。
- 单批最多删除 5000 条、单轮最多 20 批；达到上限的剩余记录留到下一小时继续清理。
- 清理幂等，多实例重复执行安全；异常只记录日志，不阻断服务。
- 被清理的调用不可恢复，列表、分页总数、用量分析报表与运行轨迹中的对应调用都会从查询结果中消失；会话消息与任务记录不随之删除。运行轨迹工具明细来自 `session_activity`，另有独立保留期（默认 180 天、最低 90 天，后台每小时清理），两者保留期不一致时可能出现「有调用、无工具明细」或反之。
- 自定义日期范围仍可查询保留期之前的日期，但只会返回仍在库中的记录，不会因为超期而报错；日期必须是真实公历日，`2026-02-31`、非闰年 `2026-02-29`、`2026-13-01` 会被视为非法入参。

## 命令选择

| 场景 | 命令 |
|------|------|
| 当前用户自己的调用 | `llm-call me` |
| 管理员查全站 | `llm-call list` |

`session_progress` 是执行进展播报的旁路调用场景；它不写入会话消息，但会计入 LLM 调用流水，便于查看播报次数、模型与耗时。

## 命令：llm-call me

`GET /llm-calls/me`

| 参数 | 必填 | 类型 | 默认 | 含义 |
|------|------|------|------|------|
| `--page` | 否 | 整数 | 1 | 页码 |
| `--size` | 否 | 整数 | 20 | 每页条数（最大 100） |
| `--scene` | 否 | 字符串 | | 场景：`agent` / `compaction` / `session_title` / `git_commit_message` / `danger_assess` / `voice_synthesis` / `feishu_summarize` / `connectivity_test` / `session_progress` |
| `--success` | 否 | 布尔 | | 仅成功或失败（`false` 为纯失败，不含取消） |
| `--cancelled` | 否 | 布尔 | | 取消筛选：`true` 只查用户取消，`false` 排除取消 |
| `--session-id` | 否 | 整数 | | 会话 ID |
| `--model-id` | 否 | 整数 | | 模型 ID |
| `--start-date` | 否 | `YYYY-MM-DD` | | 开始日期 |
| `--end-date` | 否 | `YYYY-MM-DD` | | 结束日期 |

## 命令：llm-call list

`GET /admin/llm-calls`（需 `llm-call:read`）

额外支持 `--user-id`、`--agent-id`；`--cancelled` 同 `llm-call me`。

## 用户端用量汇总与趋势（我的用量抽屉）

桌面/Web 顶栏「我的用量」抽屉的数据源，仅需登录、按 JWT userId 过滤、无额外权限码：

| 接口 | 用途 |
|------|------|
| `GET /llm-calls/me/summary?range=last30` | 窗口总账（调用数/成败/token 四项/成本）+ 按模型 + 按场景 + 按 Agent |
| `GET /llm-calls/me/trends?range=last30&granularity=day` | 趋势序列（按天/小时分桶） |

- `range`：统计周期，取值 `today` / `yesterday` / `week` / `lastWeek` / `month` / `lastMonth` / `last7` / `last30` / `custom`，参数缺失时回落 `last30`（客户端抽屉默认传 `today`）；均为 Asia/Shanghai 日历口径（本周按周一起算，本月从 1 号起算至今天）。`lastWeek` 为上一个完整自然周（周一至周日），`lastMonth` 为上一个完整自然月。
- `startDate` / `endDate`：自定义周期（`range=custom`）的起止日，格式 `YYYY-MM-DD`，且必须是真实公历日，闭区间含首尾全天；两个参数只在 `range=custom` 时读取，其他周期传了也忽略。缺失、格式或真实日期非法、起晚于止时回落 `last30`。调用流水列表的起止日期同样按真实公历日校验，非法边界按未传处理。
- `granularity`：`day`（默认）或 `hour`；客户端对今日/昨日自动传 `hour`。`hour` 桶在窗口含今天时不超过当前整点，窗口已结束（如昨日）则补满全天 24 个整点。
- 趋势由后端补零：返回的 `buckets[]` 是连续完整序列，无数据时段为 0，前端不做日期运算。每桶字段 `{ bucket, callCount, failCount, cancelledCount, promptTokens, cachedTokens, totalTokens, cost }`，`promptTokens`/`cachedTokens` 支撑前端算每个时间点的缓存命中率。`failCount` 不含取消，取消数看 `cancelledCount`。
- 成本口径：`SUM(cost_micros)/1e6`，未配价的调用不计入（总账 cost 可能为 0）。
- CLI 暂无子命令封装这两个接口（由客户端「我的用量」抽屉直接消费）；需要脚本化时用 curl 带 JWT 调 `GET {base}/api/v1/llm-calls/me/summary?range=today`。

## 返回字段

| 字段 | 说明 |
|------|------|
| `records[]` | 调用记录 |
| `total` / `page` / `size` | 分页 |

单条记录主要字段：`createdAt`、`userId`、`sessionId`、`agentId`、`modelName`、`provider`、`scene`、`stream`、`promptTokens`、`completionTokens`、`cachedTokens`、`totalTokens`、`requestBytes`、`firstTokenMs`、`durationMs`、`success`、`errorMessage`、`cancelled`，以及 `costMicros`（单次调用成本快照，**微单位** = 成本单位×1e6；模型未配价格或只配一个方向时为 `null`，`0` 表示该模型被配成免费）。价格在调用写入时快照，之后改价不影响历史行；管理后台「调用流水」页与 CSV 导出里的「成本」列为成本单位（`costMicros/1e6`）。流被上游截断或用户取消时，若用量已经返回，失败行仍按这些 token 计价。非流式调用（飞书摘要、连通性测试等）同样从上游响应读取真实 token 并按快照价格计价，上游未返回用量时才记空、成本记 0。飞书群聊溢出摘要（`feishu_summarize`）记在会话所用模型上，归属本次触发整理的发言者；无法确定时回退会话归属人。`createdAt`、`userId`、`sessionId`、`agentId`、`modelName`、`provider`、`scene`、`stream`、`promptTokens`、`completionTokens`、`cachedTokens`、`totalTokens`、`requestBytes`、`firstTokenMs`、`durationMs`、`success`、`errorMessage`、`cancelled`，以及 `costMicros`（单次调用成本快照，**微单位** = 成本单位×1e6；模型未配价格或只配一个方向时为 `null`，`0` 表示该模型被配成免费）。价格在调用写入时快照，之后改价不影响历史行；管理后台「调用流水」页与 CSV 导出里的「成本」列为成本单位（`costMicros/1e6`）。流被上游截断或用户取消时，若用量已经返回，失败行仍按这些 token 计价。非流式调用（飞书摘要、连通性测试等）同样从上游响应读取真实 token 并按快照价格计价，上游未返回用量时才记空、成本记 0。飞书群聊溢出摘要（`feishu_summarize`）记在会话所用模型上，归属本次触发整理的发言者；无法确定时回退会话归属人。

`requestBytes`：该次 chat/stream 的请求体估算字节数，与会话压缩的体积判断同一口径（不含 HTTP 头）。`null` 表示未记录：升级前的历史行，以及图片生成（不经 chat 适配器）。管理后台调用流水、CSV（列名「请求体(字节)」，空单元格表示未记录）、桌面「我的用量」明细和运行轨迹「计时与元信息」都会展示；界面把字节数格式化成 B/KB/MB，未记录显示为空或破折号。


`cancelled`（0/1，读时按 `errorMessage` 是否含 `Cancelled by user` 派生，历史行同样生效）：1 = 用户点「停止」取消，此时 `success` 仍为 0，但展示与统计都按「取消」而非「失败」计。

`summary` 返回 `{ range, totals: { callCount, successCount, failCount, cancelledCount, promptTokens, completionTokens, cachedTokens, totalTokens, cost, decodeTokens, decodeMs }, byModel[], byScene[], byAgent[] }`；`byModel[]` 行为 `{ modelId, modelName, callCount, failCount, cancelledCount, promptTokens, completionTokens, totalTokens, cost }`，`byScene[]` / `byAgent[]` 行为 `{ scene|agentId, agentName, callCount, failCount, cancelledCount, totalTokens, cost }`（`agentId`/`agentName` 为 null 分别表示无归属调用与已删 Agent）；`trends` 返回 `{ range, granularity, buckets: [{ bucket, callCount, failCount, cancelledCount, promptTokens, cachedTokens, totalTokens, cost, decodeTokens, decodeMs }] }`。所有 `failCount` 均已剔除取消；「我的用量」抽屉的成功率分母 = 调用数 − 取消数。`decodeTokens` / `decodeMs`（0.0.364 起）是输出速度的聚合原料：只累计「可解码」调用（流式且首字不晚于结束、有输出），前端按 `decodeTokens ÷ (decodeMs/1000)` 得窗口加权平均速度，历史数据同样可算。

## 示例

```bash
mao llm-call me --page 1 --size 20 --raw
mao llm-call list --scene agent --start-date 2026-09-01 --end-date 2026-09-15
```
