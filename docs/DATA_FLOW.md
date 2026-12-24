# 02 数据怎么来

[01 功能与操作](../README.md) → **数据怎么来** → [03 部署发布](DEPLOY.md)

看一个数字，先问两件事。**它是估算还是已披露的数据？它属于哪一天？** 今天刚收到的净值也可能属于上一个交易日。

系统边界见[整体技术架构](TECHNICAL.md#整体技术架构)，来源、字段和失效规则见[数据源与估值核对](DATA_SOURCES.md)。以下流程依据当前代码和本地测试整理，真实行情与双设备联调见[待办与验收](TODO.md)。

## F009 选股与预警

```mermaid
flowchart TD
    Open["打开雷达"] --> Running{"已有同范围任务？"}
    Running -->|扫描中| Progress["显示进度，关闭弹窗仍继续"]
    Running -->|否或已完成| Restore{"同账号、同范围的结果有效？"}
    Restore -->|是| Show
    Restore -->|否| Online["读取当日完整名单，缺失时请求行业成分"]
    Refresh["手动重扫、盘中到期或范围变化"] --> Online
    Online --> Source{"有完整名单？"}
    Source -->|当日或历史缓存| Pool["标注来源，合并行业、搜索、自选与持仓并去重"]
    Source -->|新名单| Write["校验分页后写入 IndexedDB"] --> Pool
    Source -->|否| Samples["标明代表股或不可用"] --> Pool
    Search["按股票名称或代码查询"] --> Pool
    Pool --> Progress
    Progress --> Finish{"本轮结束且范围未变？"}
    Finish -->|有常规结果| Disk["写入本机账号快照"]
    Finish -->|全部失败| Old["旧结果标为历史，暂停新提醒"]
    Finish -->|切换范围| Drop["丢弃旧响应"]
    Finish -->|临时搜索| Show
    Pool --> Cache{"公共池收盘数据有效？"}
    Cache -->|是| Check{"完整前复权日线且够 40 周？"}
    Cache -->|否| Direct["尝试腾讯主备、东财，必要时取新浪普通日线"]
    Direct --> Check
    Check -->|是| Calc["聚合已收盘周 K，计算日周线 MACD、量价与评分"]
    Calc --> Detail["日周 K 和 MACD 副图共用计算序列"]
    Detail --> Evidence["切换周期只更换图表，九项评分保留实测值与规则"]
    Check -->|否| Partial{"有通过校验的当期日线？"}
    Partial -->|有| Chart["仅显示价格和日 K，不评分"]
    Partial -->|无| Quote{"腾讯独立报价代码、时间和价格有效？"}
    Quote -->|是| Price["仅显示带时间的报价"]
    Quote -->|否| Fail["显示失败原因，继续下一只"]
    Calc --> Risk{"已持有且确认死叉？"}
    Risk -->|是| Alert["风险优先，按代码、周期和日期核对本机已读记录"]
    Alert -->|未读| Notice["显示复核提醒"] -->|标为已读| Save["写入本机账号分区"]
    Alert -->|已读| Show["显示分类和评分明细"]
    Risk -->|否| Show
    Save --> Show
```

[scan](../src/modules/stock/radar-scanner.ts) 切换范围时使旧任务失效。关闭弹窗不停止扫描，关闭网页后仅保留本机已写入的结果。[analyze](../src/modules/stock/radar-rules.ts) 只用完整周期，周中不会用当天价格确认周线。[useRadar](../src/modules/stock/radar-state.ts) 经本地存储封装保存 stock-radar-v1，保留最近 1000 条已读键。移除自选仍扫描持仓。无信号可在全部有效股票查看，分钟缺失不阻断日线。验证见[前端](../tests/stock-radar.test.ts)和[服务端](../server/tests/stock-radar.test.mjs)。

## 从添加基金到看到收益

看板有两条并行路径。行情更新驱动估值与结算，用户修改记录后按账号决定是否同步。查看行情无需先录入持仓。

```mermaid
flowchart TD
    Open["进入看板，恢复当前身份的本地记录"] --> List["F001 搜索、添加或查看自选"]
    List --> Quote["F002 刷新估算与披露净值"]
    List --> Edit["F003 录入持仓或登记加减仓计划"]
    Quote --> Show["展示走势、估算及净值所属日"]
    Quote -->|核对正式数据| Settle["F003 检查计划并逐日确认持仓"]
    Edit --> Settle
    Settle -->|有新的确认结果| Show
    List -->|自选变化| Write["保存当前身份的记录"]
    Edit --> Write
    Settle -->|持仓变化| Write
    Write -->|游客| Local["只留在当前浏览器"]
    Write -->|登录账号| Sync["F004 等待上传和版本确认"]
```

| 流程 | 从哪里追踪 | 主要验收点 |
| --- | --- | --- |
| [F001 搜索与自选](#f001-搜索与自选) | 搜索框 → 自选列表 | 去重、落盘、单只刷新 |
| [F002 估算与披露](#f002-估算与披露) · [F006 独立净值](#f006-独立净值) | 目录、估算、正式净值 → 基金状态 | 来源、所属日、缺失与零 |
| [F003 持仓与结算](#f003-持仓与结算) | 计划和持仓 → 确认金额 | 延迟披露、缺日、重复入账 |
| [F004 账号同步](#换设备时数据怎么走) | 本地快照 → 云端 → 另一设备 | 离线、回执、版本冲突 |
| [F005 ETF 资金流](#etf-资金流与持仓估算) | 展开 ETF → 主力净额与区间明细 | 来源、单位、备用查询 |

### F001 搜索与自选

```mermaid
flowchart TD
    Input["输入名称或代码"] --> Search["至少两个字符，防抖 300 毫秒查询"]
    Search -->|最新结果| Pick["选择基金"]
    Search -->|无匹配或失败| Empty["清空候选，保留原自选"]
    Input -->|弹窗直接添加| Check{"六位代码且未在自选中？"}
    Pick --> Check
    Check -->|否| Skip["不追加记录"]
    Check -->|是| Add["更新自选和可用名称"]
    Add --> Save["尝试保存代码并标记账号变更"]
    Add --> Fetch["补周期收益，拉取单只估值"]
    Save -->|持久字段写入失败| Block["阻止用旧记录上传"]
    Fetch -->|仍在列表且未跨日| Update["有有效数据时更新估值与分时"]
    Add --> Manage["打开基金管理，读取看板基金行和全部持仓汇总"]
    Manage --> Filter["名称、代码、分类筛选和排序"]
    Filter --> Select["全选当前结果，移除不可见的选择"]
    Select --> Action{"操作类型"}
    Action -->|置顶或取消置顶| Pins["保存置顶顺序"]
    Action -->|清空持仓或删除基金| Confirm{"固定目标名单后确认？"}
    Confirm -->|取消| Filter
    Confirm -->|清空持仓| Clear["结清对应持仓，保留自选"]
    Confirm -->|删除基金| Delete["移除对应自选、持仓和经理提醒记录"]
```

[useFundSearch](../src/composables/use-fund-search.ts) 用请求序号丢弃过期结果。[搜索弹窗](../src/components/search/search-dialog.vue) 的 `handleSelect` 和 `handleDirectAdd` 调用 [addFund 与 fetchValuation](../src/modules/fund/fund-store.ts)。代码保存先于行情返回。取数失败时保留自选，后续可再刷新。

[管理页](../src/views/manage.vue)通过 useFundData 读取看板行与汇总。筛选、排序、选择和金额遮挡仅保留在页面内。batchClear 和 batchDelete 在确认前固定名单，单只清空和删除也需确认。

**核对**　同一代码添加两次应只出现一行。模拟本地写入失败时，旧自选不能上传为新快照。见[去重和落盘失败用例](../tests/sync-v210.test.ts)。

### F002 估算与披露

```mermaid
flowchart TD
    Manual["首页手动刷新"] --> Wait["等待当前批次结束，合并重复点击"]
    Manual --> Quotes["共享或启动沪深和港股持仓报价请求"]
    Quotes --> Recompute["按交易日合并行情并重算实时估算"]
    Wait --> Force["跳过天天基金本地快照缓存"]
    Force --> Fetch
    Timer["看板可见且自动刷新开启"] --> Plan{"有到期的未确认或缺失项？"}
    Plan -->|否| Idle["等待时段变化或到期"]
    Plan -->|是| Priority["缺失、延迟和失败优先"]
    Priority --> Trigger
    Trigger["启动或增量刷新，复用当前批次和有效缓存"] --> Fetch["并行请求盘中估算、基金类型与正式净值"]
    Fetch --> Date{"正式净值达到确认日？"}
    Date -->|是| Confirm["按所属日标为已确认，单独标记缺涨幅"]
    Date -->|否| Available{"有目标日估算或历史净值？"}
    Available -->|否| Skip["该代码无新结果"]
    Available -->|是| Estimate["保留估算状态，历史净值供参考"]
    Estimate --> Guard{"跨日、已删除、估算时间或确认日期倒退？"}
    Confirm --> Guard
    Guard -->|是| Discard["跳过该响应"]
    Guard -->|否| Merge["更新估值表，保护仍有效的确认值"]
    Merge --> Cache["整批结束保存刷新成功的缓存"]
    Cache --> Next["触发计划检查与持仓结算"]
    Skip --> Keep["无可用结果时保留已有同日数据"]
    Keep --> Feedback["手动刷新按整批结果提示成功、部分刷新或失败"]
    Next --> Feedback
    Discard --> Feedback
    Feedback --> Progress["统计有效获取数和结束时间，失败项单独退避"]
    Progress --> Show["按来源时间检查延迟，缺失涨跌不计入看板今日汇总"]
```

- [getFundValuation 与 mergeLsjzConfirmation](../src/modules/fund/valuation/fund-valuation-merge.ts) 按基金日历判断。T+1 要求所属日等于目标日，非交易日回看上一交易日。T+2 接受不早于上一交易日的正式净值。估算时间戳必须匹配目标日。
- [refreshAllValuations](../src/modules/fund/fund-store.ts) 合并批量结果。仍有效的确认值优先于盘中估算。若整批无可用更新，标记刷新失败，跳过本批保存和结算。持仓报价另由 `recomputeFundsForStocks` 加权，详情对照估算默认不计收益。
- **核对**　真实零涨幅可确认。缺失涨幅用 `rateMissing` 标记，普通交易日不得按零结算。见[估算评估](../tests/estimate-study.test.ts)与[结算用例](../tests/settlement.test.ts)。

### F006 独立净值

```mermaid
flowchart TD
    Base["启动原净值请求"] --> Mode{"独立接口模式"}
    Mode -->|未配置或 off| Original["返回原来源结果"]
    Mode -->|compare 或未获准替换| Compare["并行比较日期、净值和涨幅"]
    Compare --> Original
    Mode -->|prefer 且命中白名单| Valid{"独立数据有效且日期不落后？"}
    Valid -->|否| Original
    Valid -->|是| Chosen["采用独立净值，保留可用的更早记录"]
    Original --> Merge["交给 F002 判断确认日"]
    Chosen --> Merge
```

[navWindow 与 confirmedNav](../src/modules/fund/valuation/nav-api.ts) 按代码匹配批量响应。独立源先返回有效的今日净值时，最多再等原来源 150 毫秒。没有可用历史时只保留今日记录。**核对**　同日有效零涨幅可采用，旧日期或无效响应应回退。见[净值接口用例](../tests/nav-api.test.ts)。

### F007 多来源核验与缓存

服务端按白名单采集或补日，页面访问不触发写库。范围外保留 F006 前端对照。

```mermaid
flowchart TD
    Main["主源披露"] --> Normalize["标准化字段与日期"]
    Second["独立来源披露"] --> Normalize
    Normalize --> Rules{"字段、日期和基金类型规则"}
    Rules -->|未到披露窗口| Wait["等待下一窗口"]
    Rules -->|缺源或缺日| Retry["有限重试"]
    Retry -->|重新取数| Normalize
    Retry -->|耗尽| Hold["记录异常并暂停该日确认"]
    Rules -->|字段异常| Hold
    Rules -->|通过| Match{"同一份额同日数据一致？"}
    Match -->|冲突| Hold
    Hold --> Check{"核对基金管理人正式披露"}
    Check -->|无法确认| Pending["保持待核验并告警"]
    Check -->|确认或更正后重新校验通过| Save["幂等写入正式结果并记录更正"]
    Match -->|一致| Save
    Save -->|失败| Failed["保留旧版并重试写入"]
    Save -->|提交成功| Clear["更新或失效内存和 Redis 缓存"]
    Clear --> Refresh["前端后台刷新并检查版本"]
    Refresh --> Settle["交给 F002 和 F003 校验日期与连续性"]
```

**读取**　浏览器展示已有快照并后台刷新。核验接口先从 Supabase 读取当前版本，再检查进程和 Redis 同版缓存。未命中回源并回填，写缓存失败后续请求可重建。跨实例通过版本变化淘汰旧值，历史区间直接读库。数据库不可用时保留持仓确认金额，暂停新结算。

**结算**　核验范围内的冲突日不能通过原源回退、历史补日或加减仓计划绕过。缺日保留原确认快照。已结算日期发生更正时标记待复核，核对后从受影响日回放，避免重复入账。范围外保留 F006 原行为。

**实现依据**　[checkWindow](../server/src/quality.ts) 校验并调用 [record_quality](../server/sql/nav-quality.sql)。[verifiedWindow](../src/modules/fund/valuation/nav-api.ts) 逐段核对版本，[replayVerified](../src/modules/holding/settlement.ts) 从保存的普通日基准回放。缺少基准、历史不连续或更正触及基准日时停止并提示复核。减仓、编辑及分红事件需重新建立基准。见[专项验收](TODO.md#核验与监控实施顺序)。

### F008 数据质量监控

```mermaid
flowchart TD
    Open["管理员刷新监控"] --> Auth{"鉴权通过且清单已启用？"}
    Auth -->|否| Hide["隐藏面板"]
    Auth -->|是| Mode{"私有比对？"}
    Mode -->|否| Formal["正式核验按原 RPC 统计到期记录"]
    Mode -->|是| Read["读取私有清单最近样本"]
    Read -->|失败| Last["提示刷新失败并保留上次结果"]
    Read -->|成功| Plan{"北京当日应核验？"}
    Plan -->|否| Closed["休市，不计分母"]
    Plan -->|是| Check{"样本有效且当日两源一致？"}
    Check -->|是| Done["立即计入已更新"]
    Check -->|否| Pending["标注待披露、冲突、失败或缺样本，到期另计延迟"]
    Done --> Summary["汇总全部清单与各代码状态"]
    Closed --> Summary
    Pending --> Summary
    Summary --> Local["浏览器与本机持仓取交集，另列未覆盖代码"]
```

**私有模式**　[privateReport 和 summarizePrivate](../server/src/quality.ts) 以北京时间今天为净值日。工作日扣除配置休市日，休市有当日实际记录时仍纳入对应代码。每个清单代码算一次。缺样本不缩小应更新分母。采样达到三个采样周期视为过期。今日两源一致立即完成，其他状态到截止时才计延迟。冲突与延迟可重叠。最近请求失败只数新鲜样本，七日异常单独展示。私有比对直读样本表，Redis 只检查连接。

[qualitySummary](../src/modules/fund/quality-summary.ts) 按有效正份额持仓代码去重，对已覆盖部分计算完成率。切换账号后使用新本机分区，监控接口不传持仓。旧接口按最近记录日期回算，无法区分的待披露和延迟显示未提供。验证见[服务端测试](../server/tests/quality.test.mjs)和[前端测试](../tests/quality-summary.test.ts)。

**正式模式**　继续由 quality_stats 统计北京时间今天已到期且已过期限的记录，已更新只计其中已确认的记录。无分母显示「—」。Redis 仅统计正式净值版本缓存的实际读取。

异常按来源、代码、所属日和原因合并，持续异常抑制重复通知，恢复后通知一次。告警发送失败单独重试。只读页面与明细接口均校验管理员权限，不在公开健康检查中返回异常明细。见 [F008](FEATURES/P1/F008-数据质量监控.md)。

### F003 持仓与结算

手工录入用 `replaceHolding` 更新金额和收益基数。加仓填金额、减仓填份额，分别由 `createPendingAdd` 和 `createPendingReduce` 登记计划。刷新成功后，计划执行与结算分开推进，结算无需等待计划查询完成。

```mermaid
flowchart TD
    Plan["待确认计划"] --> Due{"到计划日且仍待执行？"}
    Due -->|否| Skip["本轮跳过"]
    Due -->|是| Nav["查询计划日起首个有效交易日净值"]
    Nav -->|未找到| Wait["继续等待，超期标记失败"]
    Nav -->|返回后已取消或已执行| Skip
    Nav -->|有效且仍待执行| Type{"计划类型"}
    Type -->|加仓| Buy["按确认净值新增份额"]
    Type -->|减仓| Enough{"可用份额充足？"}
    Enough -->|否| Failed["标记失败，不扣减"]
    Enough -->|是| Sell["跨持仓记录扣减份额"]
    Buy --> Done["保存持仓和计划执行结果"]
    Sell --> Done
```

[executePendingActions](../src/modules/holding/holding-store.ts) 取数后再次核对计划状态，避免取消后仍成交。**核对**　新增份额不重复享受成交日涨幅。减仓份额不足时检查失败原因与原持仓。

```mermaid
flowchart TD
    Start["批量刷新后检查有效持仓"] --> Ready{"正式净值可用且日期有效？"}
    Ready -->|否| Keep["保留原确认快照"]
    Ready -->|是| Last{"披露日相对上次确认日"}
    Last -->|无上次确认日| Init["保留已有金额或本金，建立日期基准"]
    Last -->|同日或更早| Keep
    Last -->|有新日期| Range{"是否紧邻下一交易日？"}
    Range -->|是| Calc["在副本中按交易日逐行结算"]
    Range -->|否| History["拉取历史，核对起点与终点"]
    History -->|历史可用| Calc
    History -->|查询失败或起点缺失| Keep
    Calc -->|缺日、重复、普通日缺涨幅或事件无效| Keep
    Calc -->|整段通过| Check{"等待期间持仓仍有效且基准未变？"}
    Check -->|否| Keep
    Check -->|是| Persist["更新确认金额和日期，持久化"]
    Init --> Persist
```

[syncYesterdayAmounts 与 replayGappedHoldings](../src/modules/holding/holding-store.ts) 先尝试单日推进，再异步补日。回放结束要核对持仓未结清、确认日和金额未变。[settleRows](../src/modules/holding/settlement.ts) 按基金日历检查连续性，普通日逐日舍入到分，事件日按净值和份额变动计算。**核对**　重复刷新同一天不再入账，缺少中间交易日不能只提交部分结果。见[持仓结算用例](../tests/settlement.test.ts)。

**举例**　假设上次确认金额是 1,000 元，期间没有买卖、分红或费用。盘中估算涨 2%，页面可能显示预计赚 20 元。最后披露涨 1%，按 10 元确认。次日披露 `0%` 表示当天没涨跌。若缺少涨幅，程序会等数据补齐。

<details>
<summary>有加减仓、分红或份额折算时怎么算？</summary>

- 买入部分从确认规则允许的日期开始计算，减仓按赎回份额调整成本。待确认计划与已确认记录分开。
- 事件由 `VITE_FUND_RULES` 按基金代码和日期配置。现金分红和外付费用按变更前份额算。红利再投按再投净值折成份额，份额折算按比例改份额。
- 事件日收益按市值变化加现金分红、减外付费用计算，避免重复计入分红。已入账日期收到更正时需人工复核。

</details>

## F010 用户管理

```mermaid
flowchart TD
    Tab["登录页签在前台"] -->|每分钟| Heartbeat["服务端验证当前会话"]
    Heartbeat -->|无效| Hidden["隐藏面板"]
    Heartbeat -->|有效| Mark["Redis 按账号更新最近活跃时间，故障时跳过写入"]
    Mark --> Owner{"指定项目且已验证邮箱匹配？"}
    Owner -->|否| Hidden
    Owner -->|是| Panel["设置页请求一页账号"]
    Panel --> Check{"服务端再次核验会话和权限"}
    Check -->|拒绝| Hidden
    Check -->|通过| List["Supabase Auth 分页和总数"]
    List -->|失败| Retry["提示稍后重试"]
    List -->|成功| Status{"Redis 可用？"}
    Status -->|是| Count["统计近两分钟活跃账号并标记本页状态"]
    Status -->|否| Unknown["在线人数与状态未知"]
    Count --> Show["向指定管理员返回完整邮箱列表与统计"]
    Unknown --> Show
```

[usePresence](../src/composables/use-presence.ts)在隐藏时暂停上报。[registerUsers](../server/src/admin-users.ts)按服务端时间清理过期成员，空闲键 120 秒自动过期。按账号 ID 去重，游客不写入。接口禁用缓存，账号页只读。成功和拒绝用例见[权限测试](../server/tests/admin-users.test.mjs)。

## 换设备时数据怎么走

### F004 换设备加载

```mermaid
flowchart TD
    Ask{"登录后首次询问或冲突处理"} -->|保留本机| Keep["不加载，检查本机待发任务"]
    Ask -->|加载| Fetch["读取当前账号的云端快照"]
    Fetch -->|失败或归属不符| Stop["提示错误，不接受新版本"]
    Fetch -->|云端无数据| Empty["接受初始版本零，保留本机记录"]
    Fetch -->|有数据| Backup["保存本机持仓，校验格式并备份"]
    Backup -->|校验或备份失败| Stop
    Backup -->|通过| Replace["按当前账号替换本地记录"]
    Replace -->|写入失败| Undo["尝试恢复原记录，提示检查空间"]
    Replace -->|成功| Reload["清除旧待发任务，接受云端版本并重载"]
```

原设备显示「已同步」后，在另一设备登录同一账号，选择「加载」并核对代码和金额。[maybePromptLoad](../src/composables/use-cloud-sync.ts) 调用 [loadUserConfig](../src/modules/sync/supabase-client.ts) 核对归属和版本，[restoreFundData](../src/modules/sync/collect-fund-data.ts) 写入 `before-restore` 备份。选择「保留本机」会继续检查待发任务，已有冲突标记仍会阻止自动覆盖。

### F004 本机修改与上传

```mermaid
flowchart TD
    Edit["修改自选、置顶、持仓或计划"] --> Login{"当前有登录账号？"}
    Login -->|否| Guest["只保存游客记录"]
    Login -->|是| Dirty["标记 dirty，记录预期版本，合并连续操作"]
    Dirty --> Gate{"满足上传条件？"}
    Gate -->|本地写失败| Stop["暂停上传，检查存储空间"]
    Gate -->|离线或尚未处理首次询问| Hold["保留待发记录，联网或手动同步"]
    Gate -->|是| Freeze["优先使用 pending，否则冻结持久字段快照"]
    Freeze --> Match{"本机版本一致且无冲突标记？"}
    Match -->|否| Conflict["保留快照，暂停覆盖"]
    Match -->|是| Send["提交快照或按任务编号查回执"]
    Send -->|网络错误| Retry["退避后重试原快照"]
    Send -->|返回版本| Verify["核对版本，再清理对应记录"]
```

[markChanged 与 drain](../src/modules/sync/sync-outbox.ts) 按账号保存待发标记，连续修改合并 650 毫秒。自动上传读取 [collectFundData(true)](../src/modules/sync/collect-fund-data.ts)，不发行情缓存。已有任务未完成时，新修改保留在下一批。一般失败的退避上限为 60 秒。

### F004 云端回执与版本判断

```mermaid
flowchart TD
    Route{"使用哪个写入路径？"}
    Route -->|无同步地址| RPC["直接调用 save_snapshot"]
    Route -->|API 且无有效任务编号| Post["提交预期版本和冻结快照"]
    Route -->|API 且有任务编号| Poll["按当前账号查询回执"]
    Post -->|排队中| Wait["202 等待确认，保留原快照"]
    Wait -->|有任务编号| Poll
    Wait -->|无有效编号| Post
    Poll -->|202| Wait
    Poll -->|404| Post
    RPC --> Version{"返回版本"}
    Post -->|200| Version
    Poll -->|200| Version
    Version -->|预期版本加一| OK["接受版本，清理已确认任务"]
    Version -->|零| Read{"回读版本和请求标识均匹配？"}
    Read -->|是| OK
    Read -->|不匹配| Conflict["版本冲突，等待人工选择"]
    Version -->|其他值| Fail["保留任务，退避重试"]
```

- [saveSnapshot 与 syncUserConfig](../src/modules/sync/supabase-client.ts) 先核对会话。返回零时回读云端，版本须为 `expected + 1` 且 `_syncMeta.deviceId` 与原快照一致，才能认定前次已经成功。回读失败则重试。旧账号或已重置的请求不能清理当前任务。
- [后台 API](../server/src/app.ts) 验证账号，[队列](../server/src/sync-queue.ts) 和 [saveJob](../server/src/sync-worker.ts) 负责提交与写库。等待回执时轮询间隔上限 15 秒。任务不存在或不属于当前账号均返回 404。其他请求错误走失败重试。
- **验证**　离线重载后应能继续同步。202 期间不能提前显示成功。两台设备同时修改时，不自动合并金额。见[客户端用例](../tests/sync-v210.test.ts)和[回执隔离用例](../server/tests/sync-v210.test.mjs)。

## 同步提示怎么处理

| 提示 | 先做什么 |
| --- | --- |
| 待同步、同步中、等待云端确认 | 等几秒，再看「上次同步」。持续不变时做[服务检查](DEPLOY.md#日常检查) |
| 离线待同步、同步失败 | 保留当前浏览器数据，联网后核对账号，再点一次「立即同步到云端」 |
| 版本冲突 | 停止两边同时编辑。先记下各自数据。拿不准就选「保留本机」，确认云端正确后再加载 |
| 本地存储异常、保存失败 | 先记下刚改的内容，暂时别刷新或关页。腾出空间后复核，别清除本站数据 |

## F005 市场成交额

```mermaid
flowchart TD
    Start["进入市场行情、手动刷新或盘中定时更新"] --> Fetch["并行获取腾讯与东财沪深分时"]
    Fetch --> Match{"至少一家能对齐两市交易分钟？"}
    Match -->|否| Quote{"同日同分钟快照有效？"}
    Quote -->|是| Only["仅展示累计额和时间"]
    Quote -->|否| Old["保留带延迟提示的旧记录或显示暂不可用"]
    Match -->|是| Check{"可比的两源数据是否冲突？"}
    Check -->|是| Warn["展示选定来源金额，暂停同期比较和预估"]
    Check -->|否| Compare["显示来源状态，按上个交易日同分钟比较，缺基准留空"]
    Compare --> Close{"有收盘终值？"}
    Close -->|是| Actual["展示全天实绩"]
    Close -->|否| History{"时间有效且至少两个完整样本？"}
    History -->|是| Estimate["同期占比中位数推算全天，虚线显示预估"]
    History -->|否| Skip["保留实测分时，隐藏预估"]
```

[面板](../src/components/market/market-turnover.vue)在页面失活时停止定时任务并忽略迟到结果。页面只保留当前内存记录，拒绝同日时间倒退。[loadTurnover 与 summarize](../src/modules/index/market-turnover.ts)负责来源选择和金额计算。参见[来源和边界](DATA_SOURCES.md#市场成交额)、[成功与失败用例](../tests/market-turnover.test.ts)。

## ETF 资金流与持仓估算

### F005 单只 ETF 查询

```mermaid
flowchart TD
    Click["展开 ETF 资金流"] --> Rank{"有可复用的东方财富榜单净额？"}
    Rank -->|是| Day["显示主力净额和原始时间"]
    Rank -->|否| Snap["查询延时快照"]
    Snap -->|有效| Day
    Snap -->|失败| Daily["查询日线，必要时并行请求备用节点与已配置的后台"]
    Daily -->|有效| Day
    Daily -->|失败| Cache{"有同日且未过期的记录？"}
    Cache -->|是| Stale["提示刷新失败并显示上次记录"]
    Cache -->|否| Explain["显示失败原因"]
    Click --> Trades["独立查询腾讯分时成交明细"]
    Trades -->|日期与分页连续| Net["区间主动买入减主动卖出"]
    Trades -->|不完整| NoNet["提示明细不足，不计算区间净额"]
```

[loadFlow](../src/views/sector-full.vue) 只复用当日带时间、获取不足 15 秒且未强制刷新的榜单记录，切换代码后忽略旧响应。[getEtfFlow](../src/modules/fund/services/stock-sdk.ts) 失败时可保留北京同日且不足 30 分钟的上次结果。[dailyFlow 与 getTradeWindow](../src/modules/fund/services/etf-flow.ts) 分别处理日线与区间明细。日线保留实际交易日，区间含起点、不含终点，排除中性成交。

**核对**　净额为零应保留，缺失时不能用成交额补齐。区间明细不参与全天主力排名。见[榜单用例](../tests/etf-rank.test.ts)、[单位与时间排查](TECHNICAL.md#资金流排查)。

## 其他数据从哪里来

- **持仓推算**　例如一只股票占基金的 20%，该股票上涨 2%，它贡献 0.4 个百分点。未取得行情的部分不放大权重。报价权重不足时不生成新的涨跌估算，只有每只股票都明确标记休市才显示休盘。
- **资讯**　以北京时间判断今天，区分秒和毫秒。rss2json 没有时区的发布时间按 UTC 换算。日期无效或明显晚于当前时间的记录不展示。
- **市场行情**　指数、股票、行业、资讯各自刷新。ETF 涨跌榜优先用新浪，失败时尝试东方财富。资金榜按主力净流入排序。成交额不能替代净流入。
- **基金详情**　补充行情按基金代码和净值日期核对，只供对照，不改持仓。置顶只影响顺序。
- **更新公告**　从 GitHub 读取 `meliauk/real-time-valuation` 的 `master` 最新提交。缓存 15 分钟，关闭时记住提交编号。超时跳过，不上传持仓。提交时间和上线时间可能不同。

开发人员可继续查看[代码入口](TECHNICAL.md)与[后台接口](../server/README.md)。
