import type { Redis } from 'ioredis'
import { createHash } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'

export type Job = { account: string; expected: number; payload: Record<string, unknown> }

export function queue(redis: Redis, namespace: string) {
  const key = 'jgb:sync:v1:' + namespace
  const jobs = key + ':jobs'
  const due = key + ':due'
  const attempts = key + ':attempts'
  function ticket(job: Job) {
    return createHash('sha256').update(JSON.stringify(job)).digest('hex')
  }

  async function status(account: string, id: string) {
    const version = await redis.get(key + ':receipt:' + account + ':' + id)
    if (version !== null) return Number(version)
    const raw = await redis.hget(jobs, id)
    if (raw && JSON.parse(raw).account === account) return 'pending'
    // 任务可能在两次读取之间完成。
    const completed = await redis.get(key + ':receipt:' + account + ':' + id)
    return completed === null ? undefined : Number(completed)
  }

  async function submit(job: Job) {
    const raw = JSON.stringify(job)
    const id = ticket(job)
    const done = key + ':done:' + id
    await redis.eval(`
      if redis.call('exists', KEYS[3]) == 0 then
        if redis.call('hlen', KEYS[1]) >= 2000 then return redis.error_reply('queue full') end
        redis.call('hsetnx', KEYS[1], ARGV[1], ARGV[2])
        redis.call('zadd', KEYS[2], 'NX', ARGV[3], ARGV[1])
      end
      return 1`, 3, jobs, due, done, id, raw, Date.now())
    for (let i = 0; i < 3; i++) {
      await sleep(250)
      const value = await redis.get(done)
      if (value !== null) return Number(value)
    }
  }

  async function consume(save: (job: Job) => Promise<number>) {
    const now = Date.now()
    const claim = await redis.eval(`
      local id = redis.call('zrangebyscore', KEYS[1], '-inf', ARGV[1], 'LIMIT', 0, 1)[1]
      if not id then return nil end
      redis.call('zadd', KEYS[1], ARGV[2], id)
      return {id, redis.call('hget', KEYS[2], id)}`, 2, due, jobs, now, now + 30000) as [string,string] | null
    if (!claim) return false
    const [id, raw] = claim
    let version: number
    const job: Job = JSON.parse(raw)
    try {
      version = await save(job)
    } catch {
      const n = await redis.hincrby(attempts, id, 1)
      await redis.zadd(due, 'XX', Date.now() + Math.min(300000, 1000 * 2 ** Math.min(n, 9)), id)
      throw Error('Snapshot retry scheduled')
    }
    const result = await redis.multi().set(key + ':done:' + id, version, 'EX', 86400)
      .set(key + ':receipt:' + job.account + ':' + id, version, 'EX', 86400)
      .zrem(due, id).hdel(jobs, id).hdel(attempts, id).exec()
    if (!result || result.some(([error]) => error)) throw Error('Queue acknowledgement failed')
    return true
  }
  async function counts() {
    const [pending, retrying] = await Promise.all([redis.zcard(due), redis.hlen(attempts)])
    return { pending, retrying }
  }
  return { submit, consume, counts, ticket, status }
}
