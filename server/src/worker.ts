import { config } from './config.js'
import { collect, windows } from './collector.js'

const env = process.env
const day = (offset: number) => new Date(Date.now() + 28800000 - offset * 86400000).toISOString().slice(0,10)

async function main() {
  if (env.COLLECT_ENABLED !== 'true') return console.info('Collection disabled')
  const cfg = config(env)
  const source = env.COLLECT_URL
  if (!source || cfg.mode !== 'supabase' || !cfg.hot.length) throw Error('Missing collector settings')
  const args = process.argv.slice(2)
  if (args.length && (args.length !== 2 || args[1]! > day(0))) throw Error('Expected FROM TO')
  async function run() {
    let failed = false
    for (const [from, to] of windows(args[0] ?? day(6), args[1] ?? day(0))) {
      for (const code of cfg.hot) {
        try {
          const report = await collect(source!, env.COLLECT_TOKEN ?? '', cfg.url, cfg.key, code, from, to)
          console.info(JSON.stringify(report))
          if (report.issues.some(i => !i.startsWith('duplicate:')) || report.results.some((r: { outcome: string }) => r.outcome === 'conflict')) failed = true
        } catch {
          console.error('Collection failed', code, from, to)
          failed = true
        }
      }
    }
    if (!args.length) setTimeout(() => run().catch(stop), cfg.interval)
    else if (failed) process.exitCode = 1
  }
  await run()
}

function stop() {
  console.error('Check collector config and date range')
  process.exitCode = 1
}

main().catch(stop)
