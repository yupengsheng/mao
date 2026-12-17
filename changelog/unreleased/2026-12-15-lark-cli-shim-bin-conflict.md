### 后端

- **新增内置技能 lark-cli**：随仓库分发 `skills/bundled/lark-cli/` 资源包，Agent 直接调用 `lark-cli` 以当前用户身份读写飞书文档、多维表格、电子表格、云盘、日历、任务、审批、通讯录、邮件与会议。凭证由本地 shim 通过 ECP 会话票换取 user_access_token 注入，不需要 appSecret、不需要单独登录飞书；技能目录只放 shim / 安装脚本 / 领域文档，官方二进制由运行时镜像的 `LARK_CLI_VERSION` 决定。安装文档给出同名 bin 冲突（PATH 上已有官方 npm 包 `@larksuite/cli`）的处理步骤。
