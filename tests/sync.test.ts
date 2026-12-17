import { afterEach, beforeEach, expect, it, vi } from 'vitest'

function storage() {
  const data = new Map<string,string>()
  return {
    getItem: (k:string) => data.get(k) ?? null,
    setItem: (k:string,v:string) => data.set(k,v),
    removeItem: (k:string) => data.delete(k),
  }
}
const id = '00000000-0000-4000-8000-000000000001'
const email = 'test@example.invalid'
const login = { user:{ id,email }, access_token:'access', refresh_token:'refresh', expires_in:3600 }
const fake = vi.fn()
beforeEach(() => {
  vi.resetModules()
  vi.stubEnv('VITE_SUPABASE_URL','https://example.invalid')
  vi.stubEnv('VITE_SUPABASE_PUBLISHABLE_KEY','sb_publishable_example')
  vi.stubGlobal('localStorage',storage())
  vi.stubGlobal('sessionStorage',storage())
  vi.stubGlobal('fetch',fake.mockReset())
})
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs() })
async function signedIn(expires_in = 3600) {
  const guest = await import('@/modules/sync/supabase-client')
  fake.mockResolvedValueOnce(Response.json({ ...login, expires_in }))
  expect((await guest.authenticate(email,'fixture',false)).ok).toBe(true)
  vi.resetModules()
  return import('@/modules/sync/supabase-client')
}
it('不同账号和游客分区，登出后不能同步',async () => {
  localStorage.setItem('h','guest')
  const client = await signedIn()
  const first = await import('@/shared/cache/local-storage-io')
  expect(first.loadString('h')).toBeNull()
  first.saveString('h','private')
  fake.mockResolvedValueOnce(new Response(null,{status:204}))
  await client.signOut()
  expect((await client.syncUserConfig(email,{})).ok).toBe(false)
  fake.mockResolvedValueOnce(Response.json({...login,user:{email:'b@example.invalid',id:id.slice(0,-1)+'2'}}))
  await client.authenticate('b@example.invalid','fixture',false)
  vi.resetModules()
  const second = await import('@/shared/cache/local-storage-io')
  expect(second.loadString('h')).toBeNull()
  expect(first.loadString('h')).toBe('private')
  expect(localStorage.getItem('h')).toBe('guest')
})
it('并发版本冲突暂停上传，加载并接受新版本后才可继续',async () => {
  const client = await signedIn()
  fake.mockResolvedValueOnce(Response.json(1)).mockResolvedValueOnce(Response.json(0))
  expect(await client.syncUserConfig(email,{})).toMatchObject({ok:true,created:true})
  expect(await client.syncUserConfig(email,{})).toMatchObject({conflict:true})
  expect(await client.syncUserConfig(email,{})).toMatchObject({conflict:true})
  expect(fake).toHaveBeenCalledTimes(3)
  expect(JSON.parse(fake.mock.calls[2][1].body).expected).toBe(1)
  fake.mockResolvedValueOnce(Response.json([{owner_id:id,version:2,data:{x:1}}]))
  const result = await client.loadUserConfig(email)
  client.acceptVersion(result.version!)
  fake.mockResolvedValueOnce(Response.json(3))
  expect((await client.syncUserConfig(email,{})).ok).toBe(true)
  expect(JSON.parse(fake.mock.calls[4][1].body).expected).toBe(2)
})
it('会话续期，拒收归属错误的云快照', async () => {
  const client = await signedIn(0)
  fake.mockResolvedValueOnce(Response.json({...login,access_token:'renewed'}))
    .mockResolvedValueOnce(Response.json([{owner_id:'foreign',version:1,data:{}}]))
  expect((await client.loadUserConfig(email)).ok).toBe(false)
  expect(fake.mock.calls[2][1].headers.Authorization).toBe('Bearer renewed')
})
it('确认邮件注册不建立会话',async () => {
  const client = await import('@/modules/sync/supabase-client')
  fake.mockResolvedValueOnce(Response.json({id}))
  expect(await client.authenticate(email,'fixture',true)).toMatchObject({confirmEmail:true})
  expect(client.currentEmail()).toBeNull()
})
it('加载云端先备份，缺失项不混入旧数据',async () => {
  await signedIn()
  const { restoreFundData } = await import('@/modules/sync/collect-fund-data')
  const { scopedKey, saveJSON, loadJSON } = await import('@/shared/cache/local-storage-io')
  const { STORAGE_KEYS:k } = await import('@/config/constants')
  saveJSON(k.HOLDINGS,[{shares:2}])
  restoreFundData({[k.FUND_CODES]:['000001']})
  expect(loadJSON(k.HOLDINGS,null)).toBeNull()
  expect(JSON.parse(localStorage.getItem(scopedKey('before-restore'))!)[k.HOLDINGS]).toEqual([{shares:2}])
})

it('旧标签页不会借用另一标签页上传后的新版本', async () => {
  const oldTab = await signedIn()
  vi.resetModules()
  const newTab = await import('@/modules/sync/supabase-client')
  fake.mockResolvedValueOnce(Response.json(1)).mockResolvedValueOnce(Response.json(0))
  await newTab.syncUserConfig(email,{current:true})
  expect(await oldTab.syncUserConfig(email,{old:true})).toMatchObject({conflict:true})
  expect(JSON.parse(fake.mock.calls[2][1].body).expected).toBe(0)
})
