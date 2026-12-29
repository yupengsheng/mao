// @vitest-environment jsdom
// 【2026-12-26 逻辑 BUG 评审回归用例】见 docs/code-review/2026-12-26-verified-logic-bugs.md
// 缺陷已修复，原 it.fails / todo 锚点已转正为普通回归用例。
/**
 * 审计复现（2026-12-26）：分组重命名输入框里的 Esc 只 preventDefault + 取消重命名，
 * 没有 stopPropagation，keydown 继续冒泡到 document 的全局处理器被二次消费。
 */
import { h, ref } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { describe, expect, it, vi, beforeEach } from 'vitest'

let mockPanelWidth = 280

vi.hoisted(() => {
  if (typeof window !== 'undefined' && !window.matchMedia) {
    ;(window as any).matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} })
  }
  if (typeof globalThis !== 'undefined' && !(globalThis as any).ResizeObserver) {
    ;(globalThis as any).ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  }
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', {
    configurable: true,
    get() { return mockPanelWidth },
    set() {},
  })
})

vi.mock('./components/task/TaskFocusList.vue', () => ({ default: { name: 'TaskFocusList', render() { return null } } }))
vi.mock('./components/task/TaskArchivedSection.vue', () => ({ default: { name: 'TaskArchivedSection', render() { return null } } }))
vi.mock('./components/task/ShareDialog.vue', () => ({ default: { name: 'ShareDialog', render() { return null } } }))

vi.mock('./api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./api')>()
  return {
    ...actual,
    filterSessions: async () => ({ items: [], matches: {}, partial: false, scannedSessions: 0 }),
    fetchSessionSearchLimits: async () => ({ maxDays: 90, scanSessions: 500 }),
  }
})

vi.mock('element-plus', () => ({
  ElMessage: { success: vi.fn(), warning: vi.fn(), info: vi.fn(), error: vi.fn() },
  ElMessageBox: { confirm: vi.fn(() => new Promise<void>(() => {})) },
}))

vi.mock('vue-router', () => ({
  useRouter: () => ({ push: vi.fn() }),
  useRoute: () => ({ query: {}, path: '/' }),
}))

vi.mock('./composables/useCenterTabs', () => ({ removeSessionTabsFor: vi.fn() }))
vi.mock('./composables/useTaskPanelPrefs', () => ({
  useTaskPanelPrefs: () => ({
    sortGroups: (groups: any[]) => groups,
    onDragEnd: vi.fn(),
    loadPrefs: vi.fn(async () => {}),
    isGroupCollapsed: () => false,
    toggleGroupCollapsed: vi.fn(),
    expandGroup: vi.fn(),
    groupAliases: ref({}),
    renameGroup: vi.fn(),
    resetGroupAlias: vi.fn(),
  }),
}))
vi.mock('./utils/sessionShare', () => ({ downloadSessionJsonl: vi.fn() }))
vi.mock('./utils/imageUpload', () => ({ uploadImages: vi.fn(async () => ['/uploads/avatar-a.png']) }))

import { createApp } from 'vue'
import TaskIndexPanel from './components/task/TaskIndexPanel.vue'
import { api } from './api'
import { useSessionStore, type Session } from './stores/session'
import { cloudGroupKey } from './utils/cloud-project'

const getSpy = vi.spyOn(api, 'get')

const row = (id: string): Session => ({
  id, agentId: '1', agentName: 'a', title: `t${id}`, summary: `t${id}`,
  executionMode: 'CLOUD', workspace: '/opt/mao-data/workspace/1/projects/pa', status: 'ACTIVE', phase: 'IDLE',
  createdAt: '2026-08-01T00:00:00', updatedAt: '2026-08-01T00:00:00', running: false,
} as unknown as Session)

async function tick(ms = 0) {
  await new Promise(r => setTimeout(r, ms))
}

const q = (host: HTMLElement, sel: string) => host.querySelector(sel) as HTMLElement | null
const menuItem = (text: string) =>
  Array.from(document.querySelectorAll('.task-context-menu .context-menu-item'))
    .find(el => el.textContent?.trim() === text) as HTMLElement | undefined

type ListMode = 'standard' | 'focus' | 'favorite'

async function boot() {
  const pinia = createPinia()
  setActivePinia(pinia)
  const session = row('1')
  const key = cloudGroupKey(session)
  getSpy.mockResolvedValue({
    data: { groups: [{ key, label: 'pa', sessions: [session], total: 1, hasMore: false }] },
  } as any)
  const store = useSessionStore()
  await store.fetchSessions()

  const listModeRef = ref<ListMode>('standard')
  const onListMode = vi.fn()
  const host = document.createElement('div')
  document.body.appendChild(host)
  const app = createApp({
    render: () => h(TaskIndexPanel as any, {
      collapsed: false,
      listMode: listModeRef.value,
      onToggle: () => {},
      onNewTask: () => {},
      'onUpdate:listMode': (mode: ListMode) => { listModeRef.value = mode; onListMode(mode) },
      onNewTaskFromGroup: () => {},
    } as any),
  })
  app.use(pinia)
  app.mount(host)
  await tick()
  return { host, app, listModeRef, onListMode }
}

/** 右键第一层分组头 → 「重命名」→ 在重命名输入框里按 Esc（真实按键：keydown 从输入框冒泡到 document） */
async function renameThenEscape(host: HTMLElement) {
  ;(q(host, '.group-header') as HTMLElement).dispatchEvent(
    new MouseEvent('contextmenu', { bubbles: true, cancelable: true }),
  )
  await tick()
  expect(menuItem('重命名')).toBeTruthy()
  menuItem('重命名')!.click()
  await tick()
  const input = q(host, '.group-rename-input') as HTMLInputElement | null
  expect(input).toBeTruthy()
  input!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
  await tick()
  // 重命名已取消：输入框收起
  expect(q(host, '.group-rename-input')).toBeNull()
}

beforeEach(() => {
  document.body.innerHTML = ''
  getSpy.mockReset()
})

describe('TaskIndexPanel 分组重命名输入框的 Esc', () => {
  it('Esc 只取消重命名，不冒泡成全局回退', async () => {
    const { host, app, listModeRef, onListMode } = await boot()
    const documentKeydown = vi.fn()
    document.addEventListener('keydown', documentKeydown)
    try {
      await renameThenEscape(host)
      // Esc 被输入处理器消费，不再冒泡到 document
      expect(documentKeydown).not.toHaveBeenCalled()
      expect(onListMode).not.toHaveBeenCalled()
      expect(listModeRef.value).toBe('standard')
    } finally {
      document.removeEventListener('keydown', documentKeydown)
      app.unmount()
    }
  })
})
