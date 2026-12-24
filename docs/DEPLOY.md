# 03 怎么把网页发布出去

## 用户管理

沿用 Supabase 项目和服务端密钥，反向代理放行 POST /api/v1/presence 与 GET /api/v1/admin/users。无需新增 SQL。服务端只允许指定项目中邮箱已确认且与预设摘要相符的账号，其他项目默认无权查看。授权随已验证邮箱归属变化，独立于 QUALITY_ADMINS。更换授权对象时应重新审查并发布服务端配置。

检查未登录访问返回 401，普通账号读列表返回 403。授权账号进入设置，核对分页和人数。Redis 断开时应显示统计不可用。回退时恢复前后端上一版，停止上报后临时键自动过期，不清理同步队列。

## 选股雷达公共扫描

1. 默认不配置。浏览器仍可直接查询行情。先确认数据获取、缓存和公开转发授权，勿把私人持仓填入公共池。独立部署服务端时在 server 目录执行 `npm ci` 和 `npm run build`。
2. 服务端设置 `STOCK_RADAR_CODES=600000,000001`（示例，去重后最多 50 只），可设 `STOCK_RADAR_SECONDS=120`（60 到 300 秒）。重启 API 后检查 `GET /api/v1/stock-radar`。首次采集前可为空，检查示例股票的 fetched 毫秒时间戳、bars 交易日和盘中 move，限每分钟 12 次。每个进程独立采集，避免多实例重复请求。
3. 前端构建时设置 `VITE_STOCK_RADAR_URL=https://api.example.com`，确保服务端跨域来源匹配。打开雷达验证匹配代码可复用，未配置或缓存失效时走直连。回退时去掉前端变量重建，清空服务端股票池并重启，接口应返回 404。内存缓存随进程退出释放。

## 启用核验

1. 既有 Supabase 已执行 fund-nav.sql、nav-ingestion.sql 时，只需先备份，再在 SQL 编辑器执行 [nav-quality.sql](../server/sql/nav-quality.sql)。新表和函数仅服务端使用，账号同步表不变。[事务测试](../server/tests/nav-quality.sql)仅在隔离库运行。
2. 按 [server/.env.example](../server/.env.example) 配置 API 和采集进程。NAV_CHECK_CODES 为 HOT_FUNDS 的子集，逗号分隔六位代码。配置主源 COLLECT_URL、独立源 NAV_VERIFY_URL、可选管理人 NAV_MANAGER_URL 及各自令牌。核对真实上游独立性、授权、历史覆盖和[披露口径](DATA_SOURCES.md#f007-数据保留边界)。启用 COLLECT_ENABLED，重建并重启服务端。显式回填持仓起始日期至最近交易日，核对后只运行一个常驻采集进程。
3. QUALITY_ADMINS 填允许访问的 Supabase 用户 UUID 列表，QUALITY_WEBHOOK 填接受[告警格式](../server/README.md#可选双源核验与监控)的 HTTPS 地址。QUALITY_SLOW_MS 默认 3000。两项可独立关闭。保留既有 Redis 连接配置。
4. 确认核验接口返回可信结果后将 GitHub Actions 变量 VITE_NAV_CHECK_CODES 与 NAV_CHECK_CODES 对齐，重新构建前端。核验代码优先于 VITE_NAV_MODE。用管理员和普通账号分别检查设置页。空清单保持旧路径，旧客户端不会强制核验。
5. 回退时先暂停采集，保留前端核验清单并停用服务端核验读取，检查受影响基金是否停止结算。确认原源可用后再同步清空两端清单并重建。保留异常、净值和更正记录。可单独清空 QUALITY_WEBHOOK 或 QUALITY_ADMINS 并重启相应进程。

[01 功能与操作](../README.md) → [02 数据怎么来](DATA_FLOW.md) → **部署发布**

| 现在要做什么 | 从哪里开始 |
| --- | --- |
| 改持仓、看账号是否同步 | [日常检查](#日常检查)，不用发版 |
| 已有网站，发布本次改动 | [日常发布](#日常发布) |
| 第一次搭服务器 | [首次部署](#首次部署)，配置完成后再走日常发布 |
| 上线后打不开或同步失败 | [排查和回滚](#排查和回滚) |

## 日常检查

有 Python 3 的 Windows 电脑可以双击根目录的「检查线上同步.cmd」，也可在项目根目录运行 `npm run sync:status`。它检查主站版本、网页能否访问接口、后台健康状态和登录保护。无需密码，不改持仓。

- **正常**　服务能响应。个人记录是否保存，看「设置 → 数据管理 → 上次同步」。
- **观察**　还有任务在处理，等一分钟再查。连续积压时保留检查结果。
- **检查**　确认网络，稍后重试。仍异常就把检查窗口截图交给维护人员，不附密码或配置文件。

## 日常发布

### 1. 在自己电脑上检查

在项目根目录运行。第一次安装或依赖变化后先执行 `npm ci`。

```sh
npm test
npm run build
npm run preview
```

打开终端给出的地址，播放宣传片，进入看板，试一次搜索和返回。按 Ctrl+C 结束预览。改过服务端还要运行 `npm --prefix server ci` 和 `npm --prefix server test`。测试失败先修复。**看到 built in 只说明本地打包完成。**

### 2. 检查发布目标，再推送

先记录主站 [version.json](https://fund.v0710.top/version.json) 和服务器两个 `current` 指向的目录，留作回滚依据。涉及数据库变更时先备份，并在测试环境验证兼容性。工作流不会帮你执行 SQL。

由维护者把确认过的改动合入 `master` 并推送。在 GitHub 的 Actions 打开 [Deploy to GitHub Pages](../.github/workflows/deploy.yml)，检查对应提交下的任务。

| 任务 | 成功后代表什么 |
| --- | --- |
| `build` | 前端测试和打包完成 |
| `deploy` | 已上传 GitHub Pages，仍要看主站任务 |
| `deploy-web` | `WEB_DEPLOY_ENABLED=true` 时更新主站，切换 `/apps/fund-web/current` |
| `deploy-api` | `API_DEPLOY_ENABLED=true` 时单独测试、打包和重启后台，切换 `/apps/fund-api/current` |

**容易看错的地方**　仅修改 `docs/` 会跳过这个工作流。根目录 README、server/README 和 src/ 下的文档也有变动时，推送到 master 仍可能发布前后端。拉取请求只做检查。两个服务器任务由各自开关控制，后台可先于前端完成。看到 Skipped 就检查分支和开关。[独立服务端工作流](../.github/workflows/deploy-server.yml)只做检查。

### 3. 验证上线结果

单只 ETF 的后台备用接口随 API 发布。先更新后台，再确认前端构建的 VITE_NAV_API_URL 指向该服务。这个入口与净值比对开关分开。请求 GET /api/v1/etf-flow/510300，核对代码、市场、交易日和净额。503 时检查 DATA_MODE 以及服务器能否访问东方财富日线，不能只看 /health。

- [ ] [线上版本](https://fund.v0710.top/version.json) 与刚发布的前端构建一致。GitHub 最新提交弹窗不能证明已上线。
- [ ] [官网](https://fund.v0710.top/) 能播放视频。手机和电脑都能进[看板](https://fund.v0710.top/#/)，搜索、刷新、前进和后退正常。
- [ ] 运行日常检查。开启队列时检查 [后台状态](https://fund-api.v0710.top/health) 中 redis 为 ready，sync 下 enabled、queueEnabled、workerRunning 均为 true。
- [ ] 用测试账号修改一条自选，等「已同步」后到另一台设备加载并核对。别拿正式持仓做实验。

<details>
<summary>已有专用生产配置的维护者才用的手动发布</summary>

`npm run sync:check` 需要本机私有配置、SSH 和 Supabase 管理权限，可能补写本地公开密钥。`npm run sync:deploy` 会更新真实环境、重启后台并重载 Nginx。不要与 Actions 同时发布。见[生产脚本](../scripts/production_sync.py)。看到 `Production sync active` 和编号后仍要完成第 3 步。

`npm run dev:local` 可连接真实账号。`npm run deploy` 仅走 gh-pages 命令，不执行上述主站和后台发布流程。

</details>

## 可选估值与同步升级

先部署后台，再部署前端。升级沿用原队列表和 RPC，无新增 SQL。验证带令牌的 `GET /api/v1/sync/:ticket` 能区分 202、200、404 和 401。反向代理需允许 GET。回滚前先检查待处理任务，不清空 Redis。

授权模型推送默认关闭。按[数据源接入说明](DATA_SOURCES.md#接入自备数据源)配置后台后，验证快照与事件流，关闭代理对 SSE 的缓冲。前端在构建环境设置 `VITE_ESTIMATE_STREAM=true`，初次保持 `VITE_ESTIMATE_CODES` 为空。当前自动发布工作流没有显式传入这两个变量，使用默认关闭配置。回滚时清空白名单、关闭订阅并重新构建。

## 首次部署

仅搭新环境时使用。**已有服务器不要重新初始化或覆盖环境文件。** 以下按仓库里现有域名和目录编写。换域名还要同步修改工作流、前端构建地址、探活脚本和检查工具。

浏览器 → 主站 `fund.v0710.top` 提供网页 → 浏览器向 `fund-api.v0710.top` 发请求 → Nginx 转给本机 `127.0.0.1:3000` → 后台读取 Supabase，按配置使用 Redis。

### 1. 准备数据库与服务端

1. 先在隔离项目按[服务端说明](../server/README.md)配置账号和净值表。生产启用同步前验证账号隔离、重复提交和冲突。核对 Supabase 邮件发件人、重置密码流程及公开密钥。
2. 在 Linux 应用服务器准备 Node.js 22、npm、Nginx、curl、tar、systemd 和部署账号。创建 `/apps/fund-web`、`/apps/fund-api`，让部署账号能写入。把 Node 运行时放在 `/apps/fund-api/node/bin` 或确保发布环境能找到匹配版本。
3. 创建专用运行用户及组 `fund-api`，参照[服务模板](../deploy/fund-api.service)安装服务。**模板写的是 /srv，发布脚本用 /apps。** 将 WorkingDirectory 设为 `/apps/fund-api/current`，ExecStart 使用实际 Node 路径和 `dist/main.js`。若启用采集服务，同样核对其路径。
4. 在 `/etc/fund-api.env` 填写下表，文件归 root、权限 600。执行 `systemctl daemon-reload`，启用服务。首次上传前还没有 current，等发布脚本切换目录后再启动。部署账号需能按脚本要求无交互重启对应服务。

| 后台配置 | 用途 |
| --- | --- |
| `NODE_ENV=production`、`API_PORT=3000` | 生产禁用 mock。`FRONTEND_ORIGIN=https://fund.v0710.top`，不带末尾斜杠 |
| `DATA_MODE=supabase` | 填 `SUPABASE_URL` 和服务端 `SUPABASE_KEY`。不提供净值时可用 disabled 并关闭同步 |
| `SYNC_ENABLED`、`REDIS_ENABLED` | 明确填 true 或 false。生产 Supabase 模式省略时默认开启同步，Redis 默认随同步开启 |
| `REDIS_HOST`、`REDIS_PORT`、`REDIS_PASSWORD` | 使用 Redis 时填。生产要求密码，使用受保护网络、持久化和 noeviction，监控剩余内存 |
| `COLLECT_ENABLED=false` | 默认不采集。授权数据源接入见[采集和回填](../server/README.md#采集和回填) |

### 2. 让两个域名能访问服务

把域名解析到应用服务器，开放 HTTP/HTTPS，配置证书及续期。先核对[代理模板](../deploy/nginx.conf)，它只覆盖 API 域名的部分路径。根据用途补齐下表。

| 域名与路径 | 应该返回什么 |
| --- | --- |
| 主站 `/` | 根目录 `/apps/fund-web/current`，首页 index.html。入口和 version.json 及时更新，仅带哈希的 assets 长缓存 |
| 主站 `/landing/` | JPG、MP4 文件，视频支持分段读取 |
| API 域名 `/api/v1/` | 转发到 `http://127.0.0.1:3000`，保留请求路径，允许 512k 请求体 |
| API 域名 `/health` | 转发到 `http://127.0.0.1:3000/health`。模板默认会返回 404，日常检查依赖此路径 |

运行 `nginx -t`，通过后再 `systemctl reload nginx`。后台只监听本机。核对证书续期和主站访问 API 时的跨域响应。

### 3. 配置 GitHub Actions

在仓库 Settings → Secrets and variables → Actions 配置。启用 Pages 时将发布来源设为 GitHub Actions。

- **Variables**　`SERVER_HOST`、`SERVER_PORT`（默认 22）、`SERVER_USER`、`WEB_DEPLOY_ENABLED`、`API_DEPLOY_ENABLED`、`VITE_SUPABASE_PUBLISHABLE_KEY`。确认目标后才把对应发布开关设为 true。
- **Secrets**　`SERVER_SSH_KEY` 和已核实的 `SERVER_KNOWN_HOSTS`。不要上传 `.private` 或把服务器密码写进 `VITE_` 变量。
- **前端构建**　工作流指定 `VITE_SUPABASE_URL`、`VITE_SYNC_API_URL` 和 `VITE_NAV_API_URL`。`VITE_NAV_MODE` 在工作流中默认 off，`VITE_NAV_CODES` 默认 *。根目录示例文件使用 compare。先核对库内数据，再按白名单启用 prefer。更改后重新构建前端。

按[日常发布](#日常发布)执行。首次上线没有旧版本可切回，应提前准备维护页面和数据库备份。

## 排查和回滚

| 现象 | 第一步 |
| --- | --- |
| 页面仍旧或一直加载 | 看 version.json 和 deploy-web 的结果，再强制刷新。不要清除持仓数据 |
| 后台 502 | 登录应用服务器，用 `systemctl status fund-api` 和 `journalctl -u fund-api -n 50 --no-pager` 检查 |
| 本机健康检查正常，外网 404 | 核对 API 域名的 Nginx 路径，尤其是 /health |
| 浏览器报跨域 | 检查 FRONTEND_ORIGIN 和实际访问主站是否一致 |
| 净值 404 missing 或 503 DATA_DISABLED | 前者查该代码是否已入库，后者查 DATA_MODE。都不能作为零收益处理 |
| 同步一直排队 | 查 Redis 连接、密码、积压和后台日志。停用队列前先暂停新写入并核对未完成任务 |

[前端脚本](../deploy/web-activate.sh)切换后探活失败会报错，**需要手动切回**。[后端脚本](../deploy/activate.sh)激活或探活失败且存在旧目录时尝试自动切回。先检查实际指向。两套脚本通常只保留最近 5 版。

在服务器先运行 `readlink -f /apps/fund-web/current` 和 `readlink -f /apps/fund-api/current`。核对发布前记录及旧目录仍存在。只恢复出问题的那一端，替换下面的示例编号后再执行。

```bash
# 仅恢复网页，先确认旧目录内有首页
old=/apps/fund-web/releases/1234-1
test -f "$old/index.html" && ln -sfnT "$old" /apps/fund-web/current
```

```bash
# 仅恢复后台，先确认旧目录内有入口文件
old=/apps/fund-api/releases/1234-1
test -f "$old/dist/main.js" && ln -sfnT "$old" /apps/fund-api/current && systemctl restart fund-api
curl -fsS http://127.0.0.1:3000/health
```

已启用采集时同步检查并重启 fund-collector。切回目录不会撤销数据库、环境变量或 Nginx 变更。重新执行上线验证，核对账号记录后再恢复写入。
