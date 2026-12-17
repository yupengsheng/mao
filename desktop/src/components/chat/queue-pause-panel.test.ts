// @vitest-environment jsdom
import { createApp, h, nextTick } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { useSessionStore } from '../../stores/session'
import QueuePanel from './QueuePanel.vue'

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

beforeEach(() => {
  ;(globalThis as unknown as { ResizeObserver?: unknown }).ResizeObserver ??= ResizeObserverStub
  ;(globalThis as unknown as { requestAnimationFrame?: unknown }).requestAnimationFrame ??=
    ((cb: FrameRequestCallback) => setTimeout(() => cb(performance.now()), 16) as unknown as number)
  ;(globalThis as unknown as { cancelAnimationFrame?: unknown }).cancelAnimationFrame ??=
    ((id: number) => clearTimeout(id))
  document.body.innerHTML = ''
  setActivePinia(createPinia())
})

afterEach(() => {
  document.body.innerHTML = ''
})

async function settle(): Promise<void> {
  for (let i = 0; i < 6; i++) {
    await nextTick()
    await new Promise((r) => setTimeout(r, 0))
  }
}

async function mountComp(
  comp: unknown,
  props: Record<string, unknown>,
): Promise<{ host: HTMLElement; unmount: () => void }> {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const app = createApp({ render: () => h(comp as never, props as never) })
  app.config.warnHandler = () => {}
  app.mount(host)
  await settle()
  return { host, unmount: () => app.unmount() }
}

describe('QueuePanel 排队暂停提示', () => {
  it('队列暂停显示最早入队时间，保留指定项操作；恢复阻断时不冒充执行中', async () => {
    const store = useSessionStore()
    const dispatch = {
      sessionId: 9, revision: 1, mainState: 'IDLE', activeChildren: 2, unhandledResults: 0,
      queuePausedReason: 'CHILDREN_ACTIVE', queuedCount: 2, canSendNow: true, canStopTask: true,
    } as const
    store.applySessionDispatch('9', dispatch)
    store.setQueueMessages('9', ['11:00:00', '10:00:00'].map((time, i) => ({
      id: String(i), sessionId: '9', content: '任务', createdAt: `2026-12-10 ${time}`, sortOrder: i,
    })))
    const { host, unmount } = await mountComp(QueuePanel, { sessionId: '9' })
    expect(host.textContent).toContain('待发送消息 (2)')
    expect(host.textContent).toContain('等待后台任务及结果处理完成后执行')
    expect(host.textContent).toContain('最早排队：2026-12-10 10:00:00')
    expect(host.querySelectorAll('button[title="立即发送"]')).toHaveLength(2)
    expect(host.querySelectorAll('button[title="删除"]')).toHaveLength(2)
    store.applySessionDispatch('9', { ...dispatch, revision: 2, queuePausedReason: 'RECOVERY_REQUIRED' })
    await nextTick()
    expect(host.textContent).toContain('需要你选择继续或停止')
    expect(host.textContent).not.toContain('等待后台任务')
    unmount()
  })
})
