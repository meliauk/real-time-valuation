# fund-api · 3.0.0-alpha.1

Fastify 提供净值单查、批量、健康检查、进程缓存和可选 Redis。开发默认 mock，生产默认 disabled。查询服务与采集进程各自启动。[安装、测试和打包](../README.md#独立-api-启动与打包可选) · [接口](../docs/DATA_FLOW.md#接口约定) · [环境模板](.env.example)

## 采集和回填

1. 在独立测试库依次审核执行 [fund-nav.sql](sql/fund-nav.sql) 和 [nav-ingestion.sql](sql/nav-ingestion.sql)。只有服务端角色可调用 import_nav。账号同步另用 [user-sync.sql](sql/user-sync.sql)，与行情库无依赖。
2. 在 server/.env 设置 DATA_MODE=supabase、SUPABASE_URL、SUPABASE_KEY、HOT_FUNDS 和 REFRESH_SECONDS。COLLECT_URL 填授权 HTTPS 地址，可选 COLLECT_TOKEN 仅作为上游 Bearer 令牌。默认 COLLECT_ENABLED=false，确认授权和配额后才显式设为 true。
3. 在仓库根目录运行下列命令。常驻与一次性命令按需选用。关闭常驻进程即可停止拉取，API 可继续读库。

~~~sh
npm --prefix server run build
npm --prefix server run collect
npm --prefix server run collect -- 2025-01-01 2025-03-31
~~~

常驻进程启动即拉取上海日期最近七天，整轮结束后等待 REFRESH_SECONDS。回填日期含首尾，按最多 31 天拆分，逐只处理 HOT_FUNDS。网络错误、超时、429 和 5xx 最多尝试三次，退避 0.5、1 秒。回填有失败、缺失、异常或冲突时返回非零，按日志重跑相同区间。默认关闭时两种命令均不发请求。

## HTTP JSON 样例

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
