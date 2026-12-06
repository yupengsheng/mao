// SideTaskList 溢出渐隐与行提示（jsdom 真实挂载）。
// 纵向滚动与渐变遮罩在单测环境没有真实布局，用 defineProperty 伪造 scrollTop /
// scrollHeight / clientHeight，再派发 scroll 事件驱动 updateOverflowHint。
// @vitest-environment jsdom
import { createApp, h, nextTick, ref, type Ref } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import type { SideTaskItem } from '../../stores/session'

vi.mock('./ShareDialog.vue', () => ({
  default: {
    name: 'ShareDialog',
    props: ['modelValue', 'sessionId'],
    render() { return null },
  },
}))
vi.mock('../../utils/sessionShare', () => ({ downloadSessionJsonl: vi.fn() }))

import SideTaskList from './SideTaskList.vue'

function mountList(tasks: Ref<SideTaskItem[]>) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const app = createApp({
    setup() {
      return () => h(SideTaskList as never, { tasks: tasks.value })
    },
  })
  app.mount(host)
  return { host, app }
}

function listEl(host: HTMLElement) {
  return host.querySelector('.side-task-list') as HTMLElement
}

function setMetrics(el: HTMLElement, metrics: { scrollTop: number; scrollHeight: number; clientHeight: number }) {
  Object.defineProperty(el, 'scrollHeight', { configurable: true, value: metrics.scrollHeight })
  Object.defineProperty(el, 'clientHeight', { configurable: true, value: metrics.clientHeight })
  el.scrollTop = metrics.scrollTop
}

async function scrollTo(el: HTMLElement, scrollTop: number) {
  el.scrollTop = scrollTop
  el.dispatchEvent(new Event('scroll'))
  await nextTick()
}

const item = (id: number, title: string, phase: SideTaskItem['phase'] = 'COMPLETED'): SideTaskItem => ({
  id,
  title,
  phase,
  createdAt: '2026-12-02T14:00:00Z',
  updatedAt: '2026-12-02T15:00:00Z',
})

describe('SideTaskList 溢出渐隐与行提示', () => {
  it('行提示同时带完整标题与相位文案', async () => {
    const tasks = ref<SideTaskItem[]>([
      item(1, '整理 017/018'),
      item(2, '等待合并审批', 'WAITING_APPROVAL'),
    ])
    const { host, app } = mountList(tasks)
    await nextTick()

    const rows = Array.from(host.querySelectorAll('.side-task-item')) as HTMLElement[]
    expect(rows).toHaveLength(2)
    expect(rows[0].title.startsWith('整理 017/018 · ')).toBe(true)
    expect(rows[0].title).toContain('前完成')
    expect(rows[1].title).toBe('等待合并审批 · 待审批')

    app.unmount()
  })

  it('按滚动位置切换上/下渐隐，滚到边缘对应渐隐消失', async () => {
    const tasks = ref<SideTaskItem[]>([item(1, '长列表任务')])
    const { host, app } = mountList(tasks)
    await nextTick()

    const el = listEl(host)
    setMetrics(el, { scrollTop: 0, scrollHeight: 400, clientHeight: 120 })
    await scrollTo(el, 0)
    expect(el.classList.contains('has-more-below')).toBe(true)
    expect(el.classList.contains('has-more-above')).toBe(false)

    await scrollTo(el, 100)
    expect(el.classList.contains('has-more-above')).toBe(true)
    expect(el.classList.contains('has-more-below')).toBe(true)

    await scrollTo(el, 280)
    expect(el.classList.contains('has-more-above')).toBe(true)
    expect(el.classList.contains('has-more-below')).toBe(false)

    await scrollTo(el, 0)
    expect(el.classList.contains('has-more-above')).toBe(false)
    expect(el.classList.contains('has-more-below')).toBe(true)

    app.unmount()
  })

  it('内容不溢出时两侧都不渐隐', async () => {
    const tasks = ref<SideTaskItem[]>([item(1, '单条任务')])
    const { host, app } = mountList(tasks)
    await nextTick()

    const el = listEl(host)
    setMetrics(el, { scrollTop: 0, scrollHeight: 40, clientHeight: 40 })
    await scrollTo(el, 0)
    expect(el.classList.contains('has-more-above')).toBe(false)
    expect(el.classList.contains('has-more-below')).toBe(false)

    app.unmount()
  })

  it('同一批任务内更新/重排保留滚动位置，整组换掉（切主会话）回到顶部', async () => {
    const tasks = ref<SideTaskItem[]>([item(1, '旧任务 A'), item(2, '旧任务 B')])
    const { host, app } = mountList(tasks)
    await nextTick()

    const el = listEl(host)
    setMetrics(el, { scrollTop: 120, scrollHeight: 400, clientHeight: 120 })
    await scrollTo(el, 120)

    // 相位/标题更新不改变 ID 集合：滚动位置保留
    tasks.value = [
      { ...item(1, '旧任务 A'), phase: 'RUNNING' },
      { ...item(2, '旧任务 B'), phase: 'RUNNING' },
    ]
    await nextTick()
    expect(el.scrollTop).toBe(120)

    // 同会话内顺序变化 / 新增一条（仍有重叠 ID）：保留滚动位置
    tasks.value = [item(2, '旧任务 B'), item(1, '旧任务 A'), item(3, '旧任务 C')]
    await nextTick()
    expect(el.scrollTop).toBe(120)

    // 切到另一个主会话的边路任务：回到顶部
    tasks.value = [item(9, '新任务 A'), item(10, '新任务 B')]
    await nextTick()
    expect(el.scrollTop).toBe(0)

    app.unmount()
  })
})