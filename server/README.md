# fund-api · 3.0.0-alpha.1

F010 在 Supabase 模式启用。登录页签可见时每分钟发送一次 POST /api/v1/presence。GET /api/v1/admin/users?page=1 仅供指定项目和已验证邮箱读取，返回完整邮箱，无邮箱时显示「无邮箱」，每页 20 条。两者都要求 Bearer 会话，禁用缓存。Redis 不可用时在线统计返回 null。无需数据库迁移。见[权限与验收](../docs/DEPLOY.md#用户管理)。

管理员接口 `GET /api/v1/admin/quality` 在私有模式按 `PRIVATE_NAV_CODES` 统计当日进度，使用 `PRIVATE_NAV_CLOSED` 补充休市日期。`NAV_DUE_HOUR` 默认北京时间 23 时，只影响延迟判定。保留原汇总字段并返回 today、sampleCount 及每只基金的 expected、todayState、due、late。升级 API 后重启生效，无需数据库迁移。正式核验 RPC 与告警保持原口径。见[监控口径](../docs/DATA_FLOW.md#f008-数据质量监控)。

F009 [公共股票扫描](../docs/DEPLOY.md#选股雷达公共扫描)默认关闭。配置后由 API 进程运行，[只读路由](src/stock-radar.ts)返回整个配置池的行情快照。无数据库迁移，不接收用户持仓。验证见[扫描测试](tests/stock-radar.test.mjs)。

[回到功能说明](../README.md) · [数据怎么来](../docs/DATA_FLOW.md) · [部署发布](../docs/DEPLOY.md)

后台负责读取已入库的净值和接收账号同步请求。只想打开官网、试试游客看板，可以不启动它。

## 本机试跑

准备 Node.js 22。在仓库根目录打开另一个终端，使用默认开发配置。先检查 `server/.env` 和系统环境，避免误连生产项目。

```sh
npm --prefix server ci
npm --prefix server test
npm --prefix server run build
npm --prefix server start
```

打开 [本机健康检查](http://127.0.0.1:3000/health)。默认应看到 `status` 为 alive、`mode` 为 mock。mock 模式下基金净值使用模拟数据，单只 ETF 资金流仍会请求东方财富。服务只监听本机。Ctrl+C 停止。配置项见[模板](.env.example)和[校验规则](src/config.ts)。

## 接口约定

| 请求 | 怎么判断结果 |
| --- | --- |
| GET `/health` | alive 表示进程存活。还需单独核对净值数据和同步结果 |
| GET `/api/v1/etf-flow/510300` | 单只 ETF 备用日线，校验沪深代码、日期和金额分项。仅允许固定东方财富来源，503 表示不可用或已禁用 |
| GET `/api/v1/funds/000001` | 六位代码保留前导零。看 status 和净值所属日 navDate |
| POST `/api/v1/funds/batch` | 发送 `{"codes":["000001","000002"]}`，每批 1 到 100 个代码，逐项查看 items |
| GET `/api/v1/estimates` 与 `/api/v1/estimates/stream` | 配置授权模型源后提供热点基金快照及增量推送，详见[数据源文档](../docs/DATA_SOURCES.md) |
| GET `/api/v1/sync/:ticket` | 使用原账号的 Bearer 令牌。202 排队，200 核对 version，404 无有效回执，503 暂不可用 |
| POST `/api/v1/sync` | 启用同步后可用。带用户令牌、预期版本 expected 和快照 payload，最大 512 KiB |

北京时间 16:00 至次日 01:00 净值查询缓存有效 15 秒，其余时段 60 秒。单查 ok 表示读到有效结果，stale 表示只可参考的旧记录，404 missing 表示查不到，503 表示不可用或数据模式关闭。`publishedAt` 是披露时间，`fetchedAt` 是读取时间。`dailyReturn` 为百分数，null 不能填成零。

## 账号异步同步

1. 在独立 Supabase 项目先审核[账号表](sql/user-sync.sql)，再安装[队列写入函数](sql/user-sync-queue.sql)。已有库先备份，确认旧账号归属和权限变更，禁止凭同名直接绑定。用[账号测试](tests/sync.sql)和[队列测试](tests/sync-queue.sql)核对隔离和冲突。
2. 配置 DATA_MODE=supabase、SUPABASE_URL、SUPABASE_KEY、SYNC_ENABLED=true 和 FRONTEND_ORIGIN。需要排队时启用 REDIS_ENABLED，按[首次部署](../docs/DEPLOY.md#首次部署)配置连接。
3. 重启后台。启用队列时消费任务随服务启动。前端构建的 VITE_SYNC_API_URL 指向可信接口源地址，不带路径。生产构建省略该变量会使用项目默认 API，显式设为空字符串才走直连 save_snapshot。
4. API 校验用户身份后才接收快照。入队后最多轮询三次，每次间隔 250 毫秒。202 返回 ticket，表示还在等待，返回正版本号才算成功。版本冲突需在客户端核对。关闭队列前先暂停新增写入，核对积压。

## 采集和回填

1. 在独立测试库依次审核执行 [fund-nav.sql](sql/fund-nav.sql) 和 [nav-ingestion.sql](sql/nav-ingestion.sql)。只有服务端角色可调用 import_nav。账号同步另用 [user-sync.sql](sql/user-sync.sql)，与行情库无依赖。
2. 在 server/.env 设置 DATA_MODE=supabase、SUPABASE_URL、SUPABASE_KEY、HOT_FUNDS 和 REFRESH_SECONDS。COLLECT_URL 填授权 HTTPS 地址，可选 COLLECT_TOKEN 仅作为上游 Bearer 令牌。默认 COLLECT_ENABLED=false，确认授权和配额后才显式设为 true。
3. 在仓库根目录运行下列命令。常驻与一次性命令按需选用。关闭常驻进程即可停止拉取，API 可继续读库。

~~~sh
npm --prefix server run build
npm --prefix server run collect
npm --prefix server run collect -- 2025-01-01 2025-03-31
~~~

常驻进程启动即拉取上海日期最近七天，整轮结束后等待 REFRESH_SECONDS。回填日期含首尾，按最多 31 天拆分，按 COLLECT_CONCURRENCY 处理 HOT_FUNDS（默认 1，最大 5）。网络错误、超时、429 和 5xx 最多尝试三次，退避 0.5、1 秒。回填有失败、缺失、异常或冲突时返回非零，按日志重跑相同区间。默认关闭时两种命令均不发请求。

## HTTP JSON 样例

### 可选双源核验与监控

按[部署步骤](../docs/DEPLOY.md#启用核验)复用现有 Supabase 和 Redis。核验源及可选管理人源与主源一样接收 code、from、to，返回 expected 日期数组和 rows 净值数组。source 必须标识真实上游。主源可增加 deadlines 对象，例如 `{"2025-01-03":"2025-01-06T23:00:00+08:00"}` 指定披露期限。非兼容格式需要供应商适配。请求凭据分别配置，禁止写入前端。

- `GET /api/v1/verified/000001` 只接受核验清单内的基金，返回 version 与最近八条 rows。带 from、to 时按闭区间返回，单次跨度最多 365 天。未核验行不返回净值。页面请求只读库。
- `GET /api/v1/admin/quality` 需要 Supabase 会话 Bearer 令牌和服务端管理员 ID 授权。未配置返回 404，无权限返回 403。明细最多 100 条。Redis 命中率只统计本 API 实例的核验快照查询。
- 告警使用单个常驻采集进程，向 HTTPS Webhook POST `{"opened":["000001/2025-01-02/conflict"],"recovered":[]}`。接收端应支持重复投递。成功后保存通知状态，失败下轮再试。数据库不可用期间仅进程内记录该故障的通知状态。采集进程整体停机需外部存活监控。

GET 请求附带 code、from、to。expected 是该基金区间内到期应披露的净值日，须独立于实际返回的 rows 生成。休市、尚未到披露时间的日期不列入。单位净值和百分数使用十进制字符串。

~~~json
{
  "expected": ["2025-01-02"],
  "rows": [
    {"code":"000001","name":"样本","navDate":"2025-01-02","unitNav":"1.12","dailyReturn":"2.00","source":"fixture","publishedAt":"2025-01-02T20:00:00+08:00"}
  ]
}
~~~

报告中的 missing 表示本次源响应缺行，不能据此删除库内记录。重复记录按披露时刻取新值，冲突时间相同则保留库内值等待复核。涨幅绝对值大于 50% 暂停导入该行，这是本地异常筛查阈值，需要结合产品调整。更正需提供更新的披露时间。旧记录与替换值写入 nav_revisions。查询缓存按原 TTL 更新。

运行 npm --prefix server test 使用[离线样例](tests/collector.test.mjs)，无需密钥或外部数据源。
