import { SUPABASE_CONFIG as cfg } from '@/config/constants'
import type { CloudSession } from '@/modules/auth/auth-types'
import { SESSION_KEY, pageOwner, scopedKey } from '@/shared/cache/local-storage-io'

function session(): CloudSession | null {
  try {
    const value = JSON.parse(sessionStorage.getItem(SESSION_KEY) || 'null')
    return pageOwner && value?.id === pageOwner ? value : null
  } catch {
    return null
  }
}

export const currentEmail = () => session()?.email ?? null

async function request(path: string, body?: unknown, token?: string) {
  if (!cfg.key.startsWith('sb_publishable_') || !cfg.url.startsWith('https://') || new URL(cfg.url).origin !== cfg.url) {
    throw Error('未配置云同步')
  }
  const res = await fetch(cfg.url + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { apikey: cfg.key, 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    body: JSON.stringify(body), redirect: 'error', signal: AbortSignal.timeout(10000),
  })
  if (!res.ok) throw Error('请求失败，请检查登录状态和网络')
  return res.status === 204 ? null : res.json()
}

function storeSession(data: any) {
  const value: CloudSession = {
    id: data.user.id, email: data.user.email, access: data.access_token,
    refresh: data.refresh_token, expires: Date.now() + data.expires_in * 1000,
  }
  if (!value.id || !value.email || !value.access || !value.refresh || !Number.isFinite(value.expires)) throw Error()
  sessionStorage.setItem(SESSION_KEY, JSON.stringify(value))
  return value.access
}

export async function authenticate(email: string, password: string, register: boolean) {
  try {
    const data = await request('/auth/v1/' + (register ? 'signup' : 'token?grant_type=password'), { email: email.trim(), password })
    if (register && !data.access_token) return { ok: true, confirmEmail: true }
    storeSession(data)
    sessionStorage.removeItem('fund:asked')
    return { ok: true }
  } catch {
    return { ok: false, error: !cfg.key ? '未配置云同步' : register ? '注册失败，请检查邮箱、密码要求或稍后重试' : '登录失败，请检查邮箱、密码和邮件确认状态' }
  }
}

let refreshing: Promise<string> | undefined
async function tokenFor(email: string) {
  const s = session()
  if (!s || s.email !== email) throw Error()
  if (s.expires > Date.now() + 60000) return s.access
  refreshing ??= request('/auth/v1/token?grant_type=refresh_token', { refresh_token: s.refresh })
    .then(data => {
      if (session()?.refresh !== s.refresh || data.user.id !== s.id) throw Error()
      return storeSession(data)
    }).finally(() => { refreshing = undefined })
  return refreshing
}

export async function signOut() {
  const s = session()
  sessionStorage.removeItem(SESSION_KEY)
  sessionStorage.removeItem('fund:asked')
  if (s) await request('/auth/v1/logout?scope=local', {}, s.access).catch(() => null)
}

const revisionKey = scopedKey('snapshot-version')
const conflictKey = scopedKey('snapshot-conflict')
// 同浏览器的旧标签页不能借用新标签页刚取得的版本号。
let pageVersion = pageOwner ? Number(localStorage.getItem(revisionKey) ?? 0) : 0
export function acceptVersion(version: number) {
  localStorage.setItem(revisionKey, String(version))
  pageVersion = version
  localStorage.removeItem(conflictKey)
}

export async function loadUserConfig(email: string) {
  try {
    const token = await tokenFor(email)
    const rows = await request('/rest/v1/account_snapshots?select=owner_id,version,data', undefined, token)
    if (session()?.access !== token || !Array.isArray(rows) || rows.length > 1) throw Error()
    if (!rows.length) return { ok: true, data: null, version: 0 }
    const row = rows[0]
    if (row.owner_id !== pageOwner || !Number.isSafeInteger(row.version) || row.version <= 0 || !row.data) throw Error()
    return { ok: true, data: row.data as Record<string, unknown>, version: row.version as number }
  } catch {
    return { ok: false, error: '无法读取云端，请检查网络或重新登录' }
  }
}

interface SyncResult {
  ok: boolean
  created?: boolean
  conflict?: boolean
  error?: string
}

export async function syncUserConfig(email: string, data: unknown): Promise<SyncResult> {
  const conflict = { ok: false, conflict: true, error: '其他设备已更新，已暂停上传并保留本机数据。请手动同步选择是否加载云端。' }
  try {
    if (localStorage.getItem(conflictKey)) return conflict
    const expected = pageVersion
    const token = await tokenFor(email)
    const version = await request('/rest/v1/rpc/save_snapshot', { expected, payload: data }, token)
    if (session()?.access !== token) throw Error()
    if (version === 0) {
      localStorage.setItem(conflictKey, '1')
      return conflict
    }
    if (version !== expected + 1) throw Error()
    acceptVersion(version)
    return { ok: true, created: expected === 0 }
  } catch {
    return { ok: false, error: '上传失败，请检查网络或重新登录' }
  }
}
