# 代码 Wiki · v2.0.0

从页面入口定位业务模块。代码链接指向当前检出目录。运行命令见[根 README](../../README.md)。

| 任务 | 入口 | 核对点 |
| --- | --- | --- |
| 启动、路由与缓存 | [main.ts](../../src/main.ts) → [router](../../src/router/index.ts) → [App.vue](../../src/App.vue) | 路由、KeepAlive、底部导航和宽度限制 |
| 桌面与手机首页 | [pcHome.vue](../../src/views/pcHome.vue)、[home.vue](../../src/views/home.vue) | 搜索、刷新、资产和基金列表 |
| 响应式页面 | [市场](../../src/views/stock-news-hub.vue)、[个人中心](../../src/views/mine.vue)、[断点](../../src/composables/use-breakpoint.ts) | 视口切换和缓存路由恢复 |
| 估值加载 | [启动编排](../../src/modules/fund/fund-bootstrap.ts) → [基金状态](../../src/modules/fund/fund-store.ts) → [估值合并](../../src/modules/fund/valuation/fund-valuation-merge.ts) | `getFundValuation`、`batchGetValuation`、日期和缺失标记 |
| 持仓结算 | [持仓状态](../../src/modules/holding/holding-store.ts)、[逐日计算](../../src/modules/fund/valuation/accumulated-amount.ts)、[交易日](../../src/modules/fund/valuation/cn-trading-day.ts) | 快照、舍入、跨日和异常回退 |
| 云端配置 | [登录](../../src/modules/auth/auth-store.ts)、[云端加载](../../src/composables/use-cloud-sync.ts)、[自动上传](../../src/composables/use-auto-sync.ts)、[客户端](../../src/modules/sync/supabase-client.ts) | `checkUserName`、`loadUserConfig`、`syncUserConfig` |
| 独立 API | [启动](../../server/src/main.ts) → [路由](../../server/src/app.ts) → [数据层](../../server/src/data.ts) → [提供方](../../server/src/provider.ts) | 模式、批量状态、缓存、超时 |
| 验证 | [前端用例](../../tests/)、[API 用例](../../server/tests/api.test.mjs)、[首屏脚本](../../scripts/bench-home.mjs) | 使用隔离样本，区分离线测试与真实对账 |

排查显示异常时，先核对上游日期与缺失标记，再比较 Store 合并结果和页面格式化。排查结算时额外核对持仓确认日与期间修改。只有独立 API 的问题才需要查服务端缓存。
