import { parseEnv } from 'node:util'
import { readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { createServer } from 'vite'

const file = new URL('../.private/.env.local', import.meta.url)
const read = () => parseEnv(readFileSync(file, 'utf8'))
let key = read().SUPABASE_PUBLISHABLE_KEY
if (!key) {
  const result = spawnSync('python', ['-B', 'scripts/production_sync.py', 'key'], { stdio: 'inherit' })
  if (!result.status && !result.error) key = read().SUPABASE_PUBLISHABLE_KEY
}
if (key && !/^sb_publishable_[A-Za-z0-9_-]{16,}$/.test(key)) throw Error('Invalid publishable key')
if (!key) console.warn('公开密钥暂不可用，仅启用本地游客模式。')
process.env.VITE_SUPABASE_URL = 'https://mkrwnqvpdhnlixbtbikk.supabase.co'
process.env.VITE_SUPABASE_PUBLISHABLE_KEY = key || ''
process.env.VITE_SYNC_API_URL = 'http://127.0.0.1:18595'
const server = await createServer({
  server: {
    host: '127.0.0.1', port: 18595, strictPort: true,
    proxy: {
      '^/api/v1/sync$': {
        target: 'https://fund-api.v0710.top',
        changeOrigin: true,
        secure: true,
      },
    },
  },
})
await server.listen()
server.printUrls()
if (process.argv.includes('--check')) {
  try {
    const origin = 'http://127.0.0.1:18595'
    const [home, secrets, archive] = await Promise.all(
      ['/', '/.private/.env.local', '/.private/artifacts/api.tgz'].map(path => fetch(origin + path, { method: 'HEAD' }))
    )
    if (!home.ok || ![403,404].includes(secrets.status) || ![403,404].includes(archive.status)) {
      throw Error('Local server access check failed')
    }
    console.log('Local site OK, private files denied')
  } finally {
    await server.close()
  }
}
