# 基攻宝 · 实时基金估值

[日常使用说明](docs/日常使用说明.txt) · Windows 双击根目录「检查线上同步.cmd」或执行 `npm run sync:status`，无需登录服务器。

基攻宝是一款支持桌面和手机的基金看板。可以搜索基金、管理自选与持仓、查看盘中估算和披露净值，并跟踪指数、股票、ETF 排行和资讯。盘中估算可能与最终披露值不同，核对收益时请同时查看数据类型与净值所属日。

[在线看板](https://fund.v0710.top/#/pc) · [备用入口](https://fund-api.v0710.top/#/pc) · [使用指南](docs/USAGE/USAGE-v2.1.0.md) · [技术文档](docs/TECHNICAL.md)

## 当前版本

| 模块 | 版本 | 运行方式 |
| --- | --- | --- |
| [前端](package.json) | 2.1.0 | Vue 3、TypeScript、Pinia、Vite，静态部署到 GitHub Pages |
| [独立 API](server/package.json) | 3.0.0-alpha.1 | Fastify，单独运行和发布，可并行比对、按基金启用确认净值 |

前端默认直连第三方行情。独立 API、净值采集和 Supabase 邮箱密码同步均按需启用。仅运行前端无需启动 API、Redis、Docker 或消息队列。外部接口不可用时，部分数据可能缺失。商业发布前还需确认行情授权及用户数据访问权限。

## 基金同步

登录并完成云端加载选择后，修改自选或持仓会自动合并提交。首页同步标记可进入数据管理，离线时保留待发送记录。直连模式沿用 save_snapshot。启用 [Redis 异步同步](server/README.md#账号异步同步) 前需配置服务端、应用新增 SQL 并在前端构建时设置 VITE_SYNC_API_URL。接口入队后仍需等到数据库返回版本才能显示已同步。

## 快速开始

安装 Git 和 Node.js 22.20.x 或同系列更新版本，使用随附的 npm 10。以下命令在项目根目录执行。Windows PowerShell 如果限制运行 `npm.ps1`，可将 `npm` 写成 `npm.cmd`。

```sh
git clone https://github.com/meliauk/real-time-valuation.git
cd real-time-valuation
npm ci
npm run dev
```

已有仓库可从 `npm ci` 开始。开发服务默认监听 `127.0.0.1:18595`。端口占用时以 Vite 输出为准。

| 入口 | 页面 |
| --- | --- |
| [桌面基金看板](http://127.0.0.1:18595/#/pc) | 持仓概览、自选基金、指数及基金与行业排行 |
| [手机基金首页](http://127.0.0.1:18595/#/) | 单列布局与底部导航 |
| [市场行情](http://127.0.0.1:18595/#/market) | 股票、基金与行业排行、资讯 |
| [个人中心](http://127.0.0.1:18595/#/mine) | 账户、设置、数据管理 |

基金列表点击图钉可置顶或取消，也可以右键、长按基金，或在「管理基金」中多选后批量置顶。新置顶项排在最前，其他基金继续按当前排序显示。

桌面基金列表在 1280px 及以上可点击「展开列表」隐藏右侧行情，点击「恢复侧栏」返回。较窄桌面自动将行情移到下方。运行 `node scripts/check-desktop.mjs` 可验证导航位置和列表宽度。

视口宽度达到 1024px 时使用桌面导航，窄屏使用手机布局。打开首页或调整窗口宽度时，自动选择 /#/pc 或 /#/ 并保留查询参数。[设置](http://127.0.0.1:18595/#/settings) 在桌面提供四列卡片，手机显示可滚动列表，8 个分类均可单独打开。

安装本机 Chrome 并运行 npm run build 后，可执行 node scripts/check-layout.mjs。脚本通过本地预览检查 19 条路由、7 种尺寸和亮暗主题，拦截外部网络请求。设置 LAYOUT_SHOTS 为本地目录可保存抽查截图。

## 行情来源与更新

- 自选基金表格和卡片按当前涨跌幅显示来源。新浪估算、持仓估算和天天基金确认分别表示盘中估算、持仓加权推算和已披露涨幅。切换到独立净值 API 时沿用返回的来源。无有效涨跌幅或旧缓存没有来源时不推断标签。
- 基金详情的“基金信息”展示腾讯单位净值及所属日，按日期核对历史净值。差异仅提示，不更改持仓收益。
- 看板和市场页的“基金与行业”提供行业涨跌榜，优先东方财富，异常时整榜转用新浪分类。不同来源的行业划分有差异，获取时间仅表示查询时刻。
- 在场内 ETF 涨跌榜点击“资金流”可查看东方财富延时主力净流入和数据时间。涨跌榜优先新浪财经，失败时尝试东方财富。主力净流入只取东方财富，场外排行暂未接入。榜单价格变化不用于持仓结算。
- 工具栏标明来源及北京时间获取时刻。行内报价时间由提供方返回，缺少交易日期时不推断所属日。更新间隔在设置的板块页调整。数据源中断、延迟或休市均可能影响显示，实时性以供应商披露为准。

## 前端测试、打包与预览

```sh
npm test
npm run build
npm run preview -- --host 127.0.0.1 --port 4173
```

打开 [构建预览](http://127.0.0.1:4173/#/pc)。预览读取上次生成的 `dist/`，改动后需重新构建。按 Ctrl+C 停止服务。

| 配置项 | 当前行为 |
| --- | --- |
| 构建 | `vue-tsc --noEmit` 通过后执行 `vite build`。静态站点发布整个 `dist/` 的内容 |
| 路径 | [vite.config.ts](vite.config.ts) 中 `base` 为 `/`，适用于独立域名根路径。改为仓库子目录部署时需同步调整资源前缀并检查静态文件 |
| 构建标识 | `dist/version.json` 使用 Git 短哈希和时间戳，无 Git 时以 `nogit` 开头。文档归档沿用包版本号 |
| 外部服务 | [前端常量](src/config/constants.ts) 中的 `SUPABASE_CONFIG` 用于用户配置同步。浏览器只能使用公开配置。`/api/glm` 开发代理不会打包到静态站点 |
| 性能复测 | 构建后执行 `npm run bench:home`。需要本机 Chrome，脚本自行启动预览服务，测量模拟自选列表 |

[Pages 工作流](.github/workflows/deploy.yml) 使用 Node 22，执行安装、测试和构建。在仓库 Settings → Pages 中选择 GitHub Actions。符合路径规则的 `master` 推送或该分支手动运行可发布，PR 只检查。仅修改 `docs/` 会被忽略，根 README 的变更也可能触发构建。`npm run deploy` 会向 `gh-pages` 分支推送，请勿用于本地预览。

同一个工作流还会把同一份 `dist` 发布到主域名所在的 129.225.186.19：构建产物以 artifact 传给 `deploy-web` 作业，经 scp 上传后由 [web-activate.sh](deploy/web-activate.sh) 解包、切换 `/apps/fund-web/current` 软链并做本机健康检查，只保留最近 5 个版本。该脚本不改 nginx 配置。启用条件为仓库变量 `WEB_DEPLOY_ENABLED=true`，并需要变量 `SERVER_HOST`、`SERVER_PORT`、`SERVER_USER` 与 Secrets `SERVER_SSH_KEY`、`SERVER_KNOWN_HOSTS`。主域名证书与反向代理配置仍由服务器侧维护。

## 可选功能配置

前端变量写入根目录本机环境文件或构建环境，变更后重启开发服务或重新构建。不要把服务端密钥放进任何 VITE 变量。

| 功能 | 配置和启用顺序 |
| --- | --- |
| 净值比对 | 设置 VITE_NAV_API_URL 为 API 基地址，VITE_NAV_MODE 先用 compare。核对浏览器控制台的差异后改为 prefer，VITE_NAV_CODES 填逗号分隔的六位基金代码，全部启用用 *。恢复 off 即停用。盘中估算和历史仍用原来源 |
| 持仓事件 | VITE_FUND_RULES 填单行 JSON，配置各基金开放日、休市日、分红、再投、费用及折算，见[数据示例](docs/DATA_FLOW.md#基金事件) |
| 账号同步 | 独立测试项目开启 Supabase 邮箱密码认证，先审核并执行 [user-sync.sql](server/sql/user-sync.sql)。VITE_SUPABASE_URL 填 HTTPS 项目源地址，VITE_SUPABASE_PUBLISHABLE_KEY 只能填 sb_publishable_ 开头的公开密钥。未配置时可使用游客模式。登录页提供“忘记密码”，通过 Supabase 自定义 SMTP 发送重置邮件；注册与登录失败会显示服务端返回的具体原因 |
| 采集与回填 | 默认关闭。授权接口格式、建表顺序、启动和回填命令见[服务端说明](server/README.md) |

**迁移注意**　账号 SQL 会撤销旧 user_configs 表的客户端权限。原记录保留，旧客户端将无法继续同步。先备份并核验旧记录归属，禁止仅凭同名自动绑定。登录账号与游客各自保留本地数据。若旧部署使用过高权限密钥，启用新版本前需轮换并清理旧发布包。

## 独立 API 启动与打包（可选）

另开终端，在仓库根目录运行。前后端分别维护依赖锁文件。

```sh
npm --prefix server ci
npm --prefix server test
npm --prefix server run build
npm --prefix server start
```

测试会先编译，单独打包时只需在安装后运行 `npm --prefix server run build`。TypeScript 输出至 `server/dist/`，启动入口是 `server/dist/main.js`，运行还需要生产依赖。检查 [本机健康状态](http://127.0.0.1:3000/health) 和 [单只基金示例](http://127.0.0.1:3000/api/v1/funds/000001)。默认返回虚构样本，3000 端口只提供 JSON。

按需复制 [server/.env.example](server/.env.example) 为 `server/.env`，修改后重启。参数校验见 [config.ts](server/src/config.ts)。

| 变量 | 默认值与约束 |
| --- | --- |
| `NODE_ENV`、`DATA_MODE` | 本地默认 `mock`。`production` 默认 `disabled` 且禁止 `mock`。读取已入库净值选 `supabase` |
| `API_PORT`、`FRONTEND_ORIGIN` | 仅本机监听，默认 3000。允许的来源默认 `http://127.0.0.1:18595`，生产为 `https://fund.v0710.top`，不带尾斜杠或路由 |
| `SUPABASE_URL`、`SUPABASE_KEY` | 仅供 Supabase 模式使用，填写 HTTPS 项目源地址和服务端专用密钥。数据结构见 [SQL](server/sql/fund-nav.sql) |
| `REDIS_ENABLED`、`REDIS_HOST`、`REDIS_PORT`、`REDIS_PASSWORD` | 默认关闭，启用时设为 `true`，默认连接本机 6379。跨服务器部署时用 `REDIS_HOST` 填对端地址。生产启用时必须配置密码 |
| `HOT_FUNDS`、`REFRESH_SECONDS` | 默认不预热。最多 100 个逗号分隔的六位代码。刷新默认 120 秒，范围 60–86400 秒 |

生产 API 为 `https://fund-api.v0710.top`，Nginx 只对外暴露 `/api/v1/` 与 `/health`，证书由 Let's Encrypt 自动续期。前端 Pages 构建通过 `VITE_NAV_API_URL` 指向该地址，跨域来源固定为 `https://fund.v0710.top`。

[API 工作流](.github/workflows/deploy-server.yml) 面向 `fund-api.v0710.top`，默认关闭部署。准备好 Nginx、systemd 和独立部署账号后，在 `fund-api` 环境配置变量 `SERVER_HOST`、`SERVER_PORT`、`SERVER_USER` 和 Secrets `SERVER_SSH_KEY`、`SERVER_KNOWN_HOSTS`，最后将仓库变量 `API_DEPLOY_ENABLED` 设为 `true`。生产运行参数放在服务器 `/etc/fund-api.env`。不要将运行密钥写入前端、仓库或构建日志。详见[部署与回退](docs/TECHNICAL.md#linux-与发布)。

## 目录结构

```text
src/
  views/          路由页面
  components/     页面组件与共享控件
  composables/    刷新、同步及响应式逻辑
  modules/        基金、持仓、行情、账户等业务模块
  shared/         通用工具与版本检查
  config/         常量与存储键
server/           独立 API、测试及 SQL
deploy/           Nginx、systemd 和发布切换脚本
tests/            前端业务测试
scripts/          性能与页面检查工具
docs/             实时文档及版本归档
```

## 文档索引

- 开发维护 · [待办](docs/TODO.md) · [修改计划](docs/MODIFICATION_PLAN.md) · [技术架构](docs/TECHNICAL.md) · [数据流转](docs/DATA_FLOW.md) · [部署文档](docs/DEPLOY.md) · [UI 设计契约](docs/design-contract.md)
- v2.1.0 · [使用指南](docs/USAGE/USAGE-v2.1.0.md) · [代码 Wiki](docs/CODE_WIKI/CODE_WIKI-v2.1.0.md) · [审计报告](docs/AUDIT/AUDIT-v2.1.0.md) · [更新日志](docs/CHANGELOG/CHANGELOG-v2.1.0.md)
- [项目协作规则](AGENTS.md) · [API 子项目](server/README.md)
- [历史资料](docs/history/)（旧计划、英文说明和早期专题分析，仅供追溯）

## 本地账号联调

运行 `npm run dev:local` 读取本机私有配置中的公开密钥，页面绑定 127.0.0.1:18595。登录后的账号修改会发往生产服务。使用 `npm run sync:check` 预检连接，生产发布见 [部署说明](docs/DEPLOY.md)。
