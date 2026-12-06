// 执行中的三点只保留列表底部一套：流式输出与工具间隙共用 shouldShowRunIndicator，
// 面板内部不再各自重算「是否正在跑工具」，每个聊天面板只有底部这一处渲染点。
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const PANELS = ['ChatPanel.vue', 'SideChatPanel.vue', 'SubagentChatPanel.vue']

function src(name: string): string {
  return readFileSync(new URL(`./${name}`, import.meta.url), 'utf8')
}

describe('执行中的三点只有列表底部一套', () => {
  it('三个聊天面板都走同一套判断，不再各自重算工具间隙', () => {
    for (const file of PANELS) {
      const code = src(file)
      expect(code, file).toContain('shouldShowRunIndicator')
      // 旧实现在面板里各写一遍 pending/running 判断，与气泡内的点互相打架
      expect(code, file).not.toContain('hasRunningTool')
    }
  })

  it('每个面板只在列表底部渲染一处三点', () => {
    for (const file of PANELS) {
      const code = src(file)
      expect(code.match(/class="typing-dots"/g), file).toHaveLength(1)
      expect(code, file).toContain('v-if="showTypingIndicator"')
    }
  })

  it('气泡内不再另画一套三点', () => {
    const bubble = src('MessageBubble.vue')
    expect(bubble).not.toContain('showStreamIndicator')
    expect(bubble).not.toContain('class="stream-indicator"')
    expect(bubble).not.toContain('class="stream-dot"')
  })
})