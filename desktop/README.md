# Mao 桌面客户端

Electron + Vue 3 桌面客户端，提供 Agent 对话、LOCAL 模式本地工具执行与终端能力。

## 开发

```bash
npm install
npm run dev           # 浏览器预览 http://localhost:5201
npm run dev:electron  # Electron 模式（完整本地工具能力）
```

## 构建

```bash
npm run build   # Web 静态资源
npm run dist    # Electron 打包（需自行处理代码签名）
```

当前仓库生产构建默认指向 `https://mao.yupengsheng.cn`，出厂默认服务器与自动更新源也使用该站点。部署到其他域名时，请同时修改 `.env.production` 中的 `VITE_API_BASE_URL`，以及 `package.json` 的 `build.publish[0].url`。

## 浏览器兼容

桌面 Web 与 Capacitor Web 通过 `vite.config.ts` 接入 `@vitejs/plugin-legacy`（`targets: ['chrome >= 61']`）：现代浏览器与 Electron 走现代 chunk，Chromium 61–63 等支持 ES module 但缺动态 `import` / `import.meta.resolve` 的旧内核自动回落到 SystemJS legacy chunk。

- 入口 `src/compat/polyfills.ts` 按需引入 `core-js`、`abortcontroller-polyfill` 与 `ResizeObserver` 兜底；构建期由 `legacyUnicodeRegexPlugin` 改写 `marked`、Element Plus 与 `src/utils/cloud-project.ts` 中的 `\p{...}` Unicode 属性转义正则；Monaco 自带 marked 运行时拼接进 `RegExp` 的 `\p{P}\p{S}` 字符串同样在构建期替换为保留 `u` 标志的等价 `\u{...}` 码点字符类。
- 旧内核下登录、会话列表 / 详情、输入与基础设置可用；Monaco 编辑器、PDF 预览与 Mermaid 图表等重依赖功能不保证可用，Monaco 语法高亮加载失败时代码块退化为纯文本代码块（Markdown 正文照常渲染）；flex `gap`、`:has()`、`color-mix()` 等样式会降级。
- 构建会同时产出 modern + legacy 两套 chunk（`dist` 体积明显增大、构建约 3 分钟）；需要 **vite ≥ 8.1.4**——更早的 8.0.x 不支持 legacy chunk 的 oxc 压缩会回退 terser，构建慢一倍以上，请勿降级；新增含 `\p{...}` 正则的依赖时需同步加入 `LEGACY_REGEX_MODULES`（运行时字符串拼接正则的依赖需单独处理）。

## 自动更新

桌面壳使用 `electron-updater` + `electron-builder` 的 generic provider。**通用安装包**在运行时配置服务器（首次启动配置页 / 菜单「服务器设置…」/ 设置 → 服务器），配置存于 Electron `userData/server-config.json`。可用环境变量：

- `MAO_DESKTOP_SERVER_URL` — 锁定站点根（优先于配置文件）
- `MAO_DESKTOP_UPDATE_URL` — 覆盖自动更新源

更新源策略（配置文件 `updateFeedMode`）：

| 值 | 行为 |
|----|------|
| `follow-site`（默认） | 从当前服务器 `{site}/api/uploads/releases/` 检查壳更新 |
| `package-default` | 使用 `package.json` 中 `build.publish[0].url`（打包时写死） |
| `disabled` | 不检查壳自动更新 |

私有部署若仍要出厂绑定域名，可改 `package.json` 的 `build.publish[0].url` 或构建时注入上述环境变量。发布新版本时需要：

1. 修改 `package.json` 的 `version`。
2. 执行 `npm run build && npm run dist`。
3. 将 `release/` 下安装包、blockmap 与 `latest*.yml` 元数据上传到更新地址。

macOS 自动更新依赖签名后的 zip 产物，正式分发建议同时完成 notarize；Windows 建议签名 NSIS 安装包。

> 仓库仅提供源码，不提供官方签名安装包。详见根目录 [README.md](../README.md)。

## 相关文档

- [DEPLOY.md](../DEPLOY.md) — 生产部署
- [CONTRIBUTING.md](../CONTRIBUTING.md) — 贡献指南
