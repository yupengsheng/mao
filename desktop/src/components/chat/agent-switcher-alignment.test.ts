// 侧栏智能体下拉的行内对齐回归：全局 button 默认居中，行被拉满后头像和名称要贴左。
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const source = readFileSync(new URL('./AgentSwitcher.vue', import.meta.url), 'utf8')

function styleBlock(selector: string): string {
  const start = source.indexOf(selector)
  expect(start, `未找到 ${selector}`).toBeGreaterThan(-1)
  const end = source.indexOf('}', start)
  expect(end, `${selector} 未找到闭合}`).toBeGreaterThan(start)
  return source.slice(start, end)
}

describe('AgentSwitcher 行内对齐', () => {
  it('智能体行内容贴左而不是随 button 居中', () => {
    const row = styleBlock('.agent-row {')
    expect(row).toContain('display: flex')
    expect(row).toContain('justify-content: flex-start')
  })
})