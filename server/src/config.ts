export function config(env: NodeJS.ProcessEnv) {
  function integer(key: string, fallback: number, min = 1, max = 65535) {
    const n = Number(env[key] ?? fallback)
    if (!Number.isInteger(n) || n < min || n > max) throw Error('Invalid ' + key)
    return n
  }
  if (env.NODE_ENV && !['development','test','production'].includes(env.NODE_ENV)) throw Error('Invalid NODE_ENV')
  const production = env.NODE_ENV === 'production'
  const mode = env.DATA_MODE ?? (production ? 'disabled' : 'mock')
  if (!['mock','supabase','disabled'].includes(mode) || (production && mode === 'mock')) {
    throw Error('Invalid DATA_MODE for this environment')
  }
  const origin = env.FRONTEND_ORIGIN ?? (production ? 'https://fund.v0710.top' : 'http://127.0.0.1:18595')
  if (new URL(origin).origin !== origin || (production && !origin.startsWith('https://'))) throw Error('Invalid FRONTEND_ORIGIN')
  const url = env.SUPABASE_URL ?? ''
  const key = env.SUPABASE_KEY ?? ''
  if (mode === 'supabase' && (!key.startsWith('sb_secret_') || !url.startsWith('https://') || new URL(url).origin !== url)) {
    throw Error('Expected Supabase HTTPS origin and server secret key')
  }
  if (env.REDIS_ENABLED !== undefined && !['true','false'].includes(env.REDIS_ENABLED)) throw Error('Invalid REDIS_ENABLED')
  if (env.SYNC_ENABLED !== undefined && !['true','false'].includes(env.SYNC_ENABLED)) throw Error('Invalid SYNC_ENABLED')
  const productionSync = production && mode === 'supabase'
  const sync = env.SYNC_ENABLED === undefined ? productionSync : env.SYNC_ENABLED === 'true'
  const redis = env.REDIS_ENABLED === undefined ? productionSync && sync : env.REDIS_ENABLED === 'true'
  if (production && redis && !env.REDIS_PASSWORD) throw Error('Missing REDIS_PASSWORD')
  // Redis 主机地址：默认本机回环，跨服务器部署时填对端地址
  const redisHost = env.REDIS_HOST ?? '127.0.0.1'
  if (!/^[A-Za-z0-9.:-]{1,253}$/.test(redisHost)) throw Error('Invalid REDIS_HOST')
  const hot = [...new Set((env.HOT_FUNDS || '').split(',').map(s => s.trim()).filter(Boolean))]
  if (hot.length > 100 || hot.some(c => !/^\d{6}$/.test(c))) throw Error('Invalid HOT_FUNDS')
  if (sync && mode !== 'supabase') throw Error('Sync requires Supabase mode')
  const signalUrl = env.ESTIMATE_URL || ''
  if (signalUrl) {
    const endpoint = new URL(signalUrl)
    if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password || !hot.length || mode !== 'supabase') {
      throw Error('Expected HTTPS estimate feed, Supabase mode and HOT_FUNDS')
    }
  }
  const codes = (value = '') => [...new Set(value.split(',').map(x => x.trim()).filter(Boolean))]
  const checked = codes(env.NAV_CHECK_CODES)
  const radarCodes = codes(env.STOCK_RADAR_CODES)
  if (radarCodes.length > 50 || radarCodes.some(c => !/^(60[0135]|68[89]|00[0123]|30[01]|92\d|[48]\d\d)\d{3}$/.test(c))) {
    throw Error('Invalid STOCK_RADAR_CODES')
  }
  const privateCodes = codes(env.PRIVATE_NAV_CODES)
  if (privateCodes.length && (mode!=='supabase' || checked.length || env.COLLECT_ENABLED==='true'
    || privateCodes.length>20 || privateCodes.some(c=>!/^\d{6}$/.test(c)))) throw Error('Invalid private comparison configuration')
  const delayed = codes(env.NAV_DELAYED_CODES)
  const admins = codes(env.QUALITY_ADMINS)
  const secondary = env.NAV_VERIFY_URL || ''
  const official = env.NAV_MANAGER_URL || ''
  const webhook = env.QUALITY_WEBHOOK || ''
  if (checked.some(c => !hot.includes(c)) || delayed.some(c => !checked.includes(c))
    || (checked.length && mode !== 'supabase')) throw Error('Invalid NAV_CHECK_CODES')
  for (const endpoint of [secondary, official, webhook].filter(Boolean)) {
    const u = new URL(endpoint)
    if (u.protocol !== 'https:' || u.username || u.password) throw Error('Expected HTTPS quality endpoint')
  }
  if (checked.length && env.COLLECT_ENABLED === 'true') {
    if (!env.COLLECT_URL || !secondary) throw Error('Missing NAV sources')
    const hosts = [env.COLLECT_URL, secondary, ...(official ? [official] : [])].map(u => new URL(u!).hostname)
    if (new Set(hosts).size !== hosts.length) throw Error('Independent NAV origins required')
  }
  return {
    radarCodes, radarMs: integer('STOCK_RADAR_SECONDS', 120, 60, 300) * 1000,
    privateCodes,
    privateMs: integer('PRIVATE_NAV_SECONDS',1800,900,86400)*1000,
    closedDays: codes(env.PRIVATE_NAV_CLOSED),
    checked, delayed, admins, secondary, official, webhook,
    verifyToken: env.NAV_VERIFY_TOKEN, managerToken: env.NAV_MANAGER_TOKEN,
    dueHour: integer('NAV_DUE_HOUR', 23, 0, 23),
    precision: integer('NAV_PRECISION', 4, 1, 12),
    slowMs: integer('QUALITY_SLOW_MS', 3000),
    collectConcurrency: integer('COLLECT_CONCURRENCY', 1, 1, 5),
    signalUrl, signalToken: env.ESTIMATE_TOKEN, signalMs: integer('ESTIMATE_SECONDS', 15, 3, 300) * 1000,
    sync, production, mode, origin, url, key, hot, redis,
    port: integer('API_PORT', 3000), redisPort: integer('REDIS_PORT', 6379), redisHost,
    password: env.REDIS_PASSWORD, interval: integer('REFRESH_SECONDS', 120, 60, 86400) * 1000,
  }
}
export type Config = ReturnType<typeof config>
