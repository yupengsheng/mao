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

function mountList(tasks: Ref<SideTaskItem[]>, extra: Record<string, unknown> = {}) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const app = createApp({
    setup() {
      return () => h(SideTaskList as never, { tasks: tasks.value, ...extra })
    },
  })
  app.mount(host)
  return { host, app }
}

function itemEls(host: HTMLElement) {
  return Array.from(host.querySelectorAll('.side-task-item')) as HTMLElement[]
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

describe('SideTaskList 折叠展示与条目结构', () => {
  it('超过 5 条默认收起为 5 条，展开 / 收起按钮切换数量与 aria-expanded', async () => {
    const tasks = ref<SideTaskItem[]>(
      Array.from({ length: 7 }, (_, i) => item(i + 1, `任务 ${i + 1}`)),
    )
    const { host, app } = mountList(tasks)
    await nextTick()

    expect(itemEls(host)).toHaveLength(5)
    const list = listEl(host)
    expect(list.classList.contains('is-expanded')).toBe(false)

    const toggle = host.querySelector('.side-task-toggle-btn') as HTMLButtonElement
    expect(toggle.textContent?.trim()).toBe('其余 2 项')
    expect(toggle.getAttribute('aria-expanded')).toBe('false')

    toggle.click()
    await nextTick()
    expect(itemEls(host)).toHaveLength(7)
    expect(toggle.textContent?.trim()).toBe('收起')
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    // 展开态才限高滚动，收起态交给父级侧栏
    expect(list.classList.contains('is-expanded')).toBe(true)

    toggle.click()
    await nextTick()
    expect(itemEls(host)).toHaveLength(5)
    expect(list.classList.contains('is-expanded')).toBe(false)

    app.unmount()
  })

  it('运行中的边路任务排在后排也保留，其余按原顺序补齐', async () => {
    const tasks = ref<SideTaskItem[]>([
      item(1, '历史 1'),
      item(2, '历史 2'),
      item(3, '历史 3'),
      item(4, '历史 4'),
      item(5, '历史 5'),
      item(6, '历史 6'),
      item(7, '正在跑', 'RUNNING'),
    ])
    const { host, app } = mountList(tasks)
    await nextTick()

    const titles = itemEls(host).map(el => el.querySelector('.side-task-title')?.textContent)
    expect(titles).toEqual(['历史 1', '历史 2', '历史 3', '历史 4', '正在跑'])
    expect(host.querySelector('.side-task-toggle-btn')?.textContent?.trim()).toBe('其余 2 项')

    app.unmount()
  })

  it('条目结构：标题行 + 相位次行，相位点与激活态按 activeId 标记', async () => {
    const tasks = ref<SideTaskItem[]>([
      item(1, '普通任务'),
      item(2, '选中任务', 'RUNNING'),
    ])
    const { host, app } = mountList(tasks, { activeId: 2 })
    await nextTick()

    const rows = itemEls(host)
    expect(rows[0].classList.contains('active')).toBe(false)
    expect(rows[1].classList.contains('active')).toBe(true)
    expect(rows[1].getAttribute('aria-current')).toBe('true')
    expect(rows[1].querySelector('.side-task-phase-dot')?.classList.contains('running')).toBe(true)

    // 状态文案退居第二行，标题行只放标题
    expect(rows[1].querySelector('.side-task-item-main .side-task-title')?.textContent).toBe('选中任务')
    expect(rows[1].querySelector('.side-task-item-meta')?.textContent).toContain('运行中')

    app.unmount()
  })

  it('删除确认态：操作区图标按钮带 aria-label，次行换成删除确认文案', async () => {
    const tasks = ref<SideTaskItem[]>([item(1, '待删除任务')])
    const { host, app } = mountList(tasks)
    await nextTick()

    const row = itemEls(host)[0]
    row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 10, clientY: 10 }))
    await nextTick()

    const deleteItem = document.querySelector('.side-task-context-menu .context-menu-item.danger') as HTMLElement | null
    expect(deleteItem).toBeTruthy()
    deleteItem!.click()
    await nextTick()

    const buttons = Array.from(row.querySelectorAll('.side-task-item-actions .action-btn')) as HTMLElement[]
    expect(buttons.map(btn => btn.getAttribute('aria-label'))).toEqual(['确认删除', '取消'])
    expect(buttons.map(btn => btn.getAttribute('title'))).toEqual(['确认删除', '取消'])
    expect(row.classList.contains('confirming-delete')).toBe(true)
    expect(row.querySelector('.side-task-item-meta')?.textContent).toContain('确认删除这条边路任务？')

    // 取消回到正常状态，次行恢复状态文案
    buttons[1].click()
    await nextTick()
    expect(row.classList.contains('confirming-delete')).toBe(false)
    expect(row.querySelector('.side-task-item-meta')?.textContent).toContain('前完成')

    app.unmount()
  })
})