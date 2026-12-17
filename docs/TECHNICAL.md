# 技术架构

[运行配置](../README.md) · [代码定位](CODE_WIKI/CODE_WIKI-v2.0.0.md) · [运行时数据流](DATA_FLOW.md)

## 模块边界

| 层 | 职责 | 维护约束 |
| --- | --- | --- |
| Vue 页面和组件 | 展示、交互、路由 | 桌面和手机共用业务状态，格式化时保留缺失标记 |
| Composables | 编排首屏、刷新、跨日和同步 | 区分路由激活与组件挂载，缓存页退出时释放轮询 |
| Pinia 业务模块 | 合并行情、管理持仓、账户和市场状态 | 按基金代码及净值日归并，等待请求期间重新检查持仓版本 |
| 浏览器存储 | 恢复自选、持仓和偏好 | 缓存可先显示，结算前单独验证日期和完整性 |
| 独立 Fastify API | 从已入库数据读取最新净值 | 按开关比对或优先采用已确认净值，原来源补充历史并承担回退 |

## 关键设计

- 静态资源由 Pages 分发，Hash 路由允许直接刷新详情。Vite 为每次构建写入独立版本标识，客户端检查逻辑见 [version-checker.ts](../src/shared/version/version-checker.ts)。
- 自选列表先恢复本地状态，再刷新估值。单只基金的数据失败应隔离处理。图表等详情资源按需加载，首屏性能测量方法见[审计报告](AUDIT/AUDIT-v2.0.0.md)。
- 正式净值、盘中估算、前一交易日数据有不同时间语义。持仓计算以带日期的已确认快照为起点，拒绝以盘中估算补齐缺失的正式增长率。
- 账号采用 [Supabase Auth 邮箱密码](https://supabase.com/docs/guides/auth/passwords)。浏览器只使用[公开密钥](https://supabase.com/docs/guides/api/api-keys)和用户访问令牌。account_snapshots 通过[行级权限](https://supabase.com/docs/guides/database/postgres/row-level-security)限制读取，客户端没有表写权限。save_snapshot 从会话取 UID，不接受客户端指定所有者。
- 服务端按单进程、小内存实例设计。进程内缓存和请求合并默认可用，同机 Redis 可选。热点预热使用进程内定时任务，无需 MQ。服务重启后内存状态消失，刷新依赖已有净值记录。

## 部署边界

Pages 和 API 各有工作流及锁文件。静态站点可独立更新。对 API 先以禁用模式检查域名、证书和进程，再验证已授权的数据。服务存活、提供方可用和数据是否属于目标净值日需要分别检查。

## 缓存和调度

- 进程内最多 1000 项，默认新鲜期 60 秒。可选 Redis 默认连回环地址，跨服务器部署时由 REDIS_HOST 指定对端（仍要求密码），以 jgb:v1、提供方、项目地址摘要和基金代码隔离键。异常时最多回退到获取时间距今 24 小时以内的有效记录。Redis 断开时仍可直接访问上游。
- 缺失、格式错误、未来日期及回退的净值不能写成有效结果。数据源明确返回空时清理已知缓存。撤销授权或需立即停止展示时先禁用数据模式并重启，按合同处理留存数据。
- 同基金请求共享一个 Promise，最多 200 个待处理代码。Supabase 以 5 ms 窗口合并请求，每批最多 100 只，两批并发。单次请求超时 3 秒，临时异常延迟随机 150～300 ms 后重试一次。
- HOT_FUNDS 以逗号分隔，最多 100 只，默认空。设置后启动时预热并每 REFRESH_SECONDS 秒重读，默认 120 秒，上一轮运行期间不重复启动。预热只读库。独立 worker 复用代码列表和周期，按[采集契约](../server/README.md)核对源日历、处理补发。import_nav 在事务中锁定同一代码和净值日，重复和旧披露不会覆盖新值。

## Supabase

server/sql/fund-nav.sql 仅供审核后在独立测试项目执行，要求支持 security_invoker 视图的 PostgreSQL 15 或以上。只涉及 fund_nav_public 与 fund_nav_latest。先核对没有同名对象或旧策略。

表和视图均撤销 anon 与 authenticated 的访问权限，只有后端通过 service_role 读取。视图过滤未来披露时间，并只取每只基金最新记录。不要在未确认授权的情况下对公众开放 API。

配置 DATA_MODE=supabase、SUPABASE_URL 为无尾斜杠的项目 HTTPS 地址、SUPABASE_KEY 为后端专用 sb_secret_ 格式密钥，仅保存在服务器。**此类密钥本身具有项目级高权限，适配器只发送查询请求。优先使用独立的基金数据项目，避免涉及现有用户库。** 不要将此密钥放进前端、Actions 日志或对话。写入由独立采集进程调用 import_nav 完成。前端现有用户表不参与此适配器。上线前在测试项目核验零值、空值、小数精度、最新日期视图、权限以及对账样本。

## Linux 与发布

1. DNSPod 中核对 fund-api 的 A 记录指向目标服务器。保留 fund 的 Pages 配置。轮换已暴露的凭据。使用独立部署账号和专用 SSH 密钥。Redis 仅本机访问。
2. 安装系统级 Node.js 22、npm、Nginx、curl、tar。检查 /usr/bin/node 是否正确。创建运行账号及同名组 fund-api。让部署账号拥有 /srv/fund-api，并确保运行账号只读和可遍历发布目录。仅授予部署账号非交互重启 fund-api.service 的权限。首次发布前不启动空服务。
3. 将 deploy/fund-api.service 安装至 /etc/systemd/system/，执行 systemctl daemon-reload 和 systemctl enable fund-api.service。将 server/.env.example 的配置写到 root 管理的 /etc/fund-api.env，权限 600。指定 NODE_ENV=production、API_PORT=3000、FRONTEND_ORIGIN=https://fund.v0710.top、DATA_MODE=disabled。可选 REDIS_ENABLED=true，使用轮换后的 REDIS_PASSWORD；Redis 不在本机时用 REDIS_HOST 填对端地址。生产部署包不包含 .env。
4. 先用 HTTP 站点或 DNS 验证签发证书，再按证书路径安装 deploy/nginx.conf。检查 nginx -t 后重载。公网仅暴露 HTTPS API，保留 80 端口用于跳转和证书更新。确认实际机器剩余内存，服务初始上限 256 MB，需实测。
5. GitHub Actions 仓库变量 API_DEPLOY_ENABLED 缺省关闭。创建 fund-api Environment，限定 master，变量 SERVER_HOST、SERVER_PORT、SERVER_USER 和 Secrets SERVER_SSH_KEY、SERVER_KNOWN_HOSTS。后者使用通过可信渠道核验过的主机公钥记录。Redis 密码留在服务器，任何运行密钥均不得以 VITE_ 前缀传递给网页。
6. 准备完成后将仓库变量 API_DEPLOY_ENABLED 设置为 true，手动运行 Fund API 工作流。后续 master 推送按变更路径分别触发 Pages 或 API。两个工作流各自包含测试，PR 仅做检查。前端和后端均使用 npm ci 和独立锁文件。
7. API 在 Actions 编译。服务器在独立 releases 目录安装生产依赖，切换 current 软链接并重启，15 次本机探活失败尝试切回原链接。首次发布没有可回退版本。手动回退时将 current 切回已验证的 releases 目录并重启。保留近期可恢复版本，定期检查旧压缩包和目录占用。
8. 在本机检查 /health、systemd 状态和日志。disabled 时外部单查应返回 503 DATA_DISABLED。配置数据源后另测授权样本及 HTTPS 跨域请求。此次不启用前端 API 切换。

## 隔离与验证

- 账号数据使用当前页面初始化时的用户 ID 作为本地键前缀，游客仍用无前缀键。登出、登录时重载页面，使旧页面卸载写入仍归原账号。分区用于避免串号，不提供同一浏览器物理访问者之间的加密隔离。
- 浏览器按标签页持有快照版本，多设备和旧标签页都需要通过数据库版本检查。仅在写入成功或明确接受云端数据后更新版本。冲突时不自动合并金额和份额。
- 先在空测试项目执行 [账号 SQL](../server/sql/user-sync.sql)，再运行[事务测试](../server/tests/sync.sql)。测试创建临时用户并回滚，核对匿名权限、两账号隔离、版本过期和直接写表权限。另需以两个实际 Auth 用户验证邮件确认、会话刷新及 PostgREST 部署策略。
- 旧表在迁移前停止客户端访问。归属由管理员独立核验后再决定导入，禁止按旧用户名或随机 UUID 自动匹配。回退前端时保持旧表权限关闭。

## 响应式路由与页面高度

- 入口守卫和 useBreakpoint 共用 1024px 媒体查询。只有首页在跨断点时替换路由，保留查询参数与锚点。其他页面保持原路由。
- 看板、市场和个人中心自带桌面导航，其余页面由 App.vue 插入共享 DeskHeader。桌面主体取剩余高度，移动主页面统一预留底部导航区域。登录注册与详情采用全屏模式。
- 设置首页通过 RouterLink 进入 8 个独立路由，SettingsLayout 处理标题、返回和滚动。直接打开设置子页且无应用内历史时返回设置首页。
- [浏览器回归脚本](../scripts/check-layout.mjs) 使用本机 Chrome 和临时浏览器上下文，加载 dist 静态产物。安卓检查为触控视口模拟，外部行情与第三方资讯正文不参与验证。

## ETF 行情查询

[行情服务](../src/modules/fund/services/etf-rank.ts) 以来源、指标和页码为键，合并进行中的查询，缓存有效页 5 秒。首屏每页 20 条，按需追加到 500 条。手动刷新绕过短缓存和冷却，但仍复用同键在途请求。新浪和东财各限时 3.5 秒，按需顺序切换。失败源冷却 15 秒。同一浏览器页面的看板和市场标签共享缓存。

[排行页](../src/views/sector-full.vue) 只在激活、页面可见且选中场内或行业排行时调度。每轮结束再启动倒计时，失败后指数退避，最长 300 秒。按上海交易日日历在 09:15–11:35、12:55–15:15 使用设置间隔，其余时间降低到 300 秒，临近下一活跃窗口提前唤醒。这些窗口是轮询策略，不代表数据供应商的交易状态。

榜单换指标、切市场、隐藏和停用均使之前的请求结果失效。首屏切源后重新开始分页，后续页锁定来源。价格榜和资金榜独立查询。新浪不提供此处所用的主力净流入字段。源站接口及展示授权仍需单独核验。

## 辅助行情

[行情适配层](../src/modules/fund/services/stock-sdk.ts) 动态加载 [Stock SDK 2.5.0](https://stock-sdk.linkdiary.cn/api/)，每个 HTTP 请求超时 4 秒，关闭 SDK 自动重试。同键复用在途请求，每类缓存最多 100 项，失败不写入。腾讯核对缓存 60 秒，行业和单只资金流缓存 15 秒。资金流最多同时请求 3 只，达到上限后可稍后重试。

行业查询独立检查东财原始分页总数和涨幅，缺页、重复、空榜或接口失败时通过已有脚本加载器读取新浪行业。两个来源的行业分类不同，禁止拼接。行业榜每次展示 20 条，本地翻页和排序，自动刷新间隔至少 15 秒。手动刷新绕过缓存。
