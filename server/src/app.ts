import Fastify from 'fastify'
import cors from '@fastify/cors'
import rateLimit from '@fastify/rate-limit'
import { createHash } from 'node:crypto'
import { config, type Config } from './config.js'
import { createProvider } from './provider.js'
import { FundData, connectRedis } from './data.js'

export function buildApp(cfg: Config = config(process.env), provider = createProvider(cfg)) {
  const app = Fastify({ ajv: { customOptions: { coerceTypes: false } }, bodyLimit: 8192, trustProxy: '127.0.0.1', logger: cfg.production })
  app.register(cors, { origin: cfg.origin, methods: ['GET', 'POST'] })
  app.register(rateLimit, { max: 120, timeWindow: '1 minute' })
  const redis = connectRedis(cfg)
  const namespace = createHash('sha256').update(cfg.url).digest('hex').slice(0, 12)
  const funds = new FundData(provider, 'jgb:v1:' + provider.name + ':' + namespace, redis)
  const code = { type: 'string', pattern: '^[0-9]{6}$' }
  const mode = cfg.mode
  app.setErrorHandler((err: Error & { statusCode?: number }, _, reply) => {
    const status = err.statusCode ?? 500
    reply.code(status).send({ error: status === 429 ? 'RATE_LIMIT' : status >= 500 ? 'INTERNAL' : 'INVALID_REQUEST' })
  })
  app.setNotFoundHandler((_, reply) => reply.code(404).send({ error: 'NOT_FOUND' }))
  app.get('/health', async () => ({
    status: 'alive', mode, redis: redis?.status ?? 'off', stats: funds.stats,
  }))
  // 先安装限流插件，再在子作用域注册所有数据路由。
  app.register(async routes => {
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
    if (!cfg.hot.length || mode === 'disabled') return
    const run = () => void funds.warm(cfg.hot).catch(() => app.log.warn('Warmup failed'))
    timer = setInterval(run, cfg.interval)
    timer.unref()
    run()
  })
  app.addHook('onClose', async () => {
    clearInterval(timer)
    redis?.disconnect()
  })
  return app
}
