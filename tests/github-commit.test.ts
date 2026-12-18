import { afterEach, expect, it, vi } from 'vitest'
import { latestCommit, parseCommit } from '../src/shared/version/github-commit'

const row = { sha: 'a'.repeat(40), commit: { message: '优化看板\r\n\n- 修复排序\n2、加快加载\nCo-authored-by: abc', committer: { date: '2026-01-01T00:00:00Z' } } }
afterEach(() => { vi.unstubAllGlobals() })
it('从提交正文提取条目，仅链接固定仓库', () => {
  expect(parseCommit(row)).toMatchObject({ title: '优化看板', points: ['修复排序', '加快加载'],
    url: 'https://github.com/meliauk/real-time-valuation/commit/' + row.sha })
  expect(parseCommit({ ...row, sha: '../' })).toBeNull()
  expect(parseCommit(null)).toBeNull()
})
it('接口失败时跳过公告', async () => {
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))
  expect(await latestCommit()).toBeNull()
})
it('缓存有效期内只请求一次', async () => {
  const storage = new Map()
  vi.stubGlobal('localStorage', { setItem: storage.set.bind(storage), getItem: storage.get.bind(storage) })
  const request = vi.fn().mockResolvedValue({ ok: true, json: async () => [row] })
  vi.stubGlobal('fetch', request)
  expect(await latestCommit()).toEqual(parseCommit(row))
  expect(await latestCommit()).toEqual(parseCommit(row))
  expect(request).toHaveBeenCalledTimes(1)
})
