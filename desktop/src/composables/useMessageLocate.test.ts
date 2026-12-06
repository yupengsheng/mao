import { describe, expect, it } from 'vitest'
import { newestUserMessageId } from './useMessageLocate'

/**
 * 向后翻页游标回落：定位窗口没带 nextAfterMessageId 时，取窗口里最晚的用户消息。
 * 工具行 / 助手回复可能排在更后面，不能顶替游标（严格晚于它取下一页）。
 */
describe('newestUserMessageId', () => {
  it('取窗口里最后一条用户消息，忽略其后的助手与工具行', () => {
    expect(newestUserMessageId([
      { id: '90', role: 'user' },
      { id: '91', role: 'assistant' },
      { id: '100', role: 'user' },
      { id: '101', role: 'assistant' },
      { id: '102', role: 'tool' },
    ])).toBe('100')
  })

  it('没有用户消息时返回 null', () => {
    expect(newestUserMessageId([{ id: '91', role: 'assistant' }])).toBeNull()
    expect(newestUserMessageId([])).toBeNull()
  })

  it('缺 id 的用户消息不算游标', () => {
    expect(newestUserMessageId([{ id: '90', role: 'user' }, { role: 'user' }])).toBe('90')
  })
})