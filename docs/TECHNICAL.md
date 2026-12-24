# 整体技术架构与维护指南

[使用说明](../README.md) · [数据流](DATA_FLOW.md) · [部署](DEPLOY.md)

## 整体技术架构

官网展示示例。进入看板后，浏览器负责估值、持仓结算和本地保存。账号同步、独立净值和行情订阅分别配置。图中实线表示主要数据路径，虚线表示按配置启用的路径。具体启用情况以部署环境为准。

```mermaid
flowchart LR
    subgraph Browser["浏览器"]
        View["Vue 看板"] -->|查询| Fund["基金与行情"]
        View -->|可见性和偏好| Scheduler["看板刷新调度"]
        Scheduler -->|按时段筛选到期代码| Fund
        View -->|市场行情| Turnover["市场成交额"]
        View -->|股票页| Radar["选股雷达"]
        Radar -->|行业、持仓标记、已读事件| Local
        Radar -->|启动或重用| Task["Pinia 扫描任务"]
        Task <-->|按账号读写名单与结果| RadarDB[("IndexedDB")]
        View -->|记账| Holding["持仓结算"]
        View -->|账号操作| Sync["同步模块"]
        Fund -->|净值| Holding
        Fund -->|自选| Local[("本地存储")]
        Holding -->|持仓| Local
        Sync -->|读写快照| Local
    end
    subgraph Backend["基金服务"]
        API["Fastify API"] -.->|排队| Queue[("Redis")]
        API -.->|只读快照| Scanner["公共股票池与进程缓存"]
        API -->|直写| Save["写入任务"]
        Queue -.->|消费| Save
    end
    subgraph Cloud["Supabase"]
        Auth["认证"]
        Data[("账号快照")]
    end
    Turnover -->|腾讯分时与快照、东财分时| Market
    Fund -->|取数| Market["行情与净值源"]
    Task -->|东财行业与日线、腾讯日线与报价、新浪日线| Market
    Radar -->|断源检索| Catalog["内置行业与代表股代码"]
    Task -.->|可选 GET| API
    Scanner -.->|定时取行情| Market
    Fund -.->|净值与订阅| API
    View -->|登录后前台心跳与管理员分页| API
    API -->|核验会话与读取账号| Auth
    API -.->|短期在线记录| Queue
    Sync -->|登录| Auth
    Sync -->|提交与查票| API
    Sync -->|读取| Data
    Sync -.->|直连写入| Data
    Save -->|版本校验| Data
```

| 组件与入口 | 职责、设计依据与数据归属 |
| --- | --- |
| [市场成交额](../src/components/market/market-turnover.vue) | 浏览器独立拉取沪深两市分时并交叉核验，按需加载 ECharts。仅保留当前页面数据，详见[成交额流程](DATA_FLOW.md#f005-市场成交额) |
| [选股雷达](../src/views/stock-radar.vue) · [后台扫描](../server/src/stock-radar.ts) | 浏览器用 [Pinia 任务](../src/modules/stock/radar-scanner.ts)维持弹窗关闭后的扫描，大批日线存入独立 IndexedDB 避免占用记账存储空间，按需加载 ECharts。公共池每进程两路并发，保留最近 510 条日线，跨收盘比对重叠区首日，复权变化时重取。前端按本机股票池评分，避免上传个人持仓。见[详细流程](DATA_FLOW.md#f009-选股与预警) |
| [应用入口](../src/main.ts) · [基金启动](../src/modules/fund/fund-bootstrap.ts) | Vue 页面共享 Pinia 状态。`startFundModule` 恢复自选、持仓、计划和缓存，预热目录后刷新。收盘、实时和海外行情分开调度，避免每次切页都重建任务 |
| [估值合并](../src/modules/fund/valuation/fund-valuation-merge.ts) · [结算](../src/modules/holding/settlement.ts) | 行情源提供报价与披露，浏览器计算展示值和持仓。估算与确认分开，逐日用 Decimal 处理金额，避免把盘中波动写成确认收益 |
| [本地存储](../src/shared/cache/local-storage-io.ts) · [快照字段](../src/modules/sync/collect-fund-data.ts) | 游客数据留在浏览器。账号切换后重载对应分区。自动同步只取 `durable` 中的自选、持仓、计划等字段，行情缓存可重建 |
| [同步客户端](../src/modules/sync/supabase-client.ts) · [后台接口](../server/src/app.ts) | 账号认证与快照读取直连 Supabase。写入地址由 `VITE_SYNC_API_URL` 决定，生产未设置时默认使用基金 API，开发未设置时走 `save_snapshot` |
| [队列](../server/src/sync-queue.ts) · [消费任务](../server/src/sync-worker.ts) | 后台启用同步后验证账号。Redis 可用时排队，未启用、未就绪或提交异常时直接调用 `saveJob`。两路都通过 `apply_queued_snapshot` 写入云端，Redis 只承担任务与回执管理等临时工作 |
| [净值服务](../server/src/data.ts) · [模型服务](../server/src/signals.ts) | 净值读库与[采集回填](../server/README.md#采集和回填)分开。可选模型源提供快照和增量，是否采用见[数据源规则](DATA_SOURCES.md) |

[查看业务流程与异常出口](DATA_FLOW.md#从添加基金到看到收益) · [部署配置](DEPLOY.md#首次部署)

## F007 与 F008 目标架构

图中实线表示启用核验后的主路径，虚线表示可选缓存与旁路监控。现有账号同步和队列继续按上图运行。

```mermaid
flowchart LR
    subgraph Client["浏览器"]
        UI["看板"] -->|先读| Local["本地缓存"]
        UI -->|后台刷新| Query["查询净值"]
        Local -->|本机有效持仓代码| Panel["管理员监控页"]
    end
    subgraph Service["基金服务"]
        API["Fastify"] -->|先查| Memory["进程缓存"]
        Memory -.->|未命中| Redis[("Redis")]
        Verify["采集与核验"] -->|异常| Review["待复核与重试"]
        Verify -.->|结果与耗时| Monitor["统计与告警"]
        API -.->|缓存与依赖状态| Monitor
    end
    subgraph DB["Supabase"]
        Nav[("共享正式净值与更正记录")]
        Issues[("异常记录")]
        Private[("私有比对样本")]
    end
    Primary["主源"] -->|披露| Verify
    Other["独立源"] -->|披露| Verify
    Review -->|保存状态| Issues
    Review -->|复核或重试| Verify
    Verify -->|通过后写入| Nav
    Query -->|请求| API
    API -->|查询版本及未命中时回源| Nav
    API -.->|管理员鉴权后读取| Private
    API -.->|今日状态与全清单| Panel
    API -->|返回日期与版本| Local
    Local -->|展示| UI
    Monitor -.->|受限访问| Admin["只读监控中心"]
```

复用 [FundData](../server/src/data.ts) 的内存、Redis 和回源逻辑。Redis 关闭或故障时跳过该层。正式结果提交后再刷新或失效各实例缓存，前端首期通过后台刷新发现新版本。盘中估算沿用行情链路。监控失败不阻断核验、读取和账号同步。详见[数据归属](DATA_SOURCES.md#f007-数据保留边界)与[异常出口](DATA_FLOW.md#f007-多来源核验与缓存)。

## 页面布局和主题

官网由 `src/landing/landing.css` 独立排版。看板先加载 `src/assets/styles/main.css` 及其导入的变量、表单、弹层与动效样式，再加载 `portfolio.css` 处理看板和行情分栏。登录与注册共用 `login.vue`。外观页沿用设置模块的 `theme` 字段和根节点类名，三个值为 `dark`、`light`、`pure-white`。

行情三个栏目保持挂载。手机用 `inert` 阻止隐藏栏接收焦点，桌面同时开放三栏。仅桌面栏目有外框，移动布局在栏目内部绘制工具栏和内容卡片。断点与交互验收见[界面验收清单](#界面验收清单)。

## 用户管理

[前台心跳](../src/composables/use-presence.ts)复用登录令牌。由[服务端](../server/src/admin-users.ts)核验身份并在现有 Redis 中隔离保存短期状态，避免引入新数据库或在浏览器持有管理密钥。详见[统计口径](DATA_FLOW.md#f010-用户管理)。

## 估值调度与账号回执

- [调度器](../src/composables/use-auto-refresh.ts)共享两端的进度和倒计时。[策略](../src/modules/fund/valuation/refresh-policy.ts)按来源时间判定延迟，避免用请求完成时间替代报价时间。详见[接口频率](DATA_SOURCES.md#看板刷新频率)。
- [估值合并](../src/modules/fund/valuation/fund-valuation-merge.ts)使用 5 条消费通道。首条立即更新，后续按到达时间间隔约 80 毫秒合并列表重绘。遇到已删除的代码或跨日响应会跳过。整批结束才提交缓存、执行待确认计划与补日。
- [净值快照](../src/modules/fund/services/fund-snapshot.ts)保留最多 64 份完整脚本数据，60 秒失效。最近四条净值经解析验证后另存最多 512 份摘要。北京时间 09:00 至 15:00 且数据不早于上一交易日时可复用 180 秒，否则 60 秒。详情和历史请求始终读取完整快照。
- [模型评估](../src/modules/fund/valuation/estimate-study.ts)按基金和账号隔离记录，收益校准只读取预测日期之前的样本。[可选行情服务](../server/src/signals.ts)在单进程内合并请求、控制退避和发布增量。阈值与接入示例见[数据源文档](DATA_SOURCES.md)。
- [队列](../server/src/sync-queue.ts)复用任务标识。完成版本与按账号区分的回执在同一 Redis 事务写入，保留 24 小时。查询仍验证当前账号，未知任务和其他账号的任务都返回 404。客户端只在版本符合预期后标记成功。

## 从页面定位到文件

| 现象或需求 | 从这里开始 | 继续检查 |
| --- | --- | --- |
| 官网、宣传片或入口跳转 | [入口](../index.html) · [官网](../src/landing/LandingPage.vue) | 无 `#/` 时加载官网。进入应用才启动 [main.ts](../src/main.ts)。跨入口前进、后退也要测 |
| 手机和桌面页面不对 | [路由](../src/router/index.ts) · [断点](../src/composables/use-breakpoint.ts) | 看板按视口切换 `/#/` 和 `/#/pc`。界面验收看[设计规范](#界面验收清单) |
| 更新弹窗 | [App.vue](../src/App.vue) · [GitHub 提交解析](../src/shared/version/github-commit.ts) | 只在 Home 和 PC 展示，4.5 秒超时，15 分钟缓存。线上构建检查另见[版本检查器](../src/shared/version/version-checker.ts) |
| 基金列表、估值与跨日 | [启动顺序](../src/modules/fund/fund-bootstrap.ts) · [基金状态](../src/modules/fund/fund-store.ts) | 先恢复缓存，再预热目录并刷新估值。收盘、实时、海外行情各自补数据，按代码和日期合并 |
| 本金、收益或待确认计划 | [管理页](../src/views/manage.vue) · [持仓状态](../src/modules/holding/holding-store.ts) | [逐日结算](../src/modules/holding/settlement.ts)在副本中计算。[交易日历](../src/modules/fund/valuation/cn-trading-day.ts)决定下一有效日期 |
| 指数、股票、资讯 | [市场页面](../src/views/stock-news-hub.vue) | [指数](../src/modules/index/) · [股票](../src/modules/stock/) · [资讯](../src/modules/news/)分别维护，核对来源和时间 |
| 截图识别 | [识别入口](../src/composables/use-image-recognition.ts) · [图像识别](../src/modules/ai/glm-vision.ts) | 用户触发识别后核对导入结果 |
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

运行 `npm test` 和 `npm run build`。涉及后台时再跑 `npm --prefix server test`。页面按[界面规范](#界面验收清单)检查。发布前按[待办](TODO.md)区分已验证项与仍需真实环境确认的项目。

## 界面验收清单

- F010 在 320、390、1024 和 1440 像素下检查用户面板，核对长邮箱换行、统计卡、翻页、零在线和未知状态。游客和其他账号无入口，管理员退出或收到拒绝后不保留列表。

- F004、F008 设置首页先展示八个分类，桌面四列、平板双列、手机单列。检查八个分类的「个人中心」或「我的」选中状态、返回来源页及直达时的返回兜底。数据管理在 1024 像素及以上左右分栏，窄屏单列。取消清除或恢复默认后数据和设置应保持不变。管理员向下滚动查看监控，320 像素宽度下核对表头、完成率和明细展开。

- F004 个人中心在三种主题下检查账号栏背景、文字对比度、长邮箱换行及登录和退出按钮。四个入口在桌面、平板、手机分别排成四列、双列、单列。窄屏滚动到底后「关于」应完整可点。

- F001、F003 在[基金管理页](../src/views/manage.vue)核对看板导航选中、汇总与单只收益、三种主题和窄屏换行。用代码或名称筛选后全选，切换分类不保留不可见项。检查金额、收益排序和隐私遮挡，展开加减仓与编辑表单，取消清空和删除后确认持仓不变。
- F001 延迟入口脚本，分别在深色、浅色和纯白主题下选中启动提示，确认蓝底白字。开启减少动态效果时加载条静止。8 秒后用 Tab 聚焦「重新加载」，检查焦点框及重试后路由。恢复脚本后检查启动页消失，看板选区仍清晰。

- F008 用两只本机持仓、四只私有核验基金，在截止前检查 2/2 和 4/4。检查未覆盖、休市、旧样本、失败保留上次结果、403 隐藏及手机宽度。持仓匹配只读本机 Pinia 状态，监控请求不传持仓。

- F005 检查桌面指数下方的成交额、手机折叠图、分钟提示、三种主题、来源说明与手动刷新。验证缺源、午休、收盘、切页、双源差异与过期提示。

- F009 关闭弹窗再开，核对进度延续。切断行业接口后核对缓存日期、代表股、失败和跳过计数。切换账号后确认结果隔离。320 像素宽度检查进度、行业卡片和结果列表。

- F009 打开可评分个股，在日 K 和周 K 之间往返。核对周期、最后日期、均线、MACD 及交叉标记同步切换，日收盘价与周收盘价分开标明。评分依据固定，缺数据和未满足分列。仅行情不画交叉标记。

- F009 分别只保留腾讯备用日线、新浪普通日线或腾讯报价。单只短历史股票应自动展开详情，显示来源、日期、价格或报价时间，匹配分留空且不提醒。

- F009 屏蔽东财后验证本地行业检索、中文股票名称和六位代码查询。检查代表股范围、数据来源、未命中股票和缺数原因，窄屏检查列表宽度及四象限顺序。

- F009 在桌面和手机进入「行情 → 股票 → 选股雷达」，检查键盘关闭、切换热力指标、选择及清空行业、分类滚动、K 线交叉标记、加入自选、持仓解除和预警已读。缺源时仍能返回，文字和按钮不横向溢出。

F001 手机表格在 768 像素以下使用 480 像素最小表宽。列表可用宽度不足时，在基金行上横滑至「昨日净值」，检查名称列固定、最后一列完整、工具栏及页面不横移。上下滑动长列表时表头固定，点击和长按仍可用。卡片和桌面布局独立验收。

F007 / F008 验收时检查估算时间、正式净值所属日和待核验状态。监控页仅管理员可读，检查无数据、降级、恢复和最后刷新时间，普通账号不能直接访问明细接口。

[官网](../src/landing/LandingPage.vue) · [看板样式](../src/assets/styles/portfolio.css)

| 检查位置 | 要看到什么 |
| --- | --- |
| 官网 | 深色背景、朱红标题、明确的看板入口。截图和图表标明示例。点击才播放视频，减少动态效果偏好生效 |
| 首页刷新估值 | 手机和桌面点击后显示刷新中，结束后短暂提示结果。自动刷新中点击需补跑一轮，断网后核对获取数和来源时间，超过延迟阈值显示缺失。核对「我的基金」数量后方的刷新时间和部分获取数，窄屏不得遮挡管理入口。检查表格和卡片的零涨幅、收益高亮和减少动画开关 |
| 桌面看板 | 64px 公共导航，切页位置稳定。资产和基金列表在主栏，指数与排行在侧栏。1024–1279px 侧栏下移，1280px 起可展开列表 |
| 手机看板 | 小于 1024px 使用移动布局。底栏不遮挡内容。登录、注册、基金详情和资讯详情隐藏底栏 |
| 移动交互 | 底栏使用基金、行情、我的。看板标题行保留管理入口，工具栏分组放置视图、排序、复制和隐私。行情仅当前栏目可聚焦 |
| 空状态 | 自选股票为空时可聚焦搜索框。桌面指数为空时可直接选择指数。管理页为空时可回看板添加基金 |
| 数字与操作 | 金额右对齐，区分缺失和零。置顶有图钉，排序和复制覆盖完整列表。管理页能批量置顶和取消 |
| 行情与详情 | 行业和 ETF 分开。标明来源、获取时间和延时，单只资金流能展开。详情核对净值日期 |
| 设置和账号 | 桌面设置四列，手机单列。邮箱和网址能换行。同步状态能进入数据管理，排队期间不能显示已同步 |

验收宽度用 320、390、430、768、900、1024、1280、1440、1920 像素。官网在 900px 及以下切单栏。分别测试亮色、暗色和纯白主题、长基金名、键盘焦点、弹窗关闭、回退和旋转。对照[功能说明](../README.md)走完添加、录入和核对同步。
