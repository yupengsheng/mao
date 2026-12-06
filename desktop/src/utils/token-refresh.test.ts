// token 续期的单飞语义（2026-12-02 下载 401 修复）：并发 401 只触发一次 /auth/refresh，
// 避免裸 fetch 与 axios 两条链路各刷一次、互相覆盖刚写入的 token。
import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  refreshToken: 'refresh-1' as string | null,
  post: vi.fn(),
  setTokens: vi.fn(),
}))

vi.mock('axios', () => ({ default: { post: (...args: unknown[]) => state.post(...args) } }))
vi.mock('./auth-storage', () => ({
  getRefreshToken: () => state.refreshToken,
  setTokens: (...args: unknown[]) => state.setTokens(...args),
}))

import { refreshAccessToken } from './token-refresh'

beforeEach(() => {
  state.refreshToken = 'refresh-1'
  state.post.mockReset()
  state.setTokens.mockReset()
})

describe('refreshAccessToken', () => {
  it('并发调用共享同一个在途请求，只刷新一次', async () => {
    state.post.mockResolvedValue({
      data: { code: 0, data: { accessToken: 'new-token', refreshToken: 'refresh-2' } },
    })

    const [a, b] = await Promise.all([refreshAccessToken(), refreshAccessToken()])

    expect(a).toBe('new-token')
    expect(b).toBe('new-token')
    expect(state.post).toHaveBeenCalledTimes(1)
    expect(state.setTokens).toHaveBeenCalledWith('new-token', 'refresh-2')
  })

  it('在途请求结束后允许再次刷新（失败也不粘住 inFlight）', async () => {
    state.post.mockResolvedValueOnce({ data: { code: 0, data: null } })
    await expect(refreshAccessToken()).rejects.toThrow('empty data')

    state.post.mockResolvedValueOnce({
      data: { code: 0, data: { accessToken: 'new-token', refreshToken: 'refresh-2' } },
    })
    await expect(refreshAccessToken()).resolves.toBe('new-token')
    expect(state.post).toHaveBeenCalledTimes(2)
  })

  it('没有 refresh token 时不发请求', async () => {
    state.refreshToken = null
    await expect(refreshAccessToken()).rejects.toThrow('No refresh token')
    expect(state.post).not.toHaveBeenCalled()
  })
})