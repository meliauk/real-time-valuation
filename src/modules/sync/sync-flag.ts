import { STORAGE_KEYS } from '@/config/constants'
import { loadJSON, saveJSON, removeKey } from '@/shared/cache/local-storage-io'

export function hasSyncAsked(userName: string) {
  return sessionStorage.getItem('fund:asked') === userName
}

export function markSyncAsked(userName: string) {
  sessionStorage.setItem('fund:asked', userName)
}

// ===== 每日自动同步标记与上次同步时间 =====

/** 上海时区格式化器：日期用 en-CA（天然 YYYY-MM-DD），小时用 h23 避免 24 点歧义 */
const SH_DATE_FMT = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' })
const SH_HOUR_FMT = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Shanghai', hour: 'numeric', hourCycle: 'h23' })

/**
 * 获取 Asia/Shanghai 的当前日期（YYYY-MM-DD）。
 * 统一用上海时区而非设备本地时区，保证「每天 17:00」语义在跨时区设备上也成立。
 * @returns 形如 '2026-11-04' 的日期字符串
 */
export function shanghaiToday(): string {
  return SH_DATE_FMT.format(new Date())
}

/**
 * 获取 Asia/Shanghai 的当前小时（0-23）。
 * @returns 0~23 的整数小时
 */
export function shanghaiNowHour(): number {
  return Number(SH_HOUR_FMT.format(new Date()))
}

/** 每日同步标记映射：userName → 上海时区日期 'YYYY-MM-DD' */
type SyncDailyMap = Record<string, string>
/** 上次同步时间映射：userName → ISO 时间字符串 */
type SyncLastAtMap = Record<string, string>

/**
 * 该用户名在今天（Asia/Shanghai）是否已完成过同步。
 * @param userName 云端登录用户名
 * @returns true=今日已同步，false=今日未同步
 */
export function hasDailySyncedToday(userName: string): boolean {
  const map = loadJSON<SyncDailyMap>(STORAGE_KEYS.SYNC_DAILY_MAP, {})
  return map[userName] === shanghaiToday()
}

/**
 * 标记该用户名今天已完成同步（写上海时区日期）。
 * 自动补推与手动同步成功后均调用，保证同一天只自动上传一次。
 * @param userName 云端登录用户名
 */
export function markDailySyncedToday(userName: string): void {
  const map = loadJSON<SyncDailyMap>(STORAGE_KEYS.SYNC_DAILY_MAP, {})
  map[userName] = shanghaiToday()
  saveJSON(STORAGE_KEYS.SYNC_DAILY_MAP, map)
}

/**
 * 读取该用户名上次同步时间。
 * @param userName 云端登录用户名
 * @returns ISO 时间字符串；无记录返回 null
 */
export function getLastSyncAt(userName: string): string | null {
  if (!userName) return null
  const map = loadJSON<SyncLastAtMap>(STORAGE_KEYS.SYNC_LAST_AT, {})
  return map[userName] ?? null
}

/**
 * 记录该用户名本次同步时间（供设置页展示）。
 * @param userName 云端登录用户名
 */
export function markLastSyncAt(userName: string): void {
  const map = loadJSON<SyncLastAtMap>(STORAGE_KEYS.SYNC_LAST_AT, {})
  map[userName] = new Date().toISOString()
  saveJSON(STORAGE_KEYS.SYNC_LAST_AT, map)
}

/**
 * 清空每日同步标记与上次同步时间。
 * @param userName 传则只清该用户；不传则清整表（登出时调用）
 */
export function clearSyncDaily(userName?: string): void {
  if (!userName) {
    removeKey(STORAGE_KEYS.SYNC_DAILY_MAP)
    removeKey(STORAGE_KEYS.SYNC_LAST_AT)
    return
  }
  const daily = loadJSON<SyncDailyMap>(STORAGE_KEYS.SYNC_DAILY_MAP, {})
  delete daily[userName]
  saveJSON(STORAGE_KEYS.SYNC_DAILY_MAP, daily)
  const lastAt = loadJSON<SyncLastAtMap>(STORAGE_KEYS.SYNC_LAST_AT, {})
  delete lastAt[userName]
  saveJSON(STORAGE_KEYS.SYNC_LAST_AT, lastAt)
}
