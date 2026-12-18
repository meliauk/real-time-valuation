# 部署文档

本文记录当前线上部署的完整形态、发布流程与回滚方式。涉及密钥的位置只写「存放处」，不记录明文。

- 运行配置与本地开发见[根 README](../README.md)
- 架构与技术决策见[技术文档](TECHNICAL.md)
- 数据链路见[数据流转](DATA_FLOW.md)

---

## 日常检查

直接双击项目根目录的「检查线上同步.cmd」，或运行 `npm run sync:status`。只需要 Python 3，不读取 .private。脚本检查主站版本、跨域预检、公开健康信息和未登录请求的 401 响应。退出码 0 表示服务正常，1 表示有处理中的任务，2 表示未通过或未能完成检查。具体处理见[日常使用说明](日常使用说明.txt)。

`npm run sync:check` 是发版前检查，需要 SSH 和 Supabase 管理权限。日常检查无需此命令。当前发布脚本会保留旧发布目录、静态资源、归档和配置备份，定期检查两台机器的剩余磁盘空间。清理前先核对 current 软链接和要保留的回滚版本。

## 已有生产环境启用账号队列

在已配置本机私有文件且能直连两台主机 SSH 的 Windows 终端执行 `npm run sync:deploy`。该命令会校验 SSH 主机密钥、Supabase 项目、Redis 与 API，运行测试、构建、扫描私密数据，并仅上传前端 dist 和后端产物。生产配置备份在 /etc/fund-sync-backup-<发布编号>/。脚本会重启 API 并重载 Nginx，验证队列轮询、未登录同步请求返回 401 及站点版本号。变更阶段检查失败会尝试恢复原有软链接与配置，数据库函数保留。不会调整 Redis 服务配置或防火墙。执行后核对健康状态及测试账号同步。

本节仅适用于已发布的应用。不要重新执行初始化命令或用空文件替换 /etc/fund-api.env。按 SQL、API、Nginx、前端的顺序发布。

1. 核对 Supabase 项目和已存在的 account_snapshots，执行 [user-sync-queue.sql](../server/sql/user-sync-queue.sql)。如果使用本机私有配置，可先运行 `python -B scripts/production_sync.py check`，再执行 `python -B scripts/production_sync.py sql`。检查命令会核对 SSH known_hosts、API、Redis 和项目，缺失公开密钥时会回填到本地文件。sql 仅在缺少队列函数时安装。
2. 在 /etc/fund-api.env 保留已有密码及密钥，设置 NODE_ENV=production、DATA_MODE=supabase、SYNC_ENABLED=true、REDIS_ENABLED=true。生产 Supabase 模式下两开关省略时默认启用，明确的 false 优先。生产 Redis 必须配置密码。使用受保护的内网或加密隧道，不将账号快照直接通过明文公网传输。确认 Redis 已配置持久化及 noeviction，按实际可用内存规划容量。
3. 按第 4.3 节发布 API。后台任务随 fund-api 启动。确认 /health 的 redis 为 ready，sync.enabled、queueEnabled、workerRunning 均为 true。pending 统计尚未完成的任务，retrying 是其中记录过重试的数量。null 表示统计不可用。workerRunning 依据最近 15 秒内的成功轮询，不代表数据库写入已验证。
4. 在 /etc/nginx/snippets/fund-site.conf 原有 location /api/v1/ 中加入 client_max_body_size 512k，执行 `nginx -t && systemctl reload nginx`。前端自动发布时内置 VITE_SYNC_API_URL=https://fund-api.v0710.top，仍需仓库公开密钥。上线后用测试账号验证同步状态及云端版本递增。
5. 回退前先停止新任务，确认队列清空。保留账号数据和 RPC。若仅停用 Redis，设置 REDIS_ENABLED=false 并重启 API，写入将直接调用数据库函数。

### 本机私有配置

项目根目录 .private/.env.local 只保留在当前设备，禁止上传或作为前端环境文件使用。Python 依赖为 paramiko、python-dotenv、requests。运行 `npm run dev:local` 启动本地页面，公开密钥不可用时使用游客模式。登录后会通过本地代理向生产同步接口写入真实账号。普通 `npm run dev` 不读取此文件。管理令牌、SSH 密码和 Redis 密码不得设置为 VITE_ 变量。

## 1. 拓扑

| 角色 | 地址 | 规格 | 说明 |
| --- | --- | --- | --- |
| 应用服务器 | `129.225.186.19` | 2 vCPU / 952 MB / Ubuntu 20.04 | 前端静态站 + 独立 API + Nginx + 证书 |
| 缓存服务器 | `129.225.162.211` | 2 vCPU / 952 MB / Ubuntu 20.04 | Redis（`requirepass`，仅被应用服务器跨机访问） |
| 静态备份 | GitHub Pages | — | 同一份 `dist`，域名已不指向它，仅作冗余 |
| 数据库与认证 | Supabase `mkrwnqvpdhnlixbtbikk` | PostgreSQL 17.6 / ap-northeast-1 | 净值表、账号快照、Auth |

域名与证书：

| 域名 | 指向 | 用途 | 证书 |
| --- | --- | --- | --- |
| `fund.v0710.top` | A → `129.225.186.19` | 主站（前端 + `/api/v1`） | `/etc/letsencrypt/live/fund.v0710.top/` |
| `fund-api.v0710.top` | A → `129.225.186.19` | 备用入口与前端 API 基地址 | `/etc/letsencrypt/live/fund-api.v0710.top/` |
| `oci.v0710.top` | 七牛 CDN | 与本项目无关 | — |

目录约定：

```text
/apps/fund-api/
  node/                 Node 22.20.0 运行时
  releases/<id>/        API 发布目录（dist + package.json）
  current -> releases/<id>
/etc/fund-api.env       后端运行参数（600，root 所有）
/apps/fund-web/
  releases/<id>/       前端发布目录（dist 内容）
  current -> releases/<id>
/etc/nginx/conf.d/fund-api.conf        双域名入口
/etc/nginx/snippets/fund-site.conf     前端站点与 /api/v1 反代（两个域名共用）
```

---

## 2. 服务器初始化（一次性）

按顺序执行，命令均在应用服务器上以 root 运行。

### 2.1 运行时与账号

```bash
mkdir -p /apps/fund-api
curl -fsSL -o /tmp/node.tar.xz https://nodejs.org/dist/v22.20.0/node-v22.20.0-linux-x64.tar.xz
tar -xJf /tmp/node.tar.xz -C /apps/fund-api/node --strip-components=1
useradd --system --home-dir /apps/fund-api --shell /usr/sbin/nologin fund-api
```

### 2.2 systemd 服务

```bash
cat > /etc/systemd/system/fund-api.service <<'EOF'
[Unit]
Description=Fund data API
After=network-online.target
Wants=network-online.target

[Service]
User=fund-api
Group=fund-api
WorkingDirectory=/apps/fund-api/current
EnvironmentFile=/etc/fund-api.env
ExecStart=/apps/fund-api/node/bin/node --max-old-space-size=160 dist/main.js
Restart=on-failure
RestartSec=5
NoNewPrivileges=true
PrivateTmp=true
ProtectHome=true
ProtectSystem=strict

[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload && systemctl enable --now fund-api
```

### 2.3 运行参数

```bash
install -m 600 -o root -g root /dev/null /etc/fund-api.env
```

按第 5 节填写。生产环境校验规则见 [server/src/config.ts](../server/src/config.ts)：`NODE_ENV=production` 时不允许 `mock`，Redis 必须带密码，`FRONTEND_ORIGIN` 必须是 https 且不带尾斜杠。

### 2.4 Nginx 与证书

```bash
# 站点片段（两个域名共用）
mkdir -p /etc/nginx/snippets
# 内容见第 3.2 节
certbot certonly --webroot -w /var/www/html -d fund-api.v0710.top \
  --email <管理员邮箱> --agree-tos --no-eff-email -n
# DNS 指向本机后再补主域名
certbot certonly --webroot -w /var/www/html -d fund.v0710.top \
  --email <管理员邮箱> --agree-tos --no-eff-email -n
nginx -t && systemctl reload nginx
systemctl enable --now certbot.timer
# 续期后自动重载
printf '#!/bin/sh\nsystemctl reload nginx\n' > /etc/letsencrypt/renewal-hooks/deploy/reload-nginx.sh
chmod +x /etc/letsencrypt/renewal-hooks/deploy/reload-nginx.sh
```

### 2.5 防火墙

Oracle 镜像默认只放行 22，其余被 `REJECT`。同时需要在云控制台安全列表放行 80/443。

```bash
iptables -I INPUT 5 -p tcp --dport 80 -m state --state NEW -j ACCEPT
iptables -I INPUT 5 -p tcp --dport 443 -m state --state NEW -j ACCEPT
mkdir -p /etc/iptables && iptables-save > /etc/iptables/rules.v4
# 开机恢复（oneshot，避免规则在重启后丢失）
cat > /etc/systemd/system/fund-iptables.service <<'EOF'
[Unit]
Description=Restore fund-api iptables rules
Before=network-pre.target
Wants=network-pre.target
DefaultDependencies=no

[Service]
Type=oneshot
ExecStart=/sbin/iptables-restore /etc/iptables/rules.v4
RemainAfterExit=yes

[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload && systemctl enable fund-iptables
```

---

## 3. Nginx 配置

### 3.1 入口 `/etc/nginx/conf.d/fund-api.conf`

```nginx
server {
    listen 80 default_server;
    listen [::]:80 default_server;
    server_name fund.v0710.top fund-api.v0710.top _;

    location /.well-known/acme-challenge/ { root /var/www/html; }
    location / { return 301 https://$host$request_uri; }
}

server {
    listen 443 ssl http2;
    listen [::]:443 ssl http2;
    server_name fund.v0710.top;

    ssl_certificate     /etc/letsencrypt/live/fund.v0710.top/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/fund.v0710.top/privkey.pem;
    ssl_protocols TLSv1.2 TLSv1.3;

    include /etc/nginx/snippets/fund-site.conf;
}

server {
    listen 443 ssl http2;
    listen [::]:443 ssl http2;
    server_name fund-api.v0710.top;

    ssl_certificate     /etc/letsencrypt/live/fund-api.v0710.top/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/fund-api.v0710.top/privkey.pem;
    ssl_protocols TLSv1.2 TLSv1.3;

    include /etc/nginx/snippets/fund-site.conf;
}
```

### 3.2 站点片段 `/etc/nginx/snippets/fund-site.conf`

```nginx
root /apps/fund-web/current;
index index.html;
gzip on;
gzip_min_length 1024;
gzip_types text/plain text/css application/javascript application/json image/svg+xml;
client_max_body_size 16k;

# 入口 HTML 不缓存，保证发版即时生效
location = /index.html {
    add_header Cache-Control "no-cache, must-revalidate";
    try_files $uri =404;
}

# 带哈希的静态资源长期缓存
location /assets/ {
    add_header Cache-Control "public, max-age=31536000, immutable";
    try_files $uri =404;
}

location /api/v1/ {
    client_max_body_size 512k;
    proxy_pass http://127.0.0.1:3000;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_set_header X-Forwarded-Proto https;
    proxy_connect_timeout 2s;
    proxy_read_timeout 30s;
}

location = /health {
    proxy_pass http://127.0.0.1:3000/health;
    proxy_set_header Host $host;
    proxy_connect_timeout 2s;
    proxy_read_timeout 10s;
}

location / { try_files $uri $uri/ /index.html; }
```

要点：后端只监听 `127.0.0.1:3000`，公网只经 Nginx 访问；`/api/v1` 与前端同域，浏览器不再触发跨域预检。

---

## 4. 发布流程

### 4.1 前端（自动）

推送到 `master` 即触发 [deploy.yml](../.github/workflows/deploy.yml)，三个作业并行收尾：

| 作业 | 动作 |
| --- | --- |
| `build` | `npm ci` → `npm test` → `npm run build`，并抓取线上仍被引用的旧 assets 一并打包 |
| `deploy` | 发布到 GitHub Pages（备份站） |
| `deploy-web` | 用 `SERVER_SSH_KEY` 登录应用服务器，上传 `dist` 压缩包并执行 [web-activate.sh](../deploy/web-activate.sh) |
| `deploy-api` | 构建 `server/` 并执行 [activate.sh](../deploy/activate.sh) 更新后端，详见 4.3 |

`web-activate.sh` 只做四件事：解包到 `releases/<run id>`、切换 `current` 软链、保留最近 5 个版本、本机健康检查。**它不修改 Nginx 配置**，避免覆盖证书与域名设置。

### 4.2 前端（手工兜底）

CI 不可用时在本地执行：

```powershell
npm run build
tar -czf web.tgz -C dist .
scp web.tgz root@129.225.186.19:/apps/fund-web/<id>.tgz
```

```bash
ssh root@129.225.186.19 "bash -s -- <id>" < deploy/web-activate.sh
```

`<id>` 必须是「数字-数字」形式（如 `1234-1`），脚本会做格式校验；不符合时请改用手工切换：

```bash
ssh root@129.225.186.19
mkdir -p /apps/fund-web/releases/manual-$(date +%s)
tar -xzf /apps/fund-web/manual.tgz -C /apps/fund-web/releases/manual-$(date +%s)
ln -sfn /apps/fund-web/releases/manual-<上一步时间戳> /apps/fund-web/current
```

### 4.3 后端 API（自动）

`deploy-api` 作业在 [deploy.yml](../.github/workflows/deploy.yml) 内，条件为 `master` + 变量 `API_DEPLOY_ENABLED=true`：

1. 在 `server/` 执行 `npm ci`、`npm test`、`bash -n ../deploy/activate.sh`
2. 打包 `dist`、`package.json`、`package-lock.json` 为 `fund-api.tgz`
3. scp 上传到 `/apps/fund-api/<run id>.tgz`
4. ssh 执行 [activate.sh](../deploy/activate.sh)：解包、`npm ci --omit=dev`、切换 `current`、重启服务，15 次探活失败则切回上一版本；成功后按时间只保留最近 5 个发布目录（`current` 指向的目录永不删除）

[deploy-server.yml](../.github/workflows/deploy-server.yml) 已改为只做检查（安装、测试、打包脚本语法），不再部署，避免与 `deploy-api` 重复执行。

手工兜底：

```powershell
npm --prefix server ci
npm --prefix server test
npm --prefix server run build
tar -czf server/fund-api.tgz -C server dist package.json package-lock.json
scp server/fund-api.tgz root@129.225.186.19:/apps/fund-api/<id>.tgz
```

```bash
ssh root@129.225.186.19 "bash -s -- <id>" < deploy/activate.sh
```

`activate.sh` 会在 `releases/<id>` 内执行 `npm ci --omit=dev`，切换 `current` 后重启服务，15 次本机探活失败则自动切回上一版本。

### 4.4 回滚

```bash
# 前端：切回上一个目录（不重启 Nginx，软链切换即时生效）
ls -1dt /apps/fund-web/releases/* | head -3
ln -sfn /apps/fund-web/releases/<上一个> /apps/fund-web/current

# 后端：切回后重启
ln -sfn /apps/fund-api/releases/<上一个> /apps/fund-api/current
systemctl restart fund-api
curl -s http://127.0.0.1:3000/health
```

---

## 5. 环境变量

`/etc/fund-api.env`（600，root 所有，服务进程只读）：

| 键 | 当前值或说明 |
| --- | --- |
| `NODE_ENV` | `production` |
| `API_PORT` | `3000`，仅本机监听 |
| `FRONTEND_ORIGIN` | `https://fund.v0710.top`，不符合则跨域被拒 |
| `DATA_MODE` | `supabase`；不可用时可改 `disabled` 让接口返回 503 `DATA_DISABLED` |
| `SYNC_ENABLED` | `true`，开启账户异步提交 |
| `REDIS_ENABLED` / `REDIS_HOST` / `REDIS_PORT` | `true` / `129.225.162.211` / `6379` |
| `REDIS_PASSWORD` | 存放于该文件，不入库、不入文档 |
| `SUPABASE_URL` | `https://mkrwnqvpdhnlixbtbikk.supabase.co` |
| `SUPABASE_KEY` | `sb_secret_` 开头，仅服务端使用 |
| `HOT_FUNDS` / `REFRESH_SECONDS` | 默认空 / `120` |
| `COLLECT_ENABLED` / `COLLECT_URL` / `COLLECT_TOKEN` | 默认关闭，缺授权接口时不启用 |

前端构建变量由工作流注入，不落盘到服务器：

| 变量 | 值 |
| --- | --- |
| `VITE_SUPABASE_URL` | 项目 HTTPS 源地址 |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | 仓库变量，`sb_publishable_` 开头 |
| `VITE_SYNC_API_URL` | `https://fund-api.v0710.top` |
| `VITE_NAV_API_URL` | `https://fund-api.v0710.top` |
| `VITE_NAV_MODE` / `VITE_NAV_CODES` | `prefer` / `*` |

---

## 6. Supabase

### 6.1 建表

在 SQL Editor 依次执行（也可用管理 API 或 psql 连接执行）：

| 顺序 | 文件 | 作用 |
| --- | --- | --- |
| 1 | [fund-nav.sql](../server/sql/fund-nav.sql) | `fund_nav_public` 与 `fund_nav_latest` 视图 |
| 2 | [nav-ingestion.sql](../server/sql/nav-ingestion.sql) | `nav_revisions` 与 `import_nav` 函数 |
| 3 | [user-sync.sql](../server/sql/user-sync.sql) | `account_snapshots` 与 `save_snapshot` 函数，并撤销旧 `user_configs` 客户端权限 |
| 4 | [user-sync-queue.sql](../server/sql/user-sync-queue.sql) | `apply_queued_snapshot` 函数，供服务端同步队列写入 |
| 4 | [user-sync-queue.sql](../server/sql/user-sync-queue.sql) | 账号快照队列写入 |

数据库连接（直连被墙时用连接池）：

```text
host: aws-1-ap-northeast-1.pooler.supabase.com
port: 6543
user: postgres.mkrwnqvpdhnlixbtbikk
db:   postgres
```

### 6.2 认证与发信

| 项 | 值 |
| --- | --- |
| 注册确认 | `mailer_autoconfirm=true`，注册即可登录 |
| 自定义 SMTP | `smtp.qq.com:465`，发件人名称「基攻宝」，账号与授权码在 Supabase 控制台 |
| 找回密码 | 登录页「忘记密码？」调用 `/auth/v1/recover`，经上述 SMTP 发信 |

### 6.3 密钥

| 密钥 | 存放 | 用途 |
| --- | --- | --- |
| `sb_publishable_...` | GitHub 仓库变量 | 浏览器端云同步 |
| `sb_secret_...` | `/etc/fund-api.env` | 服务端读净值表 |
| 数据库密码 | 密码管理器 | 建表与排查，不写入仓库 |
| Management Token（`sbp_`） | 仅个人使用，用完即弃 | 批量改 Auth 配置与执行 SQL |

---

## 7. GitHub 配置

仓库 `meliauk/real-time-valuation`，分支 `master`。

| 类型 | 名称 | 用途 |
| --- | --- | --- |
| 变量 | `VITE_SUPABASE_PUBLISHABLE_KEY` | 前端云同步 |
| 变量 | `VITE_NAV_MODE`、`VITE_NAV_CODES` | 净值比对开关与代码白名单 |
| 变量 | `SERVER_HOST`、`SERVER_PORT`、`SERVER_USER` | 前端发布目标 |
| 变量 | `WEB_DEPLOY_ENABLED`、`API_DEPLOY_ENABLED` | 分别控制前端与后端发布 |
| Secret | `SERVER_SSH_KEY` | 部署用 ed25519 私钥 |
| Secret | `SERVER_KNOWN_HOSTS` | 主机公钥，防中间人 |

更换部署密钥：本地 `ssh-keygen -t ed25519`，公钥追加到服务器 `~/.ssh/authorized_keys`，私钥写入 Secret `SERVER_SSH_KEY`，同时更新 `SERVER_KNOWN_HOSTS`。

---

## 8. 验证清单

```bash
# 后端进程与日志
systemctl is-active fund-api
journalctl -u fund-api -n 50 --no-pager

# 本机接口
curl -s http://127.0.0.1:3000/health
# 期望含 "sync":{"enabled":true,"queueEnabled":true,"workerRunning":true}

# 同步接口未带鉴权应返回 401（说明接口在线且鉴权生效）
curl -s -o /dev/null -w '%{http_code}\n' -H 'Content-Type: application/json' \
  -d '{"expected":0,"payload":{"probe":true}}' \
  --resolve fund-api.v0710.top:443:127.0.0.1 https://fund-api.v0710.top/api/v1/sync

# 经 Nginx（绕开 DNS）
curl -s --resolve fund.v0710.top:443:127.0.0.1 https://fund.v0710.top/health
curl -sI --resolve fund.v0710.top:443:127.0.0.1 https://fund.v0710.top/ | head -3

# 线上版本号应与最新提交短哈希一致
curl -s https://fund.v0710.top/version.json

# 证书与续期
openssl x509 -in /etc/letsencrypt/live/fund.v0710.top/fullchain.pem -noout -enddate
certbot renew --dry-run
```

---

## 9. 故障排查

| 症状 | 常见原因 | 处理 |
| --- | --- | --- |
| 页面停在「正在加载…」 | 旧 HTML 引用了已删除的哈希资源 | 已内置自愈：资源 404 会带 `?v=` 重载一次；仍失败按 `Ctrl+F5` |
| `/health` 返回 502 | API 未启动或崩溃 | `systemctl status fund-api`，看 `journalctl` 报错行 |
| `/api/v1/funds/<code>` 返回 404 `missing` | 净值表无该基金记录（采集未启用） | 属预期；`SELECT count(*) FROM fund_nav_public` 确认为 0 |
| 接口 503 `DATA_DISABLED` | `DATA_MODE=disabled` | 改回 `supabase` 并重启 |
| `/health` 里 `redis` 不是 `ready` | 跨机 6379 不通或密码错 | 在应用服务器 `nc -vz 129.225.162.211 6379`，核对 `REDIS_PASSWORD` |
| 浏览器报跨域 | `FRONTEND_ORIGIN` 与实际访问域名不一致 | 修改后重启服务 |
| 证书告警 | 证书过期或域名解析未指向本机 | `certbot renew`；确认 A 记录 |
| 发布后配置丢失 | 曾有脚本重写 Nginx 配置 | 只允许用 `web-activate.sh` 发布，禁止在发布脚本里写 Nginx |

---

## 10. 运维要点

- **续期**：`certbot.timer` 已启用，续期后用 `renewal-hooks/deploy/reload-nginx.sh` 自动重载；每季度跑一次 `certbot renew --dry-run` 复核。
- **磁盘**：不同发布方式保留策略不同，一键发布不自动清理旧版本。`du -sh /apps/*` 定期检查。
- **内存**：API 进程上限 160 MB（`--max-old-space-size`），整机 952 MB，实测常驻约 24 MB。
- **密钥轮换**：轮换 Redis 密码需同时改服务器 `redis.conf` 与 `/etc/fund-api.env`；轮换 Supabase 密钥只改 `/etc/fund-api.env` 并重启。
- **不要**把任何 `sb_secret_`、数据库密码、SSH 私钥写进仓库、文档或构建日志；前端只允许 `sb_publishable_`。

---

## 11. 已知限制

1. 净值采集未启用：缺授权接口地址与令牌，`fund_nav_public` 为空，`/api/v1/funds/<code>` 会持续返回 404 `missing`，前端自动回落到原行情来源。
3. 前端与接口分属两个域名（`fund` 与 `fund-api`），若要彻底同源，可把 `VITE_NAV_API_URL` 改为相对路径并在两个站点都代理 `/api/v1`。
4. GitHub Pages 自定义域已失效，仅保留 `meliauk.github.io` 作为静态备份。
