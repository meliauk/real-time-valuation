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

/** Supabase 返回的错误，保留 HTTP 状态与业务错误码，供上层映射中文提示 */
class ApiError extends Error {
  constructor(readonly status: number, readonly errorCode: string, message: string) {
    super(message)
  }
}

async function request(path: string, body?: unknown, token?: string) {
  if (!cfg.key.startsWith('sb_publishable_') || !cfg.url.startsWith('https://') || new URL(cfg.url).origin !== cfg.url) {
    throw Error('未配置云同步')
  }
  const res = await fetch(cfg.url + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { apikey: cfg.key, 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    body: JSON.stringify(body), redirect: 'error', signal: AbortSignal.timeout(10000),
  })
  if (!res.ok) {
    // 读取响应体保留 error_code 与 msg，避免所有失败都退化成同一句提示
    const detail = await res.json().catch(() => null) as { error_code?: string; msg?: string } | null
    throw new ApiError(res.status, detail?.error_code ?? '', detail?.msg ?? '')
  }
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
  } catch (e) {
    return { ok: false, error: authMessage(e, register) }
  }
}

/** 找回密码：请求 Supabase 向该邮箱发送重置邮件 */
export async function sendRecovery(email: string): Promise<{ ok: boolean; error?: string }> {
  try {
    await request('/auth/v1/recover', { email: email.trim() })
    return { ok: true }
  } catch (e) {
    return { ok: false, error: authMessage(e, false) }
  }
}

/** 把认证接口错误码映射成可读中文，未命中时回落到通用提示 */
function authMessage(e: unknown, register: boolean): string {
  if (!cfg.key) return '未配置云同步'
  const err = e instanceof ApiError ? e : null
  switch (err?.errorCode) {
    case 'user_already_exists': return '该邮箱已注册，请直接登录'
    case 'weak_password': return '密码强度不足，请至少设置 6 位'
    case 'invalid_credentials': return '邮箱或密码不正确'
    case 'email_not_confirmed': return '邮箱尚未验证，请先完成邮件确认'
    case 'validation_failed': return '邮箱格式不正确，请检查后重试'
    case 'over_email_send_rate_limit':
    case 'over_request_rate_limit': return '操作过于频繁，请稍后再试'
    default: break
  }
  if (!err) return '网络异常，请稍后重试'
  return err.message || (register ? '注册失败，请检查邮箱和密码要求' : '登录失败，请检查邮箱和密码')
}

let refreshing: Promise<string> | undefined
export async function tokenFor(email: string) {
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
  if (typeof window !== 'undefined') window.dispatchEvent(new Event('fund:logout'))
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
  pending?: boolean
  ticket?: string
  conflict?: boolean
  error?: string
}

export const currentRevision = () => pageVersion

export function accountApiOrigin() {
  const origin = String(import.meta.env.VITE_SYNC_API_URL ?? (import.meta.env.PROD ? 'https://fund-api.v0710.top' : '')).replace(/\/$/, '')
  if (!origin) return ''
  const url = new URL(origin)
  if (url.origin !== origin || (url.protocol !== 'https:' && url.hostname !== '127.0.0.1')) throw Error()
  return origin
}

async function saveSnapshot(expected: number, payload: unknown, token: string, ticket?: string) {
  const origin = accountApiOrigin()
  if (!origin) return request('/rest/v1/rpc/save_snapshot', { expected, payload }, token)
  if (ticket && /^[a-f0-9]{64}$/.test(ticket)) {
    const receipt = await fetch(origin + '/api/v1/sync/' + ticket, {
      method: 'GET', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(5000),
      headers: { Authorization: 'Bearer ' + token },
    })
    if (receipt.status === 202) return { pending: true, ticket }
    if (receipt.status === 200) return (await receipt.json()).version
    if (receipt.status !== 404) throw Error()
  }
  const response = await fetch(origin + '/api/v1/sync', {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000),
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ expected, payload }),
  })
  if (response.status === 202) {
    const id = (await response.json().catch(() => null))?.ticket
    return { pending: true, ticket: typeof id === 'string' && /^[a-f0-9]{64}$/.test(id) ? id : undefined }
  }
  if (response.status !== 200) throw Error()
  return (await response.json()).version
}

export async function syncUserConfig(email: string, data: unknown, expected = pageVersion, ticket?: string): Promise<SyncResult> {
  const conflict = { ok: false, conflict: true, error: '其他设备已更新，已暂停上传并保留本机数据。请手动同步选择是否加载云端。' }
  try {
    if (localStorage.getItem(conflictKey)) return conflict
    if (expected !== pageVersion) return conflict
    const token = await tokenFor(email)
    const version = await saveSnapshot(expected, data, token, ticket)
    if (session()?.access !== token) throw Error()
    if (version?.pending === true) return { ok: false, pending: true, ticket: version.ticket }
    const requestId = (data as { _syncMeta?: { deviceId?: string } })?._syncMeta?.deviceId
    if (version === 0 && requestId) {
      const remote = await loadUserConfig(email)
      if (!remote.ok) throw Error()
      const saved = remote.data?._syncMeta as { deviceId?: string } | undefined
      if (remote.version === expected + 1 && saved?.deviceId === requestId) {
        acceptVersion(remote.version)
        return { ok: true }
      }
    }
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
