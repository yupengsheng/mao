# 浏览器回放与对象存储归档

## 模块职责

`browser-live` 负责 CLOUD 会话中的浏览器直播、录制和回放；用户可查看本人跨会话 / 单会话场次，管理端可跨用户只读查看。网页端输入注入、剪贴板粘贴和画质 / 帧率控制均由已认证的 WebSocket 上行到当前会话，控制帧不排队、不重试，断线后需由下一次输入或档位变化重新发送；开启归档后，本地 TTL 到期的场次先上传对象存储并完成 manifest 回读校验，成功后才删除本地文件。

LOCAL 会话的录制只在执行设备上，管理端和服务端不会代读；Electron 用户端仍可通过本机 IPC 查看。CLI 不封装本域，需脚本化时直接使用登录态 JWT 调 REST。

## 归档与保留

| 设置键 | 默认 | 语义 |
|---|---:|---|
| `harness.cleanup.browserReplayTtlDays` | 7 | 本地热存储保留天数，范围 0–365 |
| `browserReplay.archive.enabled` | `false` | 独立归档开关，不复用附件 `upload.storageMode` |
| `browserReplay.archive.provider` | 空 | `oss` / `cos` / `obs`，复用对应 provider 凭证 |
| `browserReplay.archive.bucket` | 空 | 归档 bucket；留空使用 provider bucket，建议独立私有 bucket |
| `browserReplay.archive.extraRetentionDays` | 90 | 本地删除后额外保留天数，范围 1–365 |

- TTL=0 表示不按天清理本地，也不会自动归档；已有归档仍按自身到期时间清理。
- 归档上传、timeline、manifest 校验或对象存储回读任一步失败，保留本地文件并退避重试；成功后才更新 CAS 状态并删除本地文件。
- provider、bucket 和对象前缀在首次创建归档任务时固化，切换配置不会迁移旧对象；旧归档过期前必须保留旧 provider 的完整凭证配置。
- 读取始终由后端代理对象存储，列表 / 时间轴带 `storage=local|archive` 和 `archived` 标记，不生成 public URL 或把签名 URL 返回给浏览器。

## 用户端端点

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/v1/browser-live/replays` | 本人跨会话列表；支持 `agentId`、`sessionId`、`keyword`、`range`、`dateFrom`、`dateTo`、`page`、`size`、`refresh` |
| GET | `/v1/sessions/:sid/browser-live/replays` | 当前用户单会话场次列表 |
| GET | `/v1/sessions/:sid/browser-live/replays/:liveId/timeline` | 时间轴；本地优先，归档兜底；不存在 404，归档不可用 503 |
| GET | `/v1/sessions/:sid/browser-live/replays/:liveId/frames/:seq` | 后端代理 JPEG 帧；不存在 404，归档网络 / 鉴权 / 5xx 返回 503 |

## 管理端端点

管理端接口要求 `session:read`，只允许查看 CLOUD 会话：

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/v1/admin/browser-replays` | 跨用户分页列表，支持时间窗、用户、Agent、会话和关键词筛选 |
| GET | `/v1/admin/browser-replays/:sessionId/:liveId/timeline` | 管理端时间轴；LOCAL 会话拒绝 |
| GET | `/v1/admin/browser-replays/:sessionId/:liveId/frames/:seq` | 管理端 JPEG 帧；LOCAL 会话拒绝 |

归档暂不可用统一返回 HTTP 503 和 `3061`（`BROWSER_REPLAY_ARCHIVE_UNAVAILABLE`），不能当作回放不存在处理。管理端列表、时间轴会留下 READ 审计，逐帧请求按路径豁免以避免播放刷屏。

## 归档存储测试

管理员可在系统设置执行：

```text
POST /api/v1/system-settings/test/browser-replay-archive
```

探针会验证预签名 PUT、带签名 GET、匿名 GET 非 2xx 和签名 DELETE。开启归档前必须确认 bucket 与 `browser-replays/` 前缀拒绝匿名读；若复用附件 bucket，只能对回放前缀单独收紧策略，不能沿用附件公共读策略。建议开启服务端默认加密，并配置对象存储 lifecycle 作为孤儿对象兜底。

## 删除、隐私与灾备边界

- 回放可能包含邮箱、后台和令牌等登录态页面内容，归档延长保留期后仍受既有会话权限保护。
- 删除会话在同一事务内先执行 archive fence，再软删会话；归档行立即隐藏，后台异步删除对象，删除失败会重试，避免已删会话继续从归档读取。
- 归档任务采用 `pending → archiving → archived/failed/deleting` CAS、generation、claim token 和过期 lease；旧任务不能在删除后复活。
- 这是 TTL 到期后的冷归档，不是实时灾备；TTL 到期前仍只有本地副本，主机故障可能丢失近期录制。
- 归档失败会阻止本地删除，生产环境必须监控 `/opt/mao-data/runtime` 磁盘使用量。

## 页面与发布

- 管理后台：「运行 → 浏览器回放」；需要 `session:read`。
- 桌面：「设置 → 浏览器回放」及会话内「历史回放」入口；LOCAL 走 Electron IPC，CLOUD 走后端 API。会话有直播或回放时，输入框上方另有「浏览器」状态条：点击在中心页签打开直播视图，Electron 还能把画面收进可置顶的画中画窗口，放大按钮回到对应任务页。
- 发布需要后端 restart、`admin/dist` 和 `desktop/dist`；无需新增 Nginx location、端口、容器挂载或原生壳重打包。
- 归档表由 `V225__browser_replay_archive.sql` 初始化，对象存储归档设置由 `V226__object_storage_archive_settings.sql` 初始化；两者均需随后端启动迁移，不能只发布前端。
