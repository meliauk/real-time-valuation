import { createHash } from 'node:crypto'
import type { FastifyInstance } from 'fastify'
import type { Redis } from 'ioredis'
import type { Config } from './config.js'
import { verifiedAccount } from './sync-auth.js'

const pageSize = 20
const windowMs = 120_000

// 仅授权本项目的指定已验证邮箱，其他 Supabase 项目不继承权限。
const ownerDigest = '5ab736add459ad823d209309bbd1c8e50d5ffab8fcff0dec70031173831b72e0'

function mask(email: unknown) {
  if (typeof email !== 'string') return '无邮箱'
  const at = email.lastIndexOf('@')
  if (at <= 0) return '无邮箱'
  return email.slice(0, at > 4 ? 2 : 1) + '***' + email.slice(at)
}

interface User {
  id: string
  email?: string
  created_at?: string
  last_sign_in_at?: string
}

async function onlineStatus(redis: Redis | undefined, key: string, users: User[]) {
  if (redis?.status !== 'ready') return null
  const cutoff = Date.now() - windowMs
  const query = redis.multi().zcount(key, '(' + cutoff, '+inf')
  for (const user of users) query.zscore(key, user.id)
  const rows = await query.exec()
  if (!rows || rows.some(([err]) => err) || typeof rows[0]?.[1] !== 'number') return null
  return { count: rows[0][1], flags: rows.slice(1).map(([, score]) => Number(score) > cutoff) }
}

export function registerUsers(app: FastifyInstance, cfg: Config, namespace: string, redis?: Redis, digest = ownerDigest) {
  function canList(email: string | null) {
    return cfg.url === 'https://mkrwnqvpdhnlixbtbikk.supabase.co' && !!email &&
      createHash('sha256').update(email).digest('hex') === digest
  }
  const key = 'jgb:presence:' + namespace
  app.post('/api/v1/presence', async (req, reply) => {
    reply.header('Cache-Control', 'no-store')
    const user = await verifiedAccount(cfg, req.headers.authorization)
    if (!user) return reply.code(401).send()
    const now = Date.now()
    if (redis?.status === 'ready') {
      await redis.multi().zremrangebyscore(key, '-inf', now - windowMs)
        .zadd(key, now, user.id).expire(key, windowMs / 1000).exec().catch(() => null)
    }
    return { canListUsers: canList(user.confirmedEmail) }
  })

  app.get<{ Querystring: { page?: string } }>('/api/v1/admin/users', {
    config: { rateLimit: { max: 30, timeWindow: '1 minute' } },
  }, async (req, reply) => {
    reply.header('Cache-Control', 'no-store')
    const admin = await verifiedAccount(cfg, req.headers.authorization)
    if (!admin) return reply.code(401).send()
    if (!canList(admin.confirmedEmail)) return reply.code(403).send()
    const page = req.query.page ?? '1'
    if (typeof page !== 'string' || !/^[1-9]\d{0,6}$/.test(page)) return reply.code(400).send()
    const response = await fetch(cfg.url + '/auth/v1/admin/users?page=' + page + '&per_page=' + pageSize, {
      headers: { apikey: cfg.key }, redirect: 'error', signal: AbortSignal.timeout(5000),
    })
    if (!response.ok) return reply.code(502).send()
    const { users } = await response.json() as { users: User[] }
    const count = response.headers.get('x-total-count')
    if (!Array.isArray(users) || users.length > pageSize || !count || !/^\d+$/.test(count)) {
      return reply.code(502).send()
    }
    const status = await onlineStatus(redis, key, users).catch(() => null)
    return {
      total: Number(count), online: status?.count ?? null, page: Number(page), pageSize,
      users: users.map((user, index) => ({
        email: mask(user.email), createdAt: user.created_at ?? null,
        lastLogin: user.last_sign_in_at ?? null, online: status?.flags[index] ?? null,
      })),
    }
  })
}
