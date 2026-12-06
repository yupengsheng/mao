// 分享页只读链接（2026-12-01 审查修复）：读者点开他人消息里的站内链接，不能写自己的
// 中心区页签、也不能按自己的会话工作区解析。桌面 vitest 是 node 环境、无法挂载组件，
// 这里锁住「分享页注入只读标记 + 气泡读取该标记」这两端，防止任一端被删而静默失效。
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const shareSource = readFileSync(new URL('./ShareView.vue', import.meta.url), 'utf8')
const bubbleSource = readFileSync(new URL('../../components/chat/MessageBubble.vue', import.meta.url), 'utf8')

describe('分享页链接只读', () => {
  it('ShareView 注入只读聊天链接标记', () => {
    expect(shareSource).toContain("import { READONLY_CHAT_LINKS_KEY } from '../../utils/chat-links'")
    expect(shareSource).toContain('provide(READONLY_CHAT_LINKS_KEY, true)')
  })

  it('MessageBubble 读取该标记，且只读时不写页签也不做站内路由跳转', () => {
    expect(bubbleSource).toContain('inject(READONLY_CHAT_LINKS_KEY, false)')
    const start = bubbleSource.indexOf('if (readonlyLinks) {')
    expect(start).toBeGreaterThanOrEqual(0)
    const branch = bubbleSource.slice(start, bubbleSource.indexOf('\n  }', start))
    expect(branch).toContain('openExternalHref(anchor, href)')
    expect(branch).not.toContain('openFileTab')
    expect(branch).not.toContain('router.push')
  })
})