import { describe, expect, it } from 'vitest'
import { createMessageRuntimeModule } from './messages'

/**
 * 搜索定位窗口向后翻页的 store 侧口径：
 * - appendMessages 只把「不在列表里」的消息接在尾部，重复轮次不会画两遍；
 * - 向后游标与 hasNewer 按会话保存，清分页态时一并清掉，避免切会话后拿旧游标继续请求。
 */
function makeStore(activeSessionId = '11') {
  return createMessageRuntimeModule({
    getActiveSessionId: () => activeSessionId,
    syncSideTaskPendingCount: () => {},
    syncSessionPendingCount: () => {},
  })
}

describe('消息窗口向后翻页状态', () => {
  it('appendMessages 接上后续轮次并跳过已存在的消息', () => {
    const store = makeStore()
    store.setMessages('11', [
      { id: '90', role: 'user', content: '命中', createdAt: '' },
      { id: '91', role: 'assistant', content: '回复', createdAt: '' },
    ])
    store.appendMessages('11', [
      { id: '91', role: 'assistant', content: '回复', createdAt: '' },
      { id: '110', role: 'user', content: '下一轮', createdAt: '' },
      { id: '111', role: 'assistant', content: '后续回复', createdAt: '' },
    ])
    expect(store.getMessages('11').map(message => message.id)).toEqual(['90', '91', '110', '111'])
    // 没有新消息时不动列表
    store.appendMessages('11', [{ id: '111', role: 'assistant', content: '后续回复', createdAt: '' }])
    expect(store.getMessages('11').map(message => message.id)).toEqual(['90', '91', '110', '111'])
  })

  it('向后游标与 hasNewer 按会话保存并暴露当前会话状态', () => {
    const store = makeStore()
    store.setMessageNewerState('11', true, '90')
    store.setMessageNewerState('22', false, null)
    expect(store.getMessageHasNewer('11')).toBe(true)
    expect(store.getMessageNextAfterId('11')).toBe('90')
    expect(store.getMessageHasNewer('22')).toBe(false)
    expect(store.getMessageNextAfterId('22')).toBeNull()
    expect(store.activeMessageHasNewer.value).toBe(true)
    expect(store.activeMessageNextAfterId.value).toBe('90')
    expect(store.activeMessageLoadingNewer.value).toBe(false)
    store.setLoadingNewerMessages('11', true)
    expect(store.activeMessageLoadingNewer.value).toBe(true)
    store.setLoadingNewerMessages('11', false)
    expect(store.activeMessageLoadingNewer.value).toBe(false)
  })

  it('清分页态时一并清掉向后游标，避免用旧窗口继续补轮次', () => {
    const store = makeStore()
    store.setMessageNewerState('11', true, '90')
    store.setMessagePageState('11', true, '10')
    store.clearMessagePageState('11')
    expect(store.getMessageHasNewer('11')).toBe(false)
    expect(store.getMessageNextAfterId('11')).toBeNull()
    expect(store.getMessageHasMore('11')).toBe(false)
  })
})