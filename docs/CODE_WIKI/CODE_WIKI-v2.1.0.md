# v2.1.0 代码索引

| 入口 | 职责 |
| --- | --- |
| src/modules/fund/fund-store.ts、src/modules/holding/holding-store.ts | 落盘后调用 markChanged |
| src/modules/sync/sync-outbox.ts | 记录变更、冻结上传快照、重试、确认 |
| src/modules/sync/supabase-client.ts | 刷新会话、提交预期版本、识别冲突 |
| server/src/app.ts、server/src/sync-auth.ts | 注册 POST /api/v1/sync，通过 Supabase 获取用户身份 |
| server/src/sync-queue.ts、server/src/sync-worker.ts | 通过 Redis 领取到期任务，调用受限数据库函数 |
| src/modules/fund/valuation/nav-api.ts | 合并查询，按代码校验返回值 |
| src/components/fund-list/fund-list.vue | 按滚动位置扩大渲染范围 |

## 联调配置

前后端需指向同一 Supabase 项目。在隔离测试项目确认 user-sync.sql 已生效后审核 user-sync-queue.sql。服务端使用 DATA_MODE=supabase、SYNC_ENABLED=true、REDIS_ENABLED=true，配置服务端密钥与 Redis 连接。前端 VITE_SYNC_API_URL 只填写可信的 API 源地址，不含路径。未配置该地址时沿用浏览器直连 save_snapshot。服务端密钥不得写入前端。
