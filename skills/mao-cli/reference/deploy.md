# 生产自托管部署

将 Mao 部署到 Linux 服务器（云主机或内网）。本地开发见 [install.md](install.md)。配置项见 [config.md](config.md)。

## 架构概览

同一域名、按路径分流（将 `mao.example.com` 替换为你的域名）：

| 组件 | 方式 | 端口 | 路径 |
|------|------|------|------|
| TypeScript 后端 | Node + restart.sh | 9080/9081 本机 | `/api/`、`/api/ws/` |
| 桌面 Web | Nginx 静态 `desktop/dist` | 80/443 | `/` |
| 管理后台 | Nginx 静态 `admin/dist`（Vite `base: '/admin/'`） | 80/443 | `/admin/` |
| 本地上传 / OTA | Nginx `alias` | 80/443 | `/uploads/` |
| MySQL | 自建/云 | 3306 | 内网 |

桌面路由勿占用 `/admin`、`/api`、`/uploads`。已有**双域名**环境的 Nginx 调整见仓库 [`docs/guides/single-domain-nginx-migration.md`](../../../docs/guides/single-domain-nginx-migration.md)。

## 目录结构

```
/opt/mao/                     # git 仓库
├── admin/dist/
├── desktop/dist/
├── backend-ts/
│   ├── dist/
│   ├── node_modules/
│   ├── .env                  # chmod 600，勿提交
│   ├── restart.sh
│   ├── logs/
│   └── db/migration/
└── scripts/
    ├── deploy-admin.sh
    └── deploy-desktop.sh

/opt/mao-data/                # 运行时数据（仓库外）
├── workspace/
├── skills/
├── userskills/
├── skill-views/             # 系统技能的用户级只读视图
├── uploads/                  # releases/ 放 APK OTA
├── users/
└── runtime/
```

**本机 GUI 自动化（open-computer-use 技能）**：内置技能 `open-computer-use` 是 **LOCAL 桌面技能**，服务器侧零依赖——`ocu` 与 Node 装在用户自己的电脑上，**不进 `mao-runtime` 镜像**。用户侧要求：`npm install -g open-computer-use`（macOS 14+ 另需给「Open Computer Use」授予辅助功能与屏幕录制权限）。注意三点：① CLOUD 容器无 GUI 不可用，而技能授权是 Agent 级、执行模式是会话级，同一 Agent 的 CLOUD 会话也会注入，靠技能内覆盖层 `mao-runtime.md` 的环境短路兜底；② 审批只到 shell 工具这一层，**GUI 动作本身没有语义级审批**——`--calls` / REPL 内后续动作不再逐条确认，安全边界由技能内安全规则与用户确认承担；③ 模型看不到截图，技能按 AX 文本操作（详见技能目录 `mao-runtime.md`）。可选的 MCP 通道：把 `ocu mcp` 注册为 MCP server，stdio 的 `command` 必须填绝对路径（桌面 MCP 进程的 PATH 不是 shell 登录壳的 PATH），且图片同样不可见。

首次创建数据目录：

```bash
mkdir -p /opt/mao-data/{workspace,skills,userskills,skill-views,uploads,send-files,users,runtime}
```

## Docker Compose 一键部署（单机快速部署）

不想手工装 Node/Nginx/MySQL 时，用仓库自带的 Compose 栈一条命令拉起完整实例（MySQL 8 + 后端 + 工作台 + 管理后台 + 入口 Nginx）。前置：Docker 20.10+（含 Compose v2 插件）。

```bash
git clone https://github.com/yupengsheng/mao.git
cd mao
docker compose up -d --build
```

- 打开工作台 `http://<host>/`、管理后台 `http://<host>/admin/`（初始 `admin` / `admin123`，登录后立即改密码并配置模型 Key）。路由与生产 Nginx 约定一致：`/`、`/admin/`、`/api/`（含流式 WS）、`/uploads/`。
- **安全密钥自动自举**：`JWT_SECRET` / `SETTINGS_SECRET` / `APP_GIT_CREDENTIAL_SECRET` 等由后端首次启动自动生成并持久化在 `mao-secrets` 卷，重建容器沿用；要显式指定，在仓库根 `.env`（compose 自动读取，勿提交）里设置同名变量。
- **MySQL 不发布宿主机端口**，仅在 compose 网络内可达；密码经 `MAO_MYSQL_PASSWORD` 覆盖（默认值仅供内网通信）。
- **HTTP 端口**经 `MAO_HTTP_PORT` 覆盖（默认 80）。外层另有反代时，把其出口 IP 追加到 `TRUSTED_PROXY_ADDRESSES`（逗号分隔；内置 Nginx 固定 IP `172.28.0.10` 已默认包含）。
- **数据全部在 named 卷**：`mysql-data`、`mao-workspace`、`mao-skills`、`mao-userskills`、`mao-skill-views`、`mao-uploads`、`mao-send-files`、`mao-runtime`、`mao-users`、`mao-share`、`mao-secrets`（备份即备份这些卷）。`skills/`（内置技能）以只读 bind mount 跟随仓库检出。
- **升级**：`git pull && docker compose up -d --build`——前端 dist 由一次性构建容器重新同步进卷，MySQL 数据不受影响。
- **前置决策模型迁移（V241 起）**：新版本接管流量后，先在 `backend-ts` 目录执行 `npm run migrate:approval-decision-model -- --dry-run` 核对端点 / 模型 / 旧配置摘要，再执行 `npm run migrate:approval-decision-model`：脚本会把旧 `approval.jev.endpoint` / `model` / `apiKey` 三行迁成一条 `decision` 类型模型，并把 `approval.decisionModelId` 指向它，随后清理旧三行。**迁移前前置决策保持关闭（仍走 LLM 审批，不会少审）**，审批功能本身不受影响；回滚用同命令加 `--rollback`（建议先加 `--dry-run`）。Docker 部署在 backend 容器内执行同命令。
- **历史用户默认头像回填（可选）**：新建用户会自动生成默认头像；存量无头像账号如希望统一补齐，先在 `backend-ts` 目录执行 `npm run backfill:default-user-avatar -- --dry-run` 核对名单与计划地址，再执行 `npm run backfill:default-user-avatar`：脚本只处理 `deleted = 0` 且 `avatar_url` 为 `NULL` / 空白的用户，生成 SVG 写入 `/uploads/avatars/` 并按「仍为空才更新」条件写库（运行期间已上传头像或已删除的账号跳过）；主动移除过头像的账号也会被视为无头像一并补上。Docker 部署在 backend 容器内执行同命令。
- **运行时模式**：CLOUD 默认 host 模式（Agent 在后端容器内执行）；要启用每用户容器隔离，先构建 `mao-runtime` 镜像（见下文容器隔离章节），再按该章节挂载 Docker socket 并配置 `MAO_CONTAINER_*`。
- 服务组成：`mysql`（不发布端口）+ `backend`（后端与 Agent Harness）+ `desktop-dist` / `admin-dist`（一次性构建容器，dist 拷进卷后退出）+ `nginx`（单域名入口与静态资源）。镜像构建见 `docker/`（`backend.Dockerfile` / `desktop.Dockerfile` / `admin.Dockerfile` / `nginx.conf` / `entrypoint.sh`）；与 `Dockerfile.runtime`（容器隔离运行时镜像）相互独立。

## 一、服务器环境

```bash
# Node.js 22+
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt install -y nodejs nginx git python3 make g++

node -v    # >= 22
nginx -v
git --version
```

**Git 说明**：CLOUD 模式通过 HTTPS Git 初始化工作区需要 `git` 命令。仅支持 HTTPS 地址；私有仓库用户在桌面端配置 Git 凭证（完整主机名）。

**构建工具链说明**：`python3 make g++` 用于后端安装 `node-pty`（云端终端的 PTY 支持）时编译原生模块，缺失会导致 `npm ci` 失败。

## 二、首次部署

### 1. 克隆

```bash
git clone https://github.com/yupengsheng/mao.git /opt/mao
cd /opt/mao && git checkout main
```

### 2. 构建三端

```bash
cd /opt/mao/backend-ts && npm ci && npm run build
cd /opt/mao/admin && npm ci && npm run build
cd /opt/mao/desktop && npm ci && npm run build   # 先改 desktop/.env.production
```

或：

```bash
bash /opt/mao/scripts/deploy-admin.sh
bash /opt/mao/scripts/deploy-desktop.sh
```

### 3. 后端 `.env`

创建 `/opt/mao/backend-ts/.env`（`chmod 600`）：

```bash
JWT_SECRET=$(openssl rand -base64 32)
APP_GIT_CREDENTIAL_SECRET=$(openssl rand -base64 32)
APP_NOTIFICATION_WEBHOOK_SECRET=$(openssl rand -base64 32)
APP_MCP_SECRET=$(openssl rand -base64 32)
SETTINGS_SECRET=$(openssl rand -base64 32)
# IM 机器人通道加密密钥：管理后台保存飞书 / 钉钉机器人 App Secret 时必需，缺失会报
# 「后端未配置 APP_FEISHU_BOT_SECRET」；不启用对应通道可整行删去。一经使用不可更换，两者不得复用。
APP_FEISHU_BOT_SECRET=$(openssl rand -base64 32)
APP_DINGTALK_BOT_SECRET=$(openssl rand -base64 32)

cat > /opt/mao/backend-ts/.env <<EOF
MAO_TS_PORT=9080
MAO_ROOT_DIR=/opt/mao
MAO_LOG_DIR=/opt/mao/backend-ts/logs
FLYWAY_ENABLED=true
MYSQL_URL='jdbc:mysql://<DB_HOST>:3306/mao?useUnicode=true&characterEncoding=utf-8&useSSL=false&serverTimezone=Asia/Shanghai&allowPublicKeyRetrieval=true&allowMultiQueries=true'
MYSQL_USERNAME=<DB_USER>
MYSQL_PASSWORD=<DB_PASSWORD>
# MYSQL_QUERY_TIMEOUT_MS=30000  # 单条 SQL / 事务控制超时；0=不限制
JWT_SECRET=${JWT_SECRET}
APP_GIT_CREDENTIAL_SECRET=${APP_GIT_CREDENTIAL_SECRET}
APP_NOTIFICATION_WEBHOOK_SECRET=${APP_NOTIFICATION_WEBHOOK_SECRET}
APP_MCP_SECRET=${APP_MCP_SECRET}
SETTINGS_SECRET=${SETTINGS_SECRET}
APP_FEISHU_BOT_SECRET=${APP_FEISHU_BOT_SECRET}
APP_DINGTALK_BOT_SECRET=${APP_DINGTALK_BOT_SECRET}
FEISHU_BOT_ENABLED=true
# DINGTALK_BOT_ENABLED=true  ← 启用钉钉机器人通道时取消注释
UPLOAD_STORAGE_MODE=local
UPLOAD_BASE_URL=https://mao.example.com/api
FILE_UPLOAD_DIR=/opt/mao-data/uploads
FILE_SEND_DIR=/opt/mao-data/send-files
WORKSPACE_ROOT=/opt/mao-data/workspace
MAO_RUNTIME_DIR=/opt/mao-data/runtime
MAO_USER_HOME_DIR=/opt/mao-data/users
SKILLS_DIR=/opt/mao-data/skills
USER_SKILLS_DIR=/opt/mao-data/userskills
SKILL_VIEWS_DIR=/opt/mao-data/skill-views
EOF
chmod 600 /opt/mao/backend-ts/.env
```

- **数据库连接池与超时**：后端启动时执行 Flyway 后创建 MySQL 连接池；`MYSQL_QUERY_TIMEOUT_MS` 控制单条 SQL / 事务控制的空闲超时（默认 30000ms，`0` 表示不限制），连接获取等待默认复用 `connection-timeout` 的 10000ms。超时、断连或状态未知的连接会销毁而不归还连接池；池启用空闲回收与 TCP 保活。

首次启动创建 `admin/admin123`，**立即改密**。LLM Key 在管理后台「模型管理」配置。登录后顶栏「就绪横幅」会逐项提醒改密 / 配模型 / 建 Agent，全绿即就绪。

**集成配置说明（0.0.82+）**：LDAP、飞书登录、上传、Tavily/TinyFish 搜索、OSS 已迁入管理后台「系统设置 → 集成配置」，运行期修改无需重启、不改 `.env`。`SETTINGS_SECRET` 用于这些配置中密钥项的 AES 加密，建议首次部署即配置。升级部署时旧环境变量值会在首次启动自动导入 DB，此后以管理后台为准。另建议首次登录后在「系统设置 → 集成配置 → 站点」填写站点根地址（`https://<域名>`，不带 `/api`）：它用于网页深链，并作为 shell / 脚本 `MAO_BASE_URL` 的来源；留空会回落带 `/api` 的上传基础地址（CLI 与直播采集端会自行归一，不受影响）。

### 4. 启动后端

```bash
chmod +x /opt/mao/backend-ts/restart.sh
/opt/mao/backend-ts/restart.sh
```

**蓝绿部署**：在 9080↔9081 备用端口启动新实例 → 健康检查 → 切换 Nginx upstream → 延迟停旧进程（`MAO_BLUE_GREEN_DRAIN_SEC` 默认 60s，建议 ≥20s）。systemd 环境优先用独立 transient unit 启动后端，避免部署命令本身由 systemd 临时服务托管时，后端随该服务退出被连带清理；没有 systemd 时回退 `setsid nohup`。0.0.211 起旧实例轮询 `deploy.lock`，确认切流完成（`status=switched` + `active-backend-port` 已指向新端口）后即静默飞书/微信/钉钉入站、等在途执行收尾（上限 40s，且随 `MAO_BLUE_GREEN_DRAIN_SEC` 收敛）、把仍被中断的会话标记 `RESUMING` 后自行退出——不再依赖 drain 定时器准点（systemd timer 可能晚几十秒）。宽限用完后会先取消仍在跑的循环，再拆容器通道：取消只用来停循环，会话保持 `RESUMING` 由新实例续跑，对话里不再反复出现「容器执行环境不可用」。飞书 / 钉钉进度卡保持「正在处理」，等续跑结束后再收成终态。承接流量的实例每 30s 巡检孤儿会话自动续跑；部署后的启动期延迟恢复也改为等排空窗口结束再执行，以杜绝与旧实例并发重跑。

进程安全网：1.0.40 起，后端对未处理的 Promise 拒绝与未捕获异常只记录明确日志，不再直接退出；定时任务扫描、OpenAPI 清理与信号哨兵清理的定时器也有兜底。进程无 systemd 自动拉起，出现这类日志后仍应人工检查并在必要时重启。崩溃恢复：新实例启动时若处于部署窗口，仅推迟恢复初始扫描到的 RUNNING 会话（快照重放）；快照重放后 15s 做一次全库补扫，兜住部署窗口内新建、随旧实例停止而卡 RUNNING 的会话。每次续跑开始前会登记新的任务执行尝试，并把该任务仍处于 WORKING / BLOCKED 的旧尝试标为 FAILED（原因「执行因进程中断未完成，已自动恢复」）；相同恢复 ID 幂等，登记失败不阻断续跑。自动续跑仅覆盖 RUNNING / RESUMING。飞书在途任务续跑会按会话加载进度卡映射并继续 PATCH；结束后把原卡片收成完成/失败/取消。若升级前卡片停在重启时的状态，是映射字段名读错导致监听没挂上（0.0.116 已修），已卡住的卡片不会自动刷新。

状态文件在 `MAO_RUNTIME_DIR`：`active-backend-port`、`deploy.lock`、`deploy.flock`。

### 蓝绿运行身份与切流前置检查

生产数据目录属于 `mao`，部署账号 `ubuntu` 只负责拉取、构建和发布。蓝绿脚本默认用 `sudo -n -H -u mao` 启动后端；需让部署账号与运行用户都能读取 `.env`，但不要让 `ubuntu` 拥有或递归改写 `/opt/mao-data/share`：

```bash
sudo chown ubuntu:mao /opt/mao/backend-ts/.env
sudo chmod 640 /opt/mao/backend-ts/.env
sudo -n -u mao test -r /opt/mao/backend-ts/.env
```

如运行用户不是 `mao`，可在 `backend-ts/.env` 设置 `MAO_BACKEND_RUN_USER=<用户名>`；部署账号仍需可免密切换到该用户。部署脚本以 `0022` umask 构建，并在启动前检查运行用户能否读取 `dist/main.js`、进入 `node_modules`；历史产物权限过严时会自动补 `a+rX`。生产启动只执行 `node dist/main.js`，不会静默回退到 `tsx`。启动失败会输出 `backend-ts-<port>.log` 尾部并非零退出，不会把旧实例的 200 当成新实例健康。

客户端发布的私有暂存区默认是 `FILE_UPLOAD_DIR` 的兄弟目录（生产为 `/opt/mao-data/releases-staging`）。蓝绿脚本会按实际运行用户的配置解析路径，在启动前检查该目录；缺失时优先由运行用户创建，父目录不可写时通过免密 sudo 仅创建该目录（属主为运行用户，权限 `0700`）。已存在但不可读写的目录会明确报错，不递归修改数据目录权限。旧部署遇到 `EACCES: permission denied, mkdir '/opt/mao-data/releases-staging'`，可在确认路径为真实目录且没有符号链接后修复：

```bash
sudo install -d -m 0700 -o mao -g mao /opt/mao-data/releases-staging
sudo -u mao test -w /opt/mao-data/releases-staging
```

暂存区不得挂入公开 `/uploads/` 或配置 Nginx alias；非默认上传路径按其实际兄弟目录处理。

蓝绿切流要求 `/etc/nginx/sites-enabled/` 中所有 `/api/`、`/api/ws/` location 都引用 upstream，不能硬编码 `127.0.0.1:9080` 或 `localhost:9080`。`restart.sh` 只更新 `/etc/nginx/conf.d/mao-upstream.conf`，验证方式见下节。

验证：

```bash
curl -s -o /dev/null -w "%{http_code}\n" http://localhost:9080/api/v1/health
cat /opt/mao-data/runtime/active-backend-port
tail -50 /opt/mao/backend-ts/logs/backend-ts-*.log
```

### 5. 开机自启

后端进程由 `restart.sh` 以 `nohup` 拉起，不随 systemd 常驻。安装下面的单元后，开机在 MySQL、Nginx 就绪后按 `active-backend-port` 冷启动；该端口已经健康则跳过，不会触发蓝绿切换。

```bash
chmod +x /opt/mao/scripts/mao-backend-boot.sh /opt/mao/scripts/mao-backend-stop.sh
cp /opt/mao/scripts/systemd/mao-backend.service /etc/systemd/system/mao-backend.service
systemctl daemon-reload
systemctl enable --now mao-backend.service
```

`systemctl stop mao-backend` 会停掉 9080 和 9081。日常发版仍用 `restart.sh`（或 `scripts/restart-backend.sh`）做蓝绿，不要改成 `Restart=always`：蓝绿会主动停掉旧端口，systemd 再把它拉起来会和切流抢进程。进程自己崩溃不会被这个单元重新拉起。

## 三、Nginx

upstream（`/etc/nginx/conf.d/mao-upstream.conf`），`restart.sh` 会自动改端口：

```nginx
upstream mao_backend {
    server 127.0.0.1:9080;
}
```

9080/9081 仅本机监听；对外经 Nginx 443/80。一份 `server` 同时托管桌面 Web 与管理后台。

**切流硬性要求**：站点配置里的 `/api/` 与 `/api/ws/` 必须使用 `proxy_pass http://mao_backend;`。若仍写死 `proxy_pass http://127.0.0.1:9080;`，蓝绿脚本更新 upstream 后实际流量不会切换，现会在部署前直接拒绝并提示修正。

**管理后台 location 必须原样使用下面这一段**（仓库 `scripts/nginx/mao-admin-locations.conf`）。不要 `rewrite ^/admin/(.*)$ /$1`：`/admin/` 会被写成 `/`，`try_files` 内部跳转进桌面端 `location /`，页面标题变成 `Mao`、管理后台白屏；`/admin/login` 却可能正常。也不要把 SPA fallback 写成 URI `/index.html` 或 `/admin/index.html`，改用 named location `@admin`。`^~ /admin` 必须写在桌面端后缀匹配和 `location /` **之前**。

```nginx
server {
    listen 80;
    server_name mao.example.com;
    client_max_body_size 1024m;

    # 让 .mjs 按 JavaScript 返回：pdf.js worker 等以 ES module 动态 import，
    # nginx 默认 mime.types 未登记 mjs，会按 application/octet-stream 返回，浏览器拒绝加载导致 PDF 预览报错。
    include /etc/nginx/mime.types;
    types {
        application/javascript mjs;
    }

    location /api/ws/ {
        proxy_pass http://mao_backend;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 86400s;
    }
    location /api/ {
        proxy_pass http://mao_backend;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 300s;

        # JSON 响应压缩：messages/列表类接口 5–10× 出流量缩减
        gzip on;
        gzip_comp_level 5;
        gzip_min_length 1024;
        gzip_types application/json text/plain text/css application/javascript;
        gzip_vary on;
    }
    location ^~ /uploads/ {
        alias /opt/mao-data/uploads/;
        expires 7d;
        add_header Cache-Control "public, immutable";
        add_header Access-Control-Allow-Origin "*" always;
    }

    # 发送附件快照（FILE_SEND_DIR，默认 /opt/mao-data/send-files）不要加 alias：
    # 它只经 /api/v1/files/send-download 按属主鉴权下发，落成公开静态路径会让
    # 「只有本人能下」失效（快照与 /uploads/ 平级但不同树，照抄上面的 location 是错的）。

    # 文件服务返回的图片类 file.url 形如 {baseUrl}/uploads/x.png = /api/uploads/x.png，
    # 必须用 ^~ 前缀 location 压过下面的扩展名正则 location，否则会被 desktop/dist 吞掉变 404。
    # /api/uploads/releases/ 同理禁缓存（自动更新清单），且必须写在 /api/uploads/ 之前。
    location ^~ /api/uploads/releases/ {
        alias /opt/mao-data/uploads/releases/;
        add_header Cache-Control "no-cache" always;
        add_header Access-Control-Allow-Origin "*" always;
    }
    location ^~ /api/uploads/ {
        alias /opt/mao-data/uploads/;
        expires 7d;
        add_header Cache-Control "public, immutable";
        add_header Access-Control-Allow-Origin "*" always;
    }

    # 自动更新清单内容会变且被客户端轮询（Electron autoUpdater / 安卓 OTA），禁缓存。
    # 注意：必须用 ^~ 前缀 location 且写在 ^~ /uploads/ 之前；正则 location 会被 ^~ 压制不生效。
    location ^~ /uploads/releases/ {
        alias /opt/mao-data/uploads/releases/;
        add_header Cache-Control "no-cache" always;
        add_header Access-Control-Allow-Origin "*" always;
    }

    location = /admin {
        return 302 /admin/;
    }
    location = /admin/ {
        default_type text/html;
        alias /opt/mao/admin/dist/index.html;
    }
    location = /admin/index.html {
        default_type text/html;
        alias /opt/mao/admin/dist/index.html;
    }
    location ^~ /admin/assets/ {
        alias /opt/mao/admin/dist/assets/;
        expires 7d;
        add_header Cache-Control "public, immutable";
    }
    location ^~ /admin/ {
        alias /opt/mao/admin/dist/;
        error_page 404 = @admin;
    }
    location @admin {
        root /opt/mao/admin/dist;
        rewrite ^ /index.html break;
    }

    location ~* \.(js|mjs|css|png|jpg|jpeg|gif|ico|svg|woff|woff2|ttf|eot)$ {
        root /opt/mao/desktop/dist;
        expires 7d;
        add_header Cache-Control "public, immutable";
    }
    location / {
        root /opt/mao/desktop/dist;
        index index.html;
        try_files $uri $uri/ /index.html;
    }
}
```

```bash
sudo nginx -t && sudo systemctl reload nginx
```

`location /api/ws/` 覆盖全部 WebSocket 通道：Agent 流式 `/api/ws/stream` 与云端终端 `/api/ws/terminal`，新增终端功能无需改 Nginx。

## 四、HTTPS

```bash
sudo apt install -y certbot python3-certbot-nginx
sudo certbot --nginx -d mao.example.com
```

## 五、防火墙

| 端口 | 说明 |
|------|------|
| 22 | SSH（限制源 IP） |
| 80/443 | HTTP/HTTPS |
| 9080/9081、3306 | 仅内网，不对外 |

## 六、日常升级

在 `/opt/mao` 拉代码（`.env` 不会被覆盖）：

```bash
cd /opt/mao && git pull origin main
```

| 改动 | 命令 | 重启后端 |
|------|------|----------|
| 仅 admin | `bash scripts/deploy-admin.sh` | 否 |
| 仅 desktop | `bash scripts/deploy-desktop.sh` | 否 |
| backend-ts | `cd backend-ts && npm ci && npm run build && ./restart.sh` | **是** |
| 安卓原生壳 | 更新 CHANGELOG 后 `cd android && bash build-apk.sh` | 否 |

两个 deploy 脚本均**不接受任何参数**：`deploy-desktop.sh` 的 `--dry-run` 从未生效（参数会被静默忽略并直接执行真实构建），`deploy-admin.sh` 的 `--dry-run` 预览能力已一并移除。现传入参数一律报错退出（exit 2），不会有「以为在预览、其实已上线」的情况。安卓壳 `build-apk.sh --dry-run` 仍可用（不发布，仅构建）。

**部署为暂存构建 + 原子化发布（2026-12-27 起）**：两个 deploy 脚本先把产物构建进暂存目录（`admin/dist.build`、`desktop/dist.build`，经 `MAO_BUILD_OUT_DIR` 传给 vite、构建后校验脚本与 `sync-embed-sdk`），校验通过后复制到线上目录旁的 `dist.new`，再以目录重命名切换（旧版挪到 `dist.old` 后删除）。构建或复制中途被打断**不影响线上目录**——此前 vite 构建会先清空线上 `dist` 再重写，中断会造成资源全量 404/500 数分钟；切换本身是两次 rename，用户侧无部署窗口 404/500。若切换在两次 mv 之间被打断，脚本下次运行会自动把 `dist.old` 放回线上目录再继续。本地 `npm run build` 与 `npm run dist`（electron 打包）不设该变量，输出仍是默认 `dist/`，行为不变。

**全局 `mao` 命令随部署自动更新（2026-12-05 起）**：仓库里的 `skills/mao-cli/` 会随 `git pull` 更新、会话内技能视图也自动同步，但服务器上全局安装的 `mao` / `mao-cli` 命令此前不会跟着变，容易长期停在旧版（表现为 `mao env` 等新模块报「未知模块」）。现在 `deploy-admin.sh`、`deploy-desktop.sh` 结尾，以及 `backend-ts/restart.sh` 内（覆盖 `scripts/restart-backend.sh`、手工 `./restart.sh`、管理后台重启 API 三种入口）都会调用 `scripts/sync-mao-cli.sh`：对实际发布内容（`bin/`、`lib/`、`template/`、`reference/`、`SKILL.md` 等）算内容指纹，与全局安装一致则跳过（约 0.05s），不一致才 `npm install . -g --install-links --force`（约 0.4s）；npm 缺失或安装失败只告警、不阻断部署。**判断依据是内容指纹而不是 `package.json` 的 version**（该字段长期停在 2.0.0）。`--install-links` 保证装成实体副本而非指向工作区的软链，工作区被清理后命令仍可用。也可手工执行 `bash scripts/sync-mao-cli.sh` 只补这一步。该步骤只覆盖服务器上的全局安装，不涉及用户本机安装与 Docker 运行时容器（镜像内不含 `mao`）。

前后端同时：

```bash
cd /opt/mao && git pull
bash scripts/deploy-admin.sh
bash scripts/deploy-desktop.sh
cd backend-ts && npm ci && npm run build && ./restart.sh
```

只更新管理后台时，部署前已经打开的页面不必先手动刷新：点到尚未打开过的菜单时，若旧脚本已经不在服务器上，会自动整页打开该菜单并加载新版本（0.0.180 起）。已经打开过的菜单照常切换。若自动跳转后仍不对，再强制刷新一次。

Flyway 在启动时自动迁移；升级期间勿多实例并发启动后端。当前执行器支持历史迁移的 `DELIMITER` 存储过程指令，保留原始脚本校验和，不需手工改写旧 SQL。

### 1.0.19 功能迁移与容器配置

- V217 增加后台 `memory:write` 权限（仅管理员默认授予）；只有 `memory:read` 的角色仍只读。V218 为记忆增加 `dismiss_reason`，旧已忽略条目保守视为用户主动忽略，不自动复活。
- V219 创建系统默认 Git 凭据表，与个人凭据复用 `APP_GIT_CREDENTIAL_SECRET`；勿在已有加密凭据后随意更换密钥。默认表为空，不会自动创建或分发 Token，管理员配置前请核对令牌可向平台用户开放的权限范围。
- V220 为出站投递增加状态更新时间与认领标识 `claim_token`，用于识别真正中断的 `SENDING` 行，并隔离恢复前后的执行者，防止旧执行结果覆盖新认领；发布时不要手工更改投递状态绕过恢复逻辑。
- 文件混选 ZIP 和独立经验库页面依赖新后端接口，需前后端配套发布。
- 新建运行时容器使用 Docker `--init` 回收孤儿进程、转发退出信号。旧容器只有安全重建后才生效，普通 `docker restart` 不会增加参数；先确认没有运行中的任务再按既有容器维护流程处理，不要直接批量删除在线容器。


### 浏览器直播连接异常提示（按 WS 心跳判定）

直播 Tab 画面角落的「画面延迟较高」改为按 WS 心跳判定：浏览器直播帧是 CDP「画面变化才出」，静态页本来就没有新帧，旧的帧龄判定（>1.5s）会把正常页面误报成延迟；现在连续 12 秒没收到 pong 才提示「连接异常，画面可能已冻结」。pong 时刻由 `useStreamWS` 注入 browserLive store；画中画窗口与无法判定连接健康的场景不提示。纯 renderer 改动：Web / 安卓部署 `desktop/dist` 即生效，桌面 Electron 随下一次安装包更新（无需改主进程 / preload，无需后端重启）。

### 工作区名称支持中文

云端工作区名放宽为 Unicode 字母 / 数字加 `-` `_`，长度按码点（≤64）与 UTF-8 字节（≤128）双限，并在校验前做 NFC 归一化；`PATCH /v1/sessions/:id` 改项目键同样走校验。无 schema 变更、无数据迁移，新规则是旧规则的严格超集，存量 ASCII 名称全部合法。发布组合为后端 restart + `desktop/dist`；桌面 Electron 在旧安装包上不会崩，只是名称输入框提示文案仍旧。

管理端也可 `GET /v1/admin/runtime/restart` 触发 `${MAO_ROOT_DIR}/backend-ts/restart.sh`。

## 六·五 自动部署（GitHub Actions）

`.github/workflows/ci.yml` 在 `main` 分支**推送**且全部校验任务（backend / admin / desktop / embed-sdk / agent-cli）通过后，自动登录服务器执行 `scripts/remote-deploy.sh` 完成一次完整部署。校验不通过不会触发部署。

线上动作与人工口径完全一致（更新代码 → 构建三端 → 蓝绿重启），只是由 workflow 代为执行，因此服务器上无需改动现有部署流程。workflow 使用 `/tmp/mao-remote-deploy.sh` 传递部署脚本，并把已通过 CI 校验的提交增量打成临时 Git bundle 上传到服务器；部署时优先从 bundle 更新，避免服务器直接访问 GitHub 时遇到出网或 TLS 问题。临时文件不写入 `/opt/mao` 工作区；线上保留的 `desktop/.env.production` 本地配置不会被脏工作区检查阻断或提交覆盖。

### 配置仓库 Secret

| Secret | 必填 | 说明 |
|--------|------|------|
| `MAO_DEPLOY_SSH_KEY` | 是 | 服务器 SSH 私钥全文。workflow 写入 runner 临时 `~/.ssh/id_ed25519`，只用于 `ubuntu@43.142.86.132` |
| `MAO_DEPLOY_GIT_URL` | 否 | 线上手工 `git pull` 或首次检出使用的 origin 地址。自动部署会使用 Actions 上传的提交 bundle，因此服务器无需直接访问 GitHub；私有仓库仍建议配置可拉取地址（如 `https://ghfast.top/https://github.com/<owner>/mao.git`）供人工维护 |

**服务器侧准备**：把 `MAO_DEPLOY_SSH_KEY` 对应的**公钥**加入 `ubuntu@43.142.86.132` 的 `~/.ssh/authorized_keys`。若该用户对 `/opt/mao` 无写权限，需把它加入 `/opt/mao` 属主/属组，或配置**免密 sudo**（`remote-deploy.sh` 检测到无写权限时会自动用 `sudo -n` 重跑自身）。

部署用户还必须满足三项权限，`remote-deploy.sh` 会在拉取代码前统一校验并直接报错退出：

```bash
# 1) 能访问 Docker（运行时镜像对齐 + 蓝绿重启）
sudo usermod -aG docker ubuntu      # 组权限需重新登录才生效
ssh ubuntu@43.142.86.132 'docker info >/dev/null && echo docker-ok'

# 2) 能写运行时目录（蓝绿部署锁 / 端口文件 / 排水脚本）
ls -ld /opt/mao-data/runtime
sudo chown ubuntu:ubuntu /opt/mao-data/runtime   # 只需该目录，勿递归改动 channels/workspace

# 3) 能读取 .env，并免密切换到后端运行用户 mao（share/uploads/workspace 属于 mao）
sudo chown ubuntu:mao /opt/mao/backend-ts/.env
sudo chmod 640 /opt/mao/backend-ts/.env
sudo -n -u mao test -r /opt/mao/backend-ts/.env
```

漏配时的典型报错：`permission denied ... unix:///var/run/docker.sock`、`/opt/mao-data/runtime/deploy.flock: Permission denied` 与 `EACCES: permission denied, mkdir '/opt/mao-data/share/agents'`。出现最后一项时修正运行用户和 `.env` 权限，不要把 `/opt/mao-data/share` 递归改给 `ubuntu`。

### 行为说明

- **首次部署**：`/opt/mao` 尚无检出时，workflow 用 Actions 自带的 `GITHUB_TOKEN` 克隆仓库，随后把带 token 的临时 URL 换成 `MAO_DEPLOY_GIT_URL`，避免凭据留在线上 git config。
- **后续部署**：自动部署从 Actions 上传的增量 bundle 执行 `git fetch + checkout + merge --ff-only`（快进，不生成合并提交）；线上已是目标提交时跳过更新；手工运行时仍使用线上 origin 的 `git fetch + checkout + pull --ff-only`。
- **安全闸门**：
  - 线上工作区有未提交改动时拒绝拉取，避免 `git pull` 中途失败留下半成品；
  - `--expect-commit` 校验线上拉到的 HEAD 就是本次 CI 校验过的提交，`main` 在 CI 期间又前进时直接中止，不会把未经验证的代码带到线上；
  - SSH 启用 `BatchMode` + `StrictHostKeyChecking`，并用 `ssh-keyscan` 预置目标主机指纹。
- **依赖安装**：用 `/opt/mao/.last-deployed-sha` 记录上次部署的提交，只在该区间内 `package.json` / `package-lock.json` 变化或 `node_modules` 缺失时才跑 `npm ci`，避免每次部署都重装（该标记文件已加入 `.gitignore`，不会影响工作区干净度判断）。
- **desktop 依赖安装**：自动部署在服务器上只构建 `desktop/dist`，因此 desktop 依赖使用 `npm ci --ignore-scripts`，跳过 Electron 二进制下载脚本；Electron 安装包仍由本地或 CI 的 `npm run dist` 构建。
- **部署顺序**：backend-ts → desktop → admin。后端构建、镜像对齐和蓝绿切流成功后才发布前端，避免后端启动失败时新前端请求旧接口。**desktop 必须在 admin 之前**，管理后台浮窗助手的 Embed SDK 产物由 desktop 部署提供，反序则浮窗不出现。
- **健康检查**：部署后仅检查 `active-backend-port` 记录的活跃实例 `/api/v1/health`（9080 或 9081），不接受另一端口的旧实例返回 200 作为成功依据。
- **手动重跑**：`Actions → CI → Deploy to 43.142.86.132 → Run workflow`（环境需选 `production`）。若只想在线上重跑而不重新拉取，可手工执行 `bash /opt/mao/scripts/remote-deploy.sh --no-pull`。

## 七、Electron（可选）

在**开发机**打包 LOCAL 桌面端：

```bash
cd desktop
# 修改 .env.production 为部署域名
npm ci && npm run build && npm run dist
```

产物在 `desktop/release/`。自动更新默认检查 `https://mao.example.com/uploads/releases/`；私有部署改 `desktop/package.json` 的 `build.publish[0].url`。详见 [electron.md](electron.md)。

## 八、安卓 APK（可选）

仅原生壳变更时：

```bash
cd /opt/mao/android && bash build-apk.sh
```

APK 发布到 `/opt/mao-data/uploads/releases/`。详见 [android.md](android.md)。

**不登服务器也能发**：管理后台「系统 → 客户端发布」或 `mao release upload <文件...>` 可把安装包 / 更新清单上传到同一 releases 目录（需 `release:write` 权限，默认仅管理员）。服务端先暂存到与 `uploads/` 平级的私有目录，再按 sha512 校验清单后落位（清单最后），删除被清单引用的文件会被拒绝。Nginx 配置不变，无需新增 location。详见 [release.md](release.md)。

## 九、访问地址

| 用途 | 地址 |
|------|------|
| 桌面 Web | `https://mao.example.com/` |
| 管理后台 | `https://mao.example.com/admin/` |
| Swagger | `https://mao.example.com/api/swagger-ui.html` |

## 十、运维命令

```bash
/opt/mao/backend-ts/restart.sh
tail -f /opt/mao/backend-ts/logs/backend-ts-*.log
sudo systemctl reload nginx
ss -tlnp | grep 9080
```

## 部署后检查

按 [business_process.md](business_process.md) 管理员上线清单验证。常见问题见 [troubleshooting.md](troubleshooting.md)。

## 全文检索索引（V146）

> 当前会话搜索已改为「默认最近 7 天、可改选任意历史区间 + 有界 LIKE」，不再执行 FULLTEXT，也不再因全文失败降级重扫。单次跨度上限、正文扫描的候选会话数、查询超时与并发数都是系统设置「会话搜索」（`session.search*`，缺省 90 个自然日 / 500 个候选会话 / 1500ms / 每人 3 / 全局 5；迁移 V245 写入缺省值），管理后台「系统设置 → 模型任务 → 会话搜索」改完即时生效，见 [settings.md](settings.md#会话搜索阈值sessionsearch2026-12-20-起)。V146 索引已由 V249 下线（`DROP INDEX ft_message_content`，回收约 12GB FTS 辅助表；运行时代码无任何 `MATCH(...) AGAINST(...)` 查询）；`SEARCH_FULLTEXT_ENABLED` 已不影响会话搜索。V241 起新增覆盖索引 `idx_message_session_deleted_role_created (session_id, deleted, role, created_at)`，让时间窗与「只 USER」真正落到索引上；该索引在约 200 万行 / 9GB 的 `message` 表上做在线 DDL（`ALGORITHM=INPLACE, LOCK=NONE`，不阻塞读写），首次包含 V241 的发版会在启动迁移中建索引，健康检查等待时长需相应放宽。

首次包含 V146 的后端发版会在启动迁移里给 `message.content` 建 ngram 全文索引。MySQL 建这个索引时会挡住整表写入（读不受影响），而且新进程要等索引建完才开始监听端口。

发版前在生产库执行：

```sql
SHOW VARIABLES LIKE 'ngram_token_size';
SELECT COUNT(*) AS rows, SUM(LENGTH(content))/1024/1024 AS content_mb
FROM message WHERE deleted = 0;
```

`ngram_token_size` 必须是 2。耗时大约按 30MB 正文一分钟估算，数据目录空闲空间不小于 `message` 表的 `data_length`。把 `MAO_BLUE_GREEN_HEALTH_RETRIES` 设成大于预估秒数（间隔 1 秒），再跑 `bash scripts/restart-backend.sh`。健康检查默认只等 60 秒，超时会杀掉正在建索引的新进程，索引会回滚，重跑会再来一次，不会跳过。

只有日志出现 `Flyway migrated V146__message_content_fulltext.sql` 才算迁移完成。切流后按当前口径抽查：确认默认最近 7 天可搜索用户消息，改选任意历史区间（跨度不超过系统设置「会话搜索 → 时间范围上限」，缺省 90 个自然日）后可搜索并点开命中定位，确认超出上限的区间被拒绝；无需再通过 `SEARCH_FULLTEXT_ENABLED` 切换搜索路径。全文索引已由 V249 下线（V146 建、V249 删，空库重放全部迁移结果一致）；删除前确认无外部 `MATCH(...) AGAINST(...)` 依赖，`DROP INDEX` 是 `message` 大表 DDL，仍需低峰执行。

## 容器隔离运行时（V0.0.295）

`MAO_CLOUD_RUNTIME=docker` 启用用户运行时容器隔离：该用户的 CLOUD 会话中，shell、文件工具（read/write/edit/glob/grep）、MCP stdio、云端终端在每用户独立 Docker 容器内执行，容器内只挂载该用户自己的数据目录，跨用户数据不可读；MySQL / JWT secret / LLM key / 平台级 IM appSecret 不进容器，用户级凭据（Git token、MAO_TOKEN 等）由宿主机每次派发时下发。`MAO_CLOUD_RUNTIME=host`（默认）行为与历史版本完全一致。

**全局开关也可在管理后台切换**：系统设置 → 平台与运维 → 运行环境 → 「用户运行时模式」。DB 值（`system_setting.runtime.mode`，V160）优先于 `MAO_CLOUD_RUNTIME`，保存后无需重启、5 秒内生效；切到 `docker` 时后端先执行容器预检（Docker 可用 + 镜像存在 + socket 根目录可写 + **用当前 dist 在镜像内实际加载一次 runtime-agent 与 sharp / node-pty**），预检失败直接拒绝保存并返回原因，不会出现「配置已是 docker 但机器上跑不起来」。`MAO_CLOUD_RUNTIME` 从此只作为缺省值（DB 行缺失 / 值非法 / 查询失败时使用）。

### 前置条件

1. **Docker**：生产机安装 Docker（`docker version` 可用）。容器使用默认 bridge 网络，可出网（npm/pip 安装、curl 外部 API），不对外暴露任何端口，进出只走 Unix socket。
2. **运行时镜像**：构建 `mao-runtime` 镜像。基础为 Node + bash + git + coreutils + 与镜像 Node ABI 匹配的 `sharp`/`node-pty`；另内置常用能力（均可用 `INSTALL_*` 构建参数关闭）：系统 Chrome 与全局 `@playwright/cli`（browser-use）、`lark-cli` 官方二进制（飞书技能）、CJK/emoji 字体 + 简体字形修正（独立 `Noto Sans CJK SC`，fontconfig 对 `zh` 优先 SC，matplotlib 默认中文字体）、Python 基础库/数据档（pyflakes、openpyxl、xlsxwriter、Pillow、requests、python-docx、pypdf、PyMySQL、pandas、matplotlib）。缺字体时浏览器直播/截图中文显示为豆腐块或日式字形：

   ```bash
   bash scripts/restart-backend.sh            # 构建后端并自动对齐镜像，然后蓝绿重启
   bash scripts/align-runtime-image.sh        # 只对齐镜像（可独立运行，幂等）
   bash scripts/align-runtime-image.sh --force   # 强制重建（如宿主机 Node 升级）
   bash scripts/build-runtime-image.sh --print-deps-hash   # 只打印当前 lock 指纹

   构建默认走国内源（apt 阿里云 / npm npmmirror / pip 腾讯云），海外构建机可用 `APT_MIRROR` / `NPM_REGISTRY` / `PIP_INDEX_URL` / `PIP_TRUSTED_HOST` 覆盖；Chrome / lark-cli / playwright-cli 版本分别用 `CHROME_DEB_URL` / `LARK_CLI_VERSION` / `PLAYWRIGHT_CLI_VERSION` 固定。
   ```

   镜像依赖来源是 `backend-ts/package.json` + `package-lock.json`（`npm ci --omit=dev`），不再维护手写包清单。**宿主机 Node 升级后必须同步重建镜像**（`align-runtime-image.sh --force`），否则容器内读图（sharp）与终端（node-pty）静默失败。

   对齐脚本把 `package-lock.json` 的 sha256 前 16 位与 `mao-runtime:latest` 的 `org.mao.runtime.deps-hash` label 比对：一致时直接退出，不构建、不重启；不一致时先构建临时 tag，用当前 `backend-ts/dist` 在镜像内加载 runtime-agent / sharp / node-pty 冒烟，通过后才创建 `YYYY-MM-DD-<sha>` dated tag 并把 `latest` 指向新镜像。构建或冒烟失败会非零退出，旧 `latest` 保持不变，部署脚本应随之中止。dated tag 默认保留最近 2 个（`MAO_RUNTIME_ALIGN_KEEP` 可调），用于回滚。

   外部自建部署脚本（如 `/data/deploy-mao.sh`，不在本仓库内）需在「构建 backend」之后、「后端蓝绿切换」之前插入：

   ```bash
   bash /opt/mao/scripts/align-runtime-image.sh
   ```

   后端预检会比对当前 lock 与镜像 label，但**加载冒烟仍是硬闸门**：预检用当前 dist 在镜像内实际加载一次 runtime-agent 与 sharp / node-pty，能加载时指纹不一致只告警，加载失败才拒绝切换并提示重建。因此 lock 变化（新增 / 升级依赖）后应重建镜像；忘记重建时，后台切换 docker 会以明确错误拒绝，而不是让每个用户任务等满 15 秒后报「容器运行时通道连接超时」。

   预检结果会缓存在后端内存：成功后在进程生命周期内直接放行；失败后 30 秒内所有容器入口（工具 / 终端 / MCP）立即返回「原因 + 处置」，不再逐次等待 15 秒连接超时；窗口到期自动重新预检，Docker 或镜像恢复后无需重启后端。并发预检共享同一次执行，避免同一时刻重复跑镜像冒烟。管理后台「系统设置 → 运行环境」可查看运行模式、镜像是否可用、依赖指纹是否一致、最近一次预检结果与在线容器连接用户（页面只读查询，不主动触发预检）。

   容器侧依赖闭包由 `container-dependency-closure.spec.ts` 在 CI 中守门：运行时 bare import 必须属于生产依赖，`import type` 不要求镜像内存在；非字面量动态 import 会被拒绝；闭包也不得进入 `harness/experience/` 等宿主服务目录（容器侧共享逻辑只允许从 `harness/shared/` 引入）。
3. **数据目录**：`/opt/mao-data/runtime/channels`（socket 根）与 `/opt/mao-data/deps`（持久依赖）需存在且后端进程可写（首次启动预检会校验，不满足直接启动失败，不静默降级）。
4. **上传目录**：图片产物（`generate_image` / `edit_image`）落 `{FILE_UPLOAD_DIR}/{userId}/`（宿主机按用户隔离、同名挂入容器），外网经 Nginx `^~ /uploads/` 与 `^~ /api/uploads/` 两个前缀访问；按用户隔离后请确认 Nginx 配置含这两个 location（见上文 Nginx 片段），否则图片类 `file.url` 会被扩展名正则 location 吞掉变 404。
5. **发送附件快照目录**：`/opt/mao-data/send-files`（`FILE_SEND_DIR`）由后端启动自动创建，需存在且后端进程可写。快照只经 `/api/v1/files/send-download` 属主鉴权下发：**不要**给它加 Nginx `alias`（见上文 Nginx 片段注释），也不要挂进工具容器（挂载清单变化会让存量容器按指纹重建，且可写挂载会让 Agent 删掉刚发出的附件）。目录不计入用户配额、只增不减，建议纳入 `df` 监控并定期清理。`FILE_SEND_DIR` 不得配在 `FILE_UPLOAD_DIR` 之内，误配启动即拒。
6. **share 目录（按 Agent 隔离）**：`/opt/mao-data/share`（`MAO_SHARE_DIR` 可覆盖）由后端启动自动创建。目录结构为 `agent-experience/<agentId>/`（各 Agent 团队经验库，Agent 会话可读写沉淀经验，管理后台可维护）与 `agents/<agentId>/`（各 Agent 私有区：投放品、脚本、产物）。**容器内每个 Agent 只挂载自己的这两条子路径**（rw 同名挂载），其他 Agent 目录在容器文件系统层面不存在；挂载清单参与容器指纹，升级后存量容器自动重建。管理员投放：把文件放到目标 Agent 的 `agents/<目标AgentId>/`，目录级挂载即时生效（无需重启或重建容器）；多 Agent 需同一文件时逐个复制（无公共投放区）。建议属主与后端运行用户一致、权限 755（`settings.xml` 等含凭据文件建议 600）。目录不计入用户配额、占满磁盘影响全体服务，建议纳入 `df` 监控；经验库由 Agent 自动写入，建议每日快照兜底（示例：`0 3 * * * tar -czf /opt/mao-data/backup/share-$(date +\%F).tgz -C /opt/mao-data share && find /opt/mao-data/backup -name 'share-*.tgz' -mtime +14 -delete`）。

#### share 按 Agent 隔离的存量迁移

旧布局把 `scripts/`、`tools/`、`settings.xml` / `settings_t.xml` 直接放在 share 根目录，文件与 DB（经验库正文、定时任务 prompt、工作区规则快照）中也记录着这些旧绝对路径。升级到按 Agent 隔离后，新容器只能看到 `agent-experience/<agentId>/` 与 `agents/<agentId>/`，因此存量数据须用 `scripts/migrate-share-per-agent.sh` 一次性迁移。脚本要求 root 执行，默认值面向生产（`SHARE_DIR=/opt/mao-data/share`、`BACKEND_ENV=/opt/mao/backend-ts/.env`、`BACKUP_ROOT=/opt/mao-data/backup`、`AGENTS=1,3,4,5,6,7`、`SETTINGS_MAP=1:settings.xml,3:settings.xml,4:settings.xml,5:settings.xml,6:settings_t.xml`），执行前先复核 `--settings-map` 是否与现网投放一致：

```bash
cd /opt/mao
bash scripts/migrate-share-per-agent.sh plan                 # 只读预演：列出将建目录、将复制/替换的文件、DB 命中行
bash scripts/migrate-share-per-agent.sh apply --phase=1      # 全量备份 + 建 agents/<id>/ + 分发脚本/配置 + README + 删试验副本
bash scripts/migrate-share-per-agent.sh apply --phase=2      # 更新 DB 与文件引用（逐文件备份，含 DB 前像）
# 部署包含挂载收窄的后端代码并完成回归
bash scripts/migrate-share-per-agent.sh verify               # 等价 --pre-phase3；旧根目录残留计 WARN
# 观察 ≥1 天，确认无任务再引用旧路径
bash scripts/migrate-share-per-agent.sh apply --phase=3      # 残留先打包再删除根目录 scripts/、settings.xml、settings_t.xml
bash scripts/migrate-share-per-agent.sh verify --post-phase3 # 旧残留计 FAIL，应为 FAIL=0
```

- **阶段不可跳步**：phase2 会校验 phase1 产物，phase3 会校验迁移前置提示；代码部署必须落在 phase2 与 phase3 之间。
- **备份**：默认写入 `/opt/mao-data/backup/share-migrate-<时间戳>/`，含 `share-full.tgz`（phase1 全量）、`files/`（phase2 逐文件前像）、`db-before.sql`（被改行的 `REPLACE` 语句）、`phase3-residual.tgz`（phase3 待删残留）。回滚时先停写，再按需恢复前像。
- **演练**：`--share-dir` 只改脚本读写的目录，文件与 DB 仍按记录中的原路径匹配，因此可在临时副本上配合假 `id` / `mysql` / `mysqldump` 跑通全流程而不触碰生产；重复执行幂等，0 命中会提示「无需更新」。
- **例外处理**：`--rules-file` 可追加 `file||old||new` 形式的文件替换规则；规则目标缺失时默认中止，确认可忽略后加 `--allow-missing` 重跑。`verify --no-db` 仅用于显式跳过 DB 校验。
- **迁移后**：根目录旧 `scripts/`、`settings.xml`、`settings_t.xml` 删除前先确认已有 Agent 副本；新文件投放一律进 `agents/<目标AgentId>/`，多 Agent 需逐个复制。

### 配置（环境变量，见 config.md）

| 变量 | 默认 | 说明 |
|---|---|---|
| `MAO_CLOUD_RUNTIME` | `host` | 部署缺省值：`docker` 为容器模式。管理后台「系统设置 → 运行环境 → 用户运行时模式」优先，后台未配置 / 值非法时回落此值 |
| `MAO_CONTAINER_IDLE_MINUTES` | `60` | 空闲回收阈值。**必须大于管理后台「系统设置」的 shell 会话空闲超时（默认 30）**：容器先停会把容器内全部 shell 会话与后台任务杀掉 |
| `MAO_CONTAINER_MAX_LIFETIME_HOURS` | `72` | 强制重建阈值 |
| `MAO_CONTAINER_MEMORY_MB` / `MAO_CONTAINER_CPUS` / `MAO_CONTAINER_PIDS_LIMIT` | 2048 / 2 / 512 | 单容器资源上限。容器内 `NODE_OPTIONS=--max-old-space-size` 自动设为内存上限的 3/4（如 8192→6144），并统一 `--ulimit core=0` 禁写 core dump（避免 V8 OOM abort 时 apport 把 2~3.5GB core 写进宿主系统盘） |
| `MAO_CONTAINER_IMAGE` | `mao-runtime:latest` | 运行时镜像 |
| `MAO_CONTAINER_DIST_DIR` | `/opt/mao/backend-ts/dist` | 当前后端构建产物绝对路径；`align-runtime-image.sh` 用它做部署前冒烟 |
| `MAO_RUNTIME_ALIGN_KEEP` | `2` | `align-runtime-image.sh` 保留的 dated tag 数量 |
| `MAO_CONTAINER_CHANNEL_DIR` | `/opt/mao-data/runtime/channels` | socket 根目录（每用户子目录） |
| `MAO_CONTAINER_DEPS_DIR` | `/opt/mao-data/deps` | 持久依赖目录（npm -g / pip 安装位置，容器重建不丢） |
| `MAO_CONTAINER_TMP_DIR` | `/opt/mao-data/tmp` | 每用户 /tmp 持久根：`{tmpDir}/{userId}` 挂到容器 `/tmp`（stop/重建不丢），目录权限 1777 |
| `MAO_CONTAINER_TMP_RETENTION_DAYS` | `7` | /tmp 过期清理阈值（按 mtime，天）；容器创建与空闲巡检时顺带清理，0/负数按 7 处理 |

### 灰度与回收

- 全局切换：管理后台「系统设置 → 平台与运维 → 运行环境 → 用户运行时模式」（host / docker），保存即生效、无需重启；切到 docker 时先预检，失败拒绝保存。DB 值优先于 `MAO_CLOUD_RUNTIME`。
- 用户级覆盖：管理后台「用户管理 → 编辑用户 → 运行时模式」（跟随全局 / 容器隔离 / 宿主机）。先对内部账号开启观察，再逐步放大。
- 空闲回收只 `docker stop` 不删（数据在挂载卷，秒级恢复）；容器内有活跃 shell 会话 / 未消费后台任务 / attach 中终端时不回收。异常容器兜底清理：`scripts/container-gc.sh`（建议 cron 每 10 分钟）。
- 切换（全局或单用户）到 docker 模式时，其宿主机上仍活着的旧 shell 会话会被终止，不做迁移。
- 容器内固定注入 `LANG=C.UTF-8`（0.0.479 起），locale 敏感命令对中文等多字节内容的行为与宿主机对齐；env 随 `docker run` 固化，升级前已存在的容器需重建后生效。

### 运维排查

- 容器名 `mao-user-{userId}`；socket 位于 `{MAO_CONTAINER_CHANNEL_DIR}/{userId}/runtime.sock`，容器接入需通过该目录下的 token 校验（其他用户的容器挂载不到该目录）。
- 挂载清单由后端集中生成并审计（启动日志 `[container-mount]`），含每行容器内路径、宿主机源路径与 rw/ro。
