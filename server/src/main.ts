import { config } from './config.js'
import { buildApp } from './app.js'

const cfg = config(process.env)
const app = buildApp(cfg)
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => { void app.close() })
}
const address = await app.listen({ port: cfg.port, host: '127.0.0.1' })
console.log('fund-api', address, cfg.mode)
