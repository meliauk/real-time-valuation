import test from 'node:test'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import Fastify from 'fastify'
import { registerUsers } from '../dist/admin-users.js'

const cfg = { url: 'https://mkrwnqvpdhnlixbtbikk.supabase.co', key: 'mock' }
const id = '12345678-0000-0000-0000-000000000000'
const owner = 'admin@example.invalid'
function setup(t, redis, url = cfg.url) {
  const app = Fastify()
  registerUsers(app, { ...cfg, url }, 'demo', redis, createHash('sha256').update(owner).digest('hex'))
  t.after(() => app.close())
  const requests = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const token = init.headers.authorization
    if (url.endsWith('/auth/v1/user')) {
      if (token === 'Bearer expired') return new Response(null, { status: 401 })
      return Response.json({ id, email: token === 'Bearer other' ? 'other@example.com' : owner,
        email_confirmed_at: token === 'Bearer unverified' ? null : '2026-01-01',
        user_metadata: { email: owner } })
    }
    requests.push(url)
    assert.equal(init.headers.apikey, 'mock')
    return Response.json({ users: [{ id, email: 'test-user@example.com', phone: 'secret',
      user_metadata: { private: true }, created_at: '2026-01-01' }, { id: 'another', phone: 'private' }] }, { headers: { 'x-total-count': '47' } })
  })
  const send = (token, page = '1') => app.inject({
    url: '/api/v1/admin/users?page=' + page,
    headers: token ? { authorization: 'Bearer ' + token } : {},
  })
  return { app, requests, send }
}

test('游客、过期、其他账号和未验证邮箱不可列用户，不接受伪造元数据', async t => {
  const { requests, send } = setup(t)
  for (const token of ['', 'expired', 'other', 'unverified']) {
    const res = await send(token)
    assert.equal(res.statusCode, !token || token === 'expired' ? 401 : 403)
    assert.equal(res.headers['cache-control'], 'no-store')
  }
  assert.equal((await send('owner','0')).statusCode, 400)
  assert.equal(requests.length, 0)
})

test('管理员读取完整邮箱，未提供邮箱时保留占位并过滤额外字段，未启用 Redis 时状态未知', async t => {
  const { send, requests } = setup(t)
  const res = await send('owner', '2')
  assert.equal(res.headers['cache-control'], 'no-store')
  assert.match(requests[0], /page=2&per_page=20$/)
  assert.deepEqual(res.json(), { total: 47, online: null, page: 2, pageSize: 20,
    users: [{ email: 'test-user@example.com', createdAt: '2026-01-01', lastLogin: null, online: null },
      { email: '无邮箱', createdAt: null, lastLogin: null, online: null }] })
})

test('同账号多端只算一次，过期自动离线，Redis 故障不误报零人', async t => {
  const members = new Map()
  let broken = false
  const redis = {
    status: 'ready',
    multi() {
      const result = []
      return {
        zadd(key, now, member) { members.set(member, now); return this },
        zremrangebyscore() { return this },
        expire(key, seconds) { assert.equal(seconds,120); return this },
        zcount(key, min) { result.push([null,[...members.values()].filter(x => x > Number(min.slice(1))).length]); return this },
        zscore(key, member) { result.push([null,members.get(member)]); return this },
        async exec() { if (broken) throw Error(); return result },
      }
    },
  }
  const { app, send } = setup(t,redis)
  for (let i = 0; i < 2; i++) {
    const res = await app.inject({ method:'POST', url:'/api/v1/presence', headers:{ authorization:'Bearer owner' } })
    assert.equal(res.json().canListUsers,true)
  }
  assert.equal((await send('owner')).json().online,1)
  assert.equal((await send('owner')).json().users[0].online,true)
  members.set(id,Date.now() - 120000)
  assert.equal((await send('owner')).json().online,0)
  assert.equal((await send('owner')).json().users[0].online,false)
  broken = true
  assert.equal((await send('owner')).json().online,null)
})

test('其他项目使用相同邮箱仍然不可访问；心跳拒绝游客', async t => {
  const { app, send, requests } = setup(t, undefined, 'https://other.example.invalid')
  assert.equal((await send('owner')).statusCode, 403)
  assert.equal((await app.inject({ method: 'POST', url: '/api/v1/presence' })).statusCode, 401)
  assert.equal(requests.length, 0)
})
