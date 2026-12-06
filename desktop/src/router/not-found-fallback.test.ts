// 未知路由兜底（2026-12-01 白屏反馈）的结构回归：
// 桌面端路由在建 router 时就绑定 history，node 测试环境无法实例化，因此直接锁源码结构。
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const source = readFileSync(new URL('./index.ts', import.meta.url), 'utf8')

describe('router 未知路径兜底', () => {
  it('注册 catch-all 到 NotFound，并 redirect 回工作台', () => {
    expect(source).toContain("path: '/:pathMatch(.*)*'")
    expect(source).toContain("name: 'NotFound'")
    expect(source).toContain("redirect: () => ({ path: '/', query: {}, hash: '', replace: true })")
  })

  it('兜底不再渲染 NotFoundView（最终形态是纯 redirect，避免多一次空白渲染）', () => {
    expect(source).not.toContain('NotFoundView')
  })
})