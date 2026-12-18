import type { Config } from './config.js'
import type { Job, queue } from './sync-queue.js'

export async function saveJob(cfg: Config, job: Job) {
  const response = await fetch(cfg.url + '/rest/v1/rpc/apply_queued_snapshot', {
    method: 'POST', headers: { apikey: cfg.key, 'Content-Type': 'application/json' },
    redirect: 'error', signal: AbortSignal.timeout(6000), body: JSON.stringify(job),
  })
  if (!response.ok) throw Error('Snapshot write failed')
  const version = await response.json()
  if (version !== 0 && version !== job.expected + 1) throw Error('Invalid version')
  return version as number
}

export function startWorker(cfg: Config, tasks: ReturnType<typeof queue>, warn: () => void) {
  let stopped = false
  let lastPoll = 0
  let timer: NodeJS.Timeout
  async function tick() {
    let delay = 200
    try {
      if (await tasks.consume(job => saveJob(cfg, job))) delay = 0
      lastPoll = Date.now()
    } catch {
      warn()
      delay = 2000
    }
    if (!stopped) timer = setTimeout(tick, delay).unref()
  }
  void tick()
  return {
    running: () => !stopped && lastPoll > 0 && Date.now() - lastPoll < 15000,
    stop() {
      stopped = true
      clearTimeout(timer)
    },
  }
}
