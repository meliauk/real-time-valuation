# 维护时从哪里找代码

[使用说明](../README.md) · [数据流](DATA_FLOW.md) · [部署](DEPLOY.md)

## 页面布局和主题

官网由 `src/landing/landing.css` 独立排版。看板先加载 `src/assets/styles/main.css` 及其导入的变量、表单、弹层与动效样式，再加载 `portfolio.css` 处理看板和行情分栏。登录与注册共用 `login.vue`。外观页沿用设置模块的 `theme` 字段和根节点类名，三个值为 `dark`、`light`、`pure-white`。

行情三个栏目保持挂载。手机用 `inert` 阻止隐藏栏接收焦点，桌面同时开放三栏。仅桌面栏目有外框，移动布局在栏目内部绘制工具栏和内容卡片。断点与交互验收见[设计契约](design-contract.md)。

## 从页面定位到文件

| 现象或需求 | 从这里开始 | 继续检查 |
| --- | --- | --- |
| 官网、宣传片或入口跳转 | [入口](../index.html) · [官网](../src/landing/LandingPage.vue) | 无 `#/` 时加载官网。进入应用才启动 [main.ts](../src/main.ts)。跨入口前进、后退也要测 |
| 手机和桌面页面不对 | [路由](../src/router/index.ts) · [断点](../src/composables/use-breakpoint.ts) | 看板按视口切换 `/#/` 和 `/#/pc`。界面验收看[设计规范](design-contract.md) |
| 更新弹窗 | [App.vue](../src/App.vue) · [GitHub 提交解析](../src/shared/version/github-commit.ts) | 只在 Home 和 PC 展示，4.5 秒超时，15 分钟缓存。线上构建检查另见[版本检查器](../src/shared/version/version-checker.ts) |
| 基金列表、估值与跨日 | [启动顺序](../src/modules/fund/fund-bootstrap.ts) · [基金状态](../src/modules/fund/fund-store.ts) | 先恢复缓存，再预热目录并刷新估值。收盘、实时、海外行情各自补数据，按代码和日期合并 |
| 本金、收益或待确认计划 | [管理页](../src/views/manage.vue) · [持仓状态](../src/modules/holding/holding-store.ts) | [逐日结算](../src/modules/holding/settlement.ts)在副本中计算。[交易日历](../src/modules/fund/valuation/cn-trading-day.ts)决定下一有效日期 |
| 指数、股票、资讯 | [市场页面](../src/views/stock-news-hub.vue) | [指数](../src/modules/index/) · [股票](../src/modules/stock/) · [资讯](../src/modules/news/)分别维护，核对来源和时间 |
| 截图识别、预留功能 | [图像识别](../src/modules/ai/glm-vision.ts) · [预留模块](../src/modules/reserved/) | 识别由用户触发。预留模块仅作扩展示例 |
| 页面卡顿或请求重复 | [后台任务管理](../src/shared/worker/worker-manager.ts) · [通信格式](../src/shared/worker/worker-protocol.ts) | Worker 在浏览器后台线程取数，页面负责交互，Pinia 保存共享状态。切页时检查轮询是否重复 |
| 账号、同步或保存失败 | [数据管理](../src/views/settings/data-management.vue) · [待上传记录](../src/modules/sync/sync-outbox.ts) | [快照字段](../src/modules/sync/collect-fund-data.ts) → [请求与版本](../src/modules/sync/supabase-client.ts) → [接口](../server/src/app.ts) |

## 三个容易改错的地方

1. **日期**　获取时间、披露时间、净值所属日分别保存。先确认实际采用的行情来源，再核对所属日。`lastConfirmedDate` 防止同一天重复入账。缺失正式涨幅时不得用盘中估算替代。
2. **本机与云端**　[存储封装](../src/shared/cache/local-storage-io.ts)按页面启动时的账号分区，切换身份重载。自动同步只选 durable 字段。加载前保留 before-restore 快照。多个设备以数据库版本解决冲突，不能直接相加或覆盖。
3. **净值接口**　off 沿用原来源，compare 对照但不替换，prefer 仅对选定代码优先采用通过校验的正式结果。拒绝模拟、过期、缺涨幅和旧日期数据。后台预热只读库，新增数据靠[独立采集](../server/README.md#采集和回填)。

## 资金流排查

从[行情页](../src/views/sector-full.vue)进入[单只查询](../src/modules/fund/services/stock-sdk.ts)和[日线校验](../src/modules/fund/services/etf-flow.ts)。榜单 f62 使用元，SDK mainNet 使用万元，日线 f52 使用元。按沪深市场和六位代码匹配，检查交易日顺序和主力净额是否约等于大单与超大单之和，容许上游浮点舍入。切换基金时忽略上一笔未完成的响应。

前端对相同代码合并请求，成功结果复用 15 秒。后台按代码合并，最多 8 个不同代码同时请求，成功缓存 30 秒。全天主力净额依赖东方财富。腾讯成交明细走独立请求，核对交易日、页码、时间范围和连续序号，按 B、S 分类累加金额。同代码请求合并，数据缺页时不输出区间净额。

## 改完怎么验证

运行 `npm test` 和 `npm run build`。涉及后台时再跑 `npm --prefix server test`。页面按[界面规范](design-contract.md)检查。发布前按[待办](TODO.md)区分已验证项与仍需真实环境确认的项目。
