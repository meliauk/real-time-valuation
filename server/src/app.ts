import { Readable } from 'node:stream'
import { signalFeed } from './signals.js'
import { createEtfFlow } from './etf-flow.js'
import { registerRadar } from './stock-radar.js'
import { registerUsers } from './admin-users.js'
import { verifiedOwner } from './sync-auth.js'
import { queue } from './sync-queue.js'
import { saveJob, startWorker } from './sync-worker.js'
import Fastify from 'fastify'
import cors from '@fastify/cors'
import rateLimit from '@fastify/rate-limit'
import { createHash } from 'node:crypto'
import { config, type Config } from './config.js'
import { createProvider } from './provider.js'
import { FundData, connectRedis, qualityRoutes } from './data.js'

export function buildApp(cfg: Config = config(process.env), provider = createProvider(cfg)) {
  const app = Fastify({ ajv: { customOptions: { coerceTypes: false } }, bodyLimit: 8192, trustProxy: '127.0.0.1', logger: cfg.production })
  app.register(cors, { origin: cfg.origin, methods: ['GET', 'POST'] })
  app.register(rateLimit, { max: 120, timeWindow: '1 minute' })
  const redis = connectRedis(cfg)
  const namespace = createHash('sha256').update(cfg.url).digest('hex').slice(0, 12)
  const tasks = cfg.sync && redis ? queue(redis, namespace) : undefined
  let worker: ReturnType<typeof startWorker> | undefined
  const funds = new FundData(provider, 'jgb:v1:' + provider.name + ':' + namespace, redis)
  const code = { type: 'string', pattern: '^[0-9]{6}$' }
  const mode = cfg.mode
  app.setErrorHandler((err: Error & { statusCode?: number }, _, reply) => {
    const status = err.statusCode ?? 500
    reply.code(status).send({ error: status === 429 ? 'RATE_LIMIT' : status >= 500 ? 'INTERNAL' : 'INVALID_REQUEST' })
  })
  app.setNotFoundHandler((_, reply) => reply.code(404).send({ error: 'NOT_FOUND' }))
  app.get('/health', async (_, reply) => {
    reply.header('Cache-Control', 'no-store')
    const counts = tasks && redis?.status === 'ready'
      ? await tasks.counts().catch(() => null) : null
    return {
      status: 'alive', mode, redis: redis?.status ?? 'off', stats: funds.stats,
      sync: {
        enabled: cfg.sync, queueEnabled: Boolean(tasks),
        workerRunning: Boolean(counts && worker?.running()),
        pending: counts?.pending ?? null, retrying: counts?.retrying ?? null,
      },
    }
  })
  // 先安装限流插件，再在子作用域注册所有数据路由。
  app.register(async routes => {
    qualityRoutes(routes,cfg,namespace,redis)
    if (cfg.mode === 'supabase') registerUsers(routes, cfg, namespace, redis)
    if (cfg.radarCodes.length) registerRadar(routes, cfg)
    if (cfg.sync) routes.post<{ Body: { expected: number; payload: Record<string, unknown> } }>('/api/v1/sync', {
      bodyLimit: 512 * 1024,
      schema: { body: { type: 'object', required: ['expected', 'payload'], properties: {
        expected: { type: 'integer', minimum: 0, maximum: Number.MAX_SAFE_INTEGER - 1 },
        payload: { type: 'object', minProperties: 1 },
      } } },
    }, async (req, reply) => {
      reply.header('Cache-Control', 'no-store')
      const account = await verifiedOwner(cfg, req.headers.authorization)
      if (!account) return reply.code(401).send({ error: 'AUTH_REQUIRED' })
      const job = { account, expected: req.body.expected, payload: req.body.payload }
      if (tasks && redis?.status === 'ready') {
        try {
          const version = await tasks.submit(job)
          if (version === undefined) return reply.code(202).send({ pending: true, ticket: tasks.ticket(job) })
          return { version }
        } catch {
          app.log.warn('Queue unavailable, using idempotent RPC')
        }
      }
      return { version: await saveJob(cfg, job) }
    })
    if (cfg.sync) routes.get<{ Params: { ticket: string } }>('/api/v1/sync/:ticket', {
      schema: { params: { type: 'object', required: ['ticket'], properties: {
        ticket: { type: 'string', pattern: '^[a-f0-9]{64}$' },
      } } },
    }, async (req, reply) => {
      reply.header('Cache-Control', 'no-store')
      const account = await verifiedOwner(cfg, req.headers.authorization)
      if (!account) return reply.code(401).send({ error: 'AUTH_REQUIRED' })
      if (!tasks) return reply.code(404).send({ error: 'UNKNOWN_JOB' })
      if (redis?.status !== 'ready') return reply.code(503).send({ error: 'QUEUE_UNAVAILABLE' })
      const version = await tasks.status(account, req.params.ticket)
      if (version === undefined) return reply.code(404).send({ error: 'UNKNOWN_JOB' })
      if (version === 'pending') return reply.code(202).send({ pending: true, ticket: req.params.ticket })
      return { version }
    })
    if (cfg.signalUrl) {
      const feed = signalFeed(cfg)
      let listeners = 0
      routes.get('/api/v1/estimates', async (_, reply) => {
        reply.header('Cache-Control', 'no-store')
        return { items: await feed.read() }
      })
      routes.get('/api/v1/estimates/stream', async (_, reply) => {
        if (listeners >= 200) return reply.code(503).send({ error: 'BUSY' })
        listeners++
        let closed = false
        reply.raw.once('close', () => { closed = true; listeners-- })
        reply.header('Cache-Control', 'no-store').header('X-Accel-Buffering', 'no')
        return reply.type('text/event-stream').send(Readable.from(feed.stream(() => closed)))
      })
    }
    const etfFlow = createEtfFlow()
    routes.get<{ Params: { code: string } }>('/api/v1/etf-flow/:code', {
      schema: { params: { type: 'object', required: ['code'], properties: {
        code: { type: 'string', pattern: '^[15][0-9]{5}$' },
      } } },
    }, async (req, reply) => {
      if (mode === 'disabled') return reply.code(503).send({ error: 'DATA_DISABLED' })
      try {
        return await etfFlow(req.params.code)
      } catch {
        return reply.code(503).send({ error: 'FLOW_UNAVAILABLE' })
      }
    })
    routes.get('/api/v1/funds/:code', {
      schema: { params: { type: 'object', required: ['code'], properties: { code } } },
    }, async (req, reply) => {
      if (mode === 'disabled') return reply.code(503).send({ error: 'DATA_DISABLED' })
      const result = await funds.query((req.params as { code: string }).code)
      if (result.status === 'missing') reply.code(404)
      if (result.status === 'unavailable') reply.code(503)
      return { mode, ...result }
    })
    routes.post('/api/v1/funds/batch', {
      schema: { body: { type: 'object', required: ['codes'], properties: {
        codes: { type: 'array', minItems: 1, maxItems: 100, items: code },
      } } },
    }, async (req, reply) => {
      if (mode === 'disabled') return reply.code(503).send({ error: 'DATA_DISABLED' })
      const codes = [...new Set((req.body as { codes: string[] }).codes)]
      return { mode, items: await Promise.all(codes.map(c => funds.query(c))) }
    })
  })
  let timer: NodeJS.Timeout | undefined
  app.addHook('onReady', async () => {
    if (tasks) worker = startWorker(cfg, tasks, () => app.log.warn('Queue worker unavailable or retry pending'))
    if (!cfg.hot.length || mode === 'disabled') return
    const run = () => void funds.warm(cfg.hot).catch(() => app.log.warn('Warmup failed'))
    timer = setInterval(run, cfg.interval)
    timer.unref()
    run()
  })
  app.addHook('onClose', async () => {
    worker?.stop()
    clearInterval(timer)
    redis?.disconnect()
  })
  return app
}
