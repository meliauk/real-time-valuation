import { scopedKey } from '@/shared/cache/local-storage-io'

// 单独的账号库，避免大批日线挤占记账和偏好的 localStorage 配额。
let connection: Promise<IDBDatabase> | undefined
let clearing = false

function database() {
  return connection ??= new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open(scopedKey('stock-radar-cache-v1'), 1)
    open.onupgradeneeded = () => open.result.createObjectStore('data')
    open.onsuccess = () => resolve(open.result)
    open.onerror = () => reject(open.error)
    open.onblocked = () => reject(Error('缓存暂不可用'))
  })
}

export async function readRadar<T>(key: string): Promise<T | undefined> {
  try {
    const db = await database()
    return await new Promise<T>((resolve, reject) => {
      const request = db.transaction('data').objectStore('data').get(key)
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
  } catch {
    return undefined
  }
}

async function write(key?: string, value?: unknown) {
  const db = await database()
  if (key && clearing) return
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction('data', 'readwrite')
    tx.oncomplete = () => resolve()
    tx.onabort = () => reject(tx.error)
    const store = tx.objectStore('data')
    if (key) store.put(value, key)
    else store.clear()
  })
}

export function saveRadar(key: string, value: unknown) {
  return write(key, value).then(() => true, () => false)
}

export async function clearRadarCache() {
  if (typeof indexedDB === 'undefined') return
  clearing = true
  try {
    await write()
  } catch (error) {
    clearing = false
    throw error
  }
}
