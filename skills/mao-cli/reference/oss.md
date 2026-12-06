# OSS 与上传配置（oss / upload-config）

## 模块职责

获取对象存储临时凭证（STS），以及查询当前上传存储配置。

## 命令选择

| 场景 | 命令 |
|------|------|
| 获取 STS | `oss sts-token` |
| 查看上传配置 | `upload-config get` |

---

## 命令：mao oss sts-token

### 用途

申请短期 OSS 上传凭证。可选绑定会话以确定上传目录。

### 参数说明

| 参数 | 必填 | 类型 | 含义 |
|------|------|------|------|
| `--session-id` | 否 | 数字 | 会话 ID → 请求体 `sessionId` |

### 返回结果

常见字段：

| 字段 | 含义 |
|------|------|
| `accessKeyId` | 临时 AK |
| `accessKeySecret` | 临时 SK |
| `securityToken` | STS token |
| `expiration` | 过期时间 |
| `bucket` | 桶名 |
| `region` | 区域 |
| `uploadDir` | 允许上传的目录前缀 |

### 示例

```bash
mao oss sts-token --session-id 12 --json
mao oss sts-token
```

---

## 命令：mao upload-config get

### 用途

查询服务端上传配置（存储模式与对外 baseUrl）。

### 参数说明

无。

### 返回结果

| 字段 | 含义 |
|------|------|
| `storageMode` | 存储模式（如本地或 OSS） |
| `baseUrl` | 上传资源对外访问基址 |

### 示例

```bash
mao upload-config get --json
```

## 注意事项

- STS 凭证含敏感信息，勿写入日志或提交到仓库
- 实际直传 OSS 的 SDK 调用不在本 CLI 范围内；本命令只负责取票
- OSS 与上传配置 0.0.82 起在管理后台「系统设置 → 文件与存储」维护（凭证 AES 加密、支持试签测试），环境变量仅在升级首次启动时自动导入
- **发送附件快照的私有前缀 `send-files/` 必须不可公开读**：`send_image` / `send_file` 发送时会把字节 PUT 到该前缀，下载由服务端签短时 GET 代读，云地址不进消息 JSON。若桶策略是整桶 public-read，私有前缀名存实亡——必须把策略改成前缀级（OSS / COS / OBS 的 `GetObject` 放行 `uploads/*`、拒绝 `send-files/*`）。未确认之前，云模式下的发送会整体失败并返回「对象存储不可用 / 写入失败」，不会退回公开 URL
