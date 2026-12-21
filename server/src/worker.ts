import { config } from './config.js'
import { checkWindow, retryDays, collectPrivate } from './quality.js'
import { notifyQuality } from './alerts.js'
import { connectRedis } from './data.js'
import { collect, windows } from './collector.js'

const env = process.env
const day = (offset: number) => new Date(Date.now() + 28800000 - offset * 86400000).toISOString().slice(0,10)

async function main() {
  const cfg = config(env)
  if (cfg.privateCodes.length) {
    async function compare() {
      let completed=0
      for (const code of cfg.privateCodes) {
        try {
          await collectPrivate(cfg,code,day(6),day(0))
          completed++
        } catch { console.warn('Private sample unavailable') }
      }
      console.info('Private comparisons saved',completed,'of',cfg.privateCodes.length)
      setTimeout(()=>compare().catch(stop),cfg.privateMs)
    }
    return compare()
  }
  if (env.COLLECT_ENABLED !== 'true') return console.info('Collection disabled')
  const source = env.COLLECT_URL
  if (!source || cfg.mode !== 'supabase' || !cfg.hot.length) throw Error('Missing collector settings')
  const args = process.argv.slice(2)
  if (args.length && (args.length !== 2 || args[1]! > day(0))) throw Error('Expected FROM TO')
  const monitor=cfg.checked.length && cfg.webhook && !args.length ? connectRedis(cfg) : undefined
  let sending=false
  async function run() {
    let failed = false
    for (const [from, to] of windows(args[0] ?? day(6), args[1] ?? day(0))) {
      const waiting = [...cfg.hot]
      async function consume() {
        while (waiting.length) {
          const code = waiting.shift()!
          try {
            const checked = cfg.checked.includes(code)
            const report = checked
              ? await checkWindow(cfg, source!, env.COLLECT_TOKEN ?? '', code, from, to)
              : await collect(source!, env.COLLECT_TOKEN ?? '', cfg.url, cfg.key, code, from, to)
            if (checked && !args.length) {
              for (const d of await retryDays(cfg,code,from)) {
                await checkWindow(cfg,source!,env.COLLECT_TOKEN ?? '',code,d,d)
              }
            }
            console.info(JSON.stringify(report))
            if (report.issues.some(i => !i.startsWith('duplicate:')) || report.results.some((r: { outcome: string }) => r.outcome === 'conflict')) failed = true
          } catch {
            console.error('Collection failed', code, from, to)
            failed = true
          }
        }
      }
      await Promise.all(Array.from({ length: Math.min(cfg.collectConcurrency, cfg.hot.length) }, consume))
    }
    if (!args.length && cfg.checked.length && cfg.webhook && !sending) {
      sending=true
      void notifyQuality(cfg,!monitor || monitor.status==='ready')
        .catch(()=>console.warn('Quality notification pending'))
        .finally(()=>{ sending=false })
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
