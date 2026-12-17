# skills/bundled/

本目录下的每个直接子目录（含合法 `SKILL.md`）都是一个随仓库分发的内置技能资源包。

- 子目录里必须有合法的 `SKILL.md`（YAML frontmatter 的 `name` / `description`），frontmatter `name` 即技能身份，内置技能之间不得重名。
- 目录名与 frontmatter `name` 可以不同，但建议保持一致。
- 不要把 `mao-cli` 复制到这里：它住在 `skills/mao-cli/`（文档站、CLI、技能正文共用同一份），复制会造成两处漂移。
- 目录内不要执行 `npm install` / 不要提交 `node_modules`：技能视图会把整个目录拷给每个用户的会话副本。

当前已内置：

- `browser-use/`——playwright-cli 浏览器自动化 + 画面直播（CLOUD 服务器的 Chrome 与全局 `@playwright/cli` 可预装，也可按需自动安装，详见 `skills/mao-cli/reference/deploy.md`）。
- `lark-cli/`——飞书官方 `lark-cli` 在 Mao 中的接入：PATH 上的 `lark-uat-shim.js`（ECP 会话票 → user_access_token）＋ `Dockerfile.runtime` 预装的官方二进制 `/usr/local/lib/lark-cli/lark-cli`。技能目录只放 shim / 安装脚本 / 文档（84KB，随会话副本复制）；**47MB 二进制不得入目录**，版本由 `Dockerfile.runtime` 的 `LARK_CLI_VERSION` 决定，shim 通过 `LARK_CLI_BIN` 指向它。安装脚本详见 `lark-cli/reference/install.md`。
- `open-computer-use/`——本机 GUI 自动化（LOCAL 桌面技能）：收编上游 [iFurySt/open-computer-use](https://github.com/iFurySt/open-computer-use)（MIT）的技能包，靠 `ocu` CLI 读 AX 树、点元素、键入按键；**基于 AX 文本，模型看不到截图**。上游原文为底本（`SKILL.md` 仅一处引导补丁 P1），Mao 特有内容在 `mao-runtime.md`；同步流程看同级 `open-computer-use-SYNC.md`，上游许可声明随目录保留（`LICENSE`）。依赖口径：`ocu` 与 Node 装在**用户机器**（不是服务器）；macOS 14+ 需给「Open Computer Use」授予辅助功能与屏幕录制。两点使用边界：① **CLOUD 容器无 GUI 不可用**（技能授权是 Agent 级、执行模式是会话级，同一 Agent 的 CLOUD 会话也会注入，靠 `mao-runtime.md` 的环境短路兜底）；② **存量同名个人技能会覆盖内置**（上传时的 409 只挡新上传），发版前在管理后台「个人 Skills」抽查。技术方案：`docs/plan/2026-12/2026-12-14-open-computer-use-bundled-skill-technical-design.md`。
