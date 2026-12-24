import type { Config } from './config.js'

export async function verifiedAccount(cfg: Config, authorization?: string) {
  if (!authorization || !/^Bearer [\w.-]+$/.test(authorization)) return
  const response = await fetch(cfg.url + '/auth/v1/user', {
    headers: { apikey: cfg.key, authorization }, redirect: 'error', signal: AbortSignal.timeout(4000),
  })
  if (!response.ok) return
  const { id, email, email_confirmed_at } = await response.json() as {
    id?: string; email?: string; email_confirmed_at?: string
  }
  if (typeof id !== 'string' || !/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id)) return
  return { id, confirmedEmail: email_confirmed_at && typeof email === 'string' ? email.toLowerCase() : null }
}

export async function verifiedOwner(cfg: Config, authorization?: string) {
  return (await verifiedAccount(cfg, authorization))?.id
}
