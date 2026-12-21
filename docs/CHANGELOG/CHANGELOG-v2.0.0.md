# CHANGELOG v2.0.0

## 当前工作区补充

- 独立 API 新增 REDIS_HOST 环境变量，支持 Redis 与其他服务分机部署；未设置时仍默认回环地址。同步更新 server/.env.example、根 README 与[技术文档](../TECHNICAL.md)。
- 已在 Oracle 云主机 129.225.186.19 的 /apps/fund-api 完成 Node 22 与 systemd 部署，Nginx 仅暴露 80 端口反代 /api/v1/ 与 /health，数据模式先以 disabled 启动；Redis 复用 129.225.162.211 并启用密码。
- Supabase 项目 mkrwnqvpdhnlixbtbikk 已执行 user-sync.sql、fund-nav.sql、nav-ingestion.sql，服务端切换 DATA_MODE=supabase；前端 Pages 仓库变量 VITE_SUPABASE_PUBLISHABLE_KEY 已配置。
- 认证发信改用 QQ 邮箱 SMTP（smtp.qq.com:465），原 163 授权码失效；注册仍为自动确认，找回密码走自定义 SMTP。
- 后端域名 fund-api.v0710.top 指向 129.225.186.19 并启用 Let's Encrypt HTTPS，前端构建的 VITE_NAV_API_URL 统一改为 https://fund-api.v0710.top。
- 登录注册体验修复：提交前校验邮箱格式与密码长度（至少 6 位），认证失败按 error_code 显示具体原因（该邮箱已注册、密码强度不足、邮箱或密码不正确、操作过于频繁等）；登录页新增“忘记密码”，调用 /auth/v1/recover 通过自定义 SMTP 发送重置邮件。
- 修复持仓录入无法输入小数点：金额与份额输入由 type=number 的 v-model.number 改为文本输入 + inputmode=decimal，模型改存字符串，提交时用 decimalOf 转换。涉及 manage.vue 与基金详情的加仓、减仓、持仓金额、累计收益共 8 个输入，新增 shared/decimal-input.ts 与单元测试。
- 修复新增基金后 PC 列表周期收益整片空白：addFund 与 batchAddFunds 新增后立即拉取该基金周期收益；表头改为固定 5 列（近1周～近1年），单元格按标题取值，缺失显示 -- 并保持列对齐，不再依赖第一行数据决定表头。
- 修复仪表盘悬浮白底白字：深蓝渐变抽为 --dash-strip-bg，新增 .dashboard-strip.glass-card:hover 覆盖全局 glass-card 与 html.no-glass 的浅色 hover 背景，浅色主题下悬浮保持深蓝底，手机端点击同样不再发白。
- 基金列表支持复制：桌面端放开文本选中（user-select 仅对触屏生效），长按菜单在桌面改为右键触发，菜单新增“复制该行”，表格表头与卡片工具栏新增“复制列表”。复制内容为 TSV（直接粘贴进 Excel），遵循隐私开关脱敏。新增 shared/utils/clipboard-text.ts 与 tests/clipboard-text.test.ts。
- 首屏加固：index.html 增加骨架屏、8 秒后显示“网络较慢，点此重试”、资源加载失败自动带 ?v= 时间戳重载一次（sessionStorage 限流），并对 fund-api、Supabase 及行情域名做 preconnect/dns-prefetch。
- 发布策略：Pages 工作流上传前抓取线上仍被引用的旧 assets 一并发布，消除发布瞬间旧缓存页面 404 白屏。
- 前端同源部署：dist 同步发布到 129.225.186.19 的 /apps/fund-web，nginx 以 https://fund-api.v0710.top 根路径托管前端并反代 /api/v1，HTML 不缓存、assets 一年 immutable，前端与接口同源免跨域。
- 主域名切换：fund.v0710.top 由 GitHub Pages 改为 A 记录指向 129.225.186.19，签发独立 Let's Encrypt 证书（有效期至 2027-03-17），80 端口统一 301 到 https；fund-api.v0710.top 保留为备用入口，两个域名共用同一份前端与后端。
- 自选股行情增加腾讯兜底：东财 push2 在部分网络被网关拦截（带 Referer 返回 502、无 Referer 返回空）时，stock-service 对未取到行情的代码改用 qt.gtimg，可补齐名称、现价、涨跌、今开、最高、最低、成交额、换手率、市盈率、市净率。此前东财失败会导致卡片只显示代码且全部为 --。
- 前端发布纳入 CI：deploy.yml 增加 web-dist 产物与 deploy-web 作业，通过密钥登录把同一份 dist 发到 129.225.186.19，新增 deploy/web-activate.sh 负责解包、切换软链、保留最近 5 版与本机健康检查，且不修改 nginx 配置。
- 新增部署文档 docs/DEPLOY.md：记录服务器拓扑、初始化步骤、Nginx 配置、前端与后端发布回滚、环境变量、Supabase 与 GitHub 配置、验证清单与故障排查。

- 增加腾讯同日净值核对、场内 ETF 单只延时主力净流入、独立行业涨跌榜和整榜回退。Stock SDK 2.5.0 按需加载。

- 场内 ETF 涨跌榜增加新浪财经来源和东财回退，显示获取时间，处理旧响应、异常值、重复分页及不可用状态。主力资金流独立查询。
- 自选基金表格和卡片标注主涨跌幅来源及估算、确认状态。缓存与推算切换时同步变更标签。

- 设置首页新增四列桌面卡片和手机单列入口，8 个独立子页共享导航与滚动布局。修复窄屏长链接越界和底部遮挡。
- 桌面与移动首页按宽度选择入口，其他页面统一导航。适配基金管理与详情、登录注册、资讯、公益和安卓横屏，恢复浏览器缩放。新增全站布局回归脚本。

- 新增默认关闭的采集进程、历史回填、对账报告和净值更正记录。前端可并行比对并按代码切换已确认净值。
- 持仓支持现金分红、再投、每份外扣费用、份额折算和基金日历。日结与跨日回放共用事件处理。统一列表、看板、详情与编辑页的累计收益，修复管理页编辑持仓时重复追加的问题。
- 邮箱密码认证取代用户名校验。移除前端硬编码密钥。账号快照按用户隔离，版本冲突暂停上传。旧表保留待核验，迁移脚本撤销旧客户端权限。


- 桌面看板调整为主栏与行情侧栏。市场和个人中心在 1024px 起共用桌面导航，窄屏保留移动交互。
- 修复随机昵称索引可能为负数的问题，并重新生成已损坏的昵称缓存。
- 调整正式日涨幅缺失判断、持仓逐日确认和首页缓存加载。详细限制见[审计记录](../history/AUDIT-v2.0.0.md)。
- 增加独立基金 API、部署模板和离线测试。网页默认使用原行情链路。
- 启动、打包和配置集中到[根 README](../../README.md)，整理实时文档和版本归档。

## 新增

- **PC 首页**：支持独立桌面看板、搜索、刷新、基金列表和行情侧栏。

- **PC 版指数条组件**：`src/components/market/index-bar-pc.vue`
  - 选中指数以纵向行列表展示（市场徽章 | 名称 | 最新价 | 涨跌幅 | 涨跌额）
  - 保留 keep-alive 生命周期定时刷新，避免与 stock-full 双套定时器竞争

- **PC 端基金列表周期收益列**：`src/modules/fund/services/fund-period-returns.ts`
  - 独立 JSONP 取数服务，串行获取 `Data_netWorthTrend` + `syl_*` 计算周期收益
  - 表格新增 5 列：近1周 / 近1月 / 近3月 / 近6月 / 近1年，红涨绿跌

- **基金数据云端同步**：新增 `src/modules/sync/` 模块，对接 Supabase
  - `supabase-client.ts`：fetch 直调 PostgREST，`checkUserName` 登录校验 + `syncUserConfig` 写入 `user_configs.data`
  - `collect-fund-data.ts`：把基金相关 localStorage 缓存（自选/名称/估值/持仓/推算持仓/分时/涨跌等）拼成一个大 JSON
  - `constants.ts` 新增 `SUPABASE_CONFIG`（⚠️ 当前实为 service_role key，前端公开暴露有全库风险）

- **登录改造为仅用户名**：`login.vue` 改为单用户名输入，`auth-store` 新增 `loginByUserName` / `currentUserName`（校验云端 `user_configs.user_name`，无密码）

- **登录入口接「我的」页用户卡**：`mine.vue` 顶部用户卡作为登录入口，未登录点击跳登录页，已登录显示云端用户名并支持退出（软提示，不强制跳转）

- **30 天登录有效期**：`auth-store` 恢复登录态时校验 `cloudLoginAt` 时间戳，超过 30 天自动失效需重新登录

- **首页云端加载弹框（一次性）**：新增 `use-cloud-sync.ts` + `sync-flag.ts`，已登录用户进入首页（移动 `home.vue` + PC `pcHome.vue`）时弹一次「是否加载 `user_configs.data`」，选择后记入本地缓存永久有效、下次不再弹；该标记存 `SYNC_LOADED_MAP`，不写入 `data` 字段

- **PC 指数条拆分上下布局**：`index-bar-pc.vue` 上半指数列表、下半操作按钮区，新增「一键同步」按钮

- **设置页新增云端同步入口**：`data-management.vue` 增加「云端同步」分区
  - 展示账号、上次同步时间、今日是否已同步
  - 「立即同步到云端」按钮 + 同步中状态 + 成功/失败提示
  - 手动同步强制全量上传（忽略当日已同步标记），本地覆盖云端

- **每日 17:00 自动补推**：新增 `src/composables/use-auto-sync.ts`
  - 已登录、上海时区 17:00 后首次打开应用、当天未同步且本地有实质数据时，静默上传一次
  - `home.vue` / `pcHome.vue` 在「是否加载云端数据」弹框处理完后触发，避免竞争
  - 本地无自选基金且无持仓时不上传，防止新设备用空数据覆盖云端
  - 当日标记与上次同步时间存 `SYNC_DAILY_MAP` / `SYNC_LAST_AT`（仅本地，不入 `data`）

- **登出清空同步标记**：`auth-store.logout` 同步清理 `SYNC_DAILY_MAP` / `SYNC_LAST_AT`，避免换账号沿用上一账号当日状态

## 修改

- **DashboardStats**（`dashboard-stats.vue`）：新增 `pcMode` prop，PC 模式始终展开、不可折叠、更紧凑布局
- **FundList**（`fund-list.vue`）：新增 `pcMode` prop，PC 模式强制表格视图、隐藏视图切换按钮、基金名全展示
- **App.vue**（`App.vue`）：PC 路由 `/pc` 隐藏底部导航栏与跑马灯，`.app-main` 去掉 `max-width: 640px` 限制

## 修复

- **prop 命名冲突**：`isPC` → `pcMode`，`is` 前缀与 Vue 内部属性解析冲突导致 prop 无法正确传递
- **净值确认后持有金额漏推**：`syncYesterdayAmounts` 迁移分支此前把 `lastConfirmedDate` 直接设为最新确认日 `v.jzrq` 但不推进金额，导致该确认日涨跌被永久跳过（持有金额/累计收益不随当日收益增长）。现改为补「最新确认日的前一交易日」并落到下方单日推进逻辑、本轮即推进；同时 `addHoldingByAmount` 初始化 `lastConfirmedDate` 为成交净值日期，从源头避免走迁移分支
