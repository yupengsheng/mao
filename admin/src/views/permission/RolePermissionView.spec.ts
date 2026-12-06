import { createApp, defineComponent, h, nextTick, type App } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ElMessageBox } from 'element-plus'
import { api } from '../../api'
import { useAuthStore } from '../../stores/auth'
import RolePermissionView from './RolePermissionView.vue'

vi.mock('element-plus', () => ({
  ElMessage: { success: vi.fn(), warning: vi.fn(), info: vi.fn(), error: vi.fn() },
  ElMessageBox: { confirm: vi.fn() },
}))

vi.mock('../../api', () => ({
  api: {
    get: vi.fn(),
    put: vi.fn(),
    post: vi.fn(),
    delete: vi.fn(),
  },
}))

// 成员弹窗会在页面挂载时就初始化（内部有自己的取数逻辑），测试只关注角色切换，直接替换掉。
vi.mock('./RoleMemberDialog.vue', () => ({
  default: { name: 'RoleMemberDialogStub', render: () => null },
}))

const roles = [
  { id: 1, name: '大数据管理员', code: 'BIGDATA', permissionIds: [1] },
  { id: 2, name: '普通用户', code: 'USER', permissionIds: [2] },
]

const permissions = [
  { id: 1, name: 'Agent 读取', code: 'agent:read' },
  { id: 2, name: 'Agent 写入', code: 'agent:write' },
]

function passthrough() {
  return defineComponent({
    inheritAttrs: false,
    setup(_props, { slots }) {
      return () => h('div', slots.default?.())
    },
  })
}

const cardStub = defineComponent({
  setup(_props, { slots }) {
    return () => h('div', [slots.header?.(), slots.default?.()])
  },
})

const tableStub = defineComponent({
  props: { data: { type: Array, default: () => [] } },
  emits: ['row-click'],
  setup(props, { emit, expose }) {
    expose({ clearSelection() {} })
    return () => h('div', { class: 'role-table' }, (props.data as Array<Record<string, unknown>>).map((row) => h(
      'button',
      {
        type: 'button',
        class: 'role-row',
        onClick: () => emit('row-click', row),
      },
      String(row.name ?? ''),
    )))
  },
})

/** 权限勾选桩：暴露当前值，并提供一次“追加勾选”以制造未保存草稿。 */
const checkboxGroupStub = defineComponent({
  props: { modelValue: { type: Array, default: () => [] } },
  emits: ['update:model-value'],
  setup(props, { emit }) {
    return () => h(
      'div',
      { class: 'perm-group', 'data-selected': (props.modelValue as number[]).join(',') },
      [h('button', {
        type: 'button',
        class: 'add-perm',
        onClick: () => emit('update:model-value', [...(props.modelValue as number[]), 99]),
      }, '追加勾选')],
    )
  },
})

const mounted: Array<{ app: App; root: HTMLElement }> = []

const ElSelectStub = defineComponent({
  props: ['modelValue', 'placeholder'],
  emits: ['update:modelValue', 'visible-change'],
  setup(props, { emit }) {
    return () => {
      const agent = String(props.placeholder ?? '').includes('Agent')
      const shown = Array.isArray(props.modelValue)
        ? (props.modelValue as unknown[]).join(',')
        : String(props.modelValue ?? '')
      return h('div', { class: 'el-select', 'data-placeholder': props.placeholder, 'data-value': shown }, [
        h('button', {
          type: 'button',
          class: agent ? 'pick-agents' : 'pick-skill',
          onClick: () => emit('update:modelValue', agent ? [7, 8] : 'bigdata-admin-cli'),
        }, '选择'),
      ])
    }
  },
})

function selectValue(root: HTMLElement, placeholder: string): string | null {
  const node = root.querySelector(`.el-select[data-placeholder="${placeholder}"]`)
  return node?.getAttribute('data-value') ?? null
}

async function flush() {
  for (let i = 0; i < 4; i += 1) {
    await Promise.resolve()
    await nextTick()
  }
}

async function mountView(): Promise<HTMLElement> {
  vi.mocked(api.get).mockImplementation(async (url: string) => {
    if (url === '/roles') return { data: roles } as never
    if (url === '/permissions') return { data: permissions } as never
    return { data: [] } as never
  })

  const pinia = createPinia()
  setActivePinia(pinia)
  useAuthStore().user = {
    id: 1,
    username: 'admin',
    displayName: '管理员',
    email: '',
    avatarUrl: '',
    authSource: 'LOCAL',
    permissions: ['role:write'],
    isAdmin: true,
  }

  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/', component: { render: () => null } }],
  })

  const root = document.createElement('div')
  document.body.appendChild(root)
  const app = createApp(RolePermissionView)
  app.use(pinia)
  app.use(router)
  app.directive('loading', {})
  for (const name of [
    'el-row', 'el-col', 'el-button', 'el-icon', 'el-empty', 'el-input',
    'el-collapse', 'el-collapse-item', 'el-checkbox', 'el-form', 'el-form-item',
    'el-tag', 'el-dialog', 'el-tabs', 'el-tab-pane', 'el-option',
  ]) app.component(name, passthrough())
  app.component('el-card', cardStub)
  app.component('el-table', tableStub)
  app.component('el-select', ElSelectStub)
  // 列的默认插槽是作用域插槽，不带 row 渲染会在解构时抛错；行点击由表格桩自己画。
  app.component('el-table-column', { setup: () => () => null })
  app.component('el-checkbox-group', checkboxGroupStub)
  app.mount(root)
  mounted.push({ app, root })
  await router.isReady()
  await flush()
  return root
}

function clickRow(root: HTMLElement, name: string) {
  const button = Array.from(root.querySelectorAll('button.role-row'))
    .find((item) => item.textContent === name) as HTMLButtonElement | undefined
  if (!button) throw new Error(`找不到角色行：${name}`)
  button.dispatchEvent(new MouseEvent('click', { bubbles: true }))
}

function selectedPermissions(root: HTMLElement): string {
  return root.querySelector('.perm-group')?.getAttribute('data-selected') ?? ''
}

function savePermissionText(root: HTMLElement): string {
  // el-button 用 passthrough 桩渲染成 div，取最内层承载文案的节点。
  const label = Array.from(root.querySelectorAll('*'))
    .filter((item) => item.children.length === 0 && (item.textContent ?? '').includes('保存权限'))
    .pop()
  return label?.textContent?.trim() ?? ''
}

beforeEach(() => {
  vi.clearAllMocks()
})

afterEach(() => {
  for (const item of mounted.splice(0)) {
    item.app.unmount()
    item.root.remove()
  }
  document.body.innerHTML = ''
})

describe('RolePermissionView 角色切换草稿', () => {
  it('切换左侧角色时丢掉上一角色未保存的权限勾选', async () => {
    const root = await mountView()
    expect(selectedPermissions(root)).toBe('1')
    expect(savePermissionText(root)).toBe('保存权限')

    root.querySelector<HTMLButtonElement>('.add-perm')?.click()
    await nextTick()
    expect(selectedPermissions(root)).toBe('1,99')
    expect(savePermissionText(root)).toBe('保存权限*')

    expect(vi.mocked(ElMessageBox.confirm)).not.toHaveBeenCalled()
    clickRow(root, '普通用户')
    await flush()

    expect(vi.mocked(ElMessageBox.confirm)).toHaveBeenCalledTimes(1)
    expect(selectedPermissions(root)).toBe('2')
    expect(savePermissionText(root)).toBe('保存权限')
  })

  it('重复点击当前角色不清空未保存的勾选', async () => {
    const root = await mountView()
    root.querySelector<HTMLButtonElement>('.add-perm')?.click()
    await nextTick()
    expect(selectedPermissions(root)).toBe('1,99')

    clickRow(root, '大数据管理员')
    await flush()

    expect(vi.mocked(ElMessageBox.confirm)).not.toHaveBeenCalled()
    expect(selectedPermissions(root)).toBe('1,99')
    expect(savePermissionText(root)).toBe('保存权限*')
  })

  it('取消未保存确认时留在当前角色并保留勾选', async () => {
    const root = await mountView()
    root.querySelector<HTMLButtonElement>('.add-perm')?.click()
    await nextTick()
    vi.mocked(ElMessageBox.confirm).mockRejectedValueOnce(new Error('cancel'))

    clickRow(root, '普通用户')
    await flush()

    expect(vi.mocked(ElMessageBox.confirm)).toHaveBeenCalledTimes(1)
    expect(selectedPermissions(root)).toBe('1,99')
    expect(root.querySelector('strong')?.textContent).toBe('大数据管理员')
    expect(savePermissionText(root)).toBe('保存权限*')
  })
})

describe('角色技能添加草稿', () => {
  it('切换左侧角色时清空技能和 Agent 多选', async () => {
    const root = await mountView()
    expect(selectValue(root, '选择 Agent，可多选')).toBe('')

    root.querySelector<HTMLButtonElement>('.pick-skill')?.click()
    root.querySelector<HTMLButtonElement>('.pick-agents')?.click()
    await nextTick()
    expect(selectValue(root, '选择技能')).toBe('bigdata-admin-cli')
    expect(selectValue(root, '选择 Agent，可多选')).toBe('7,8')

    clickRow(root, '大数据管理员')
    await nextTick()
    expect(selectValue(root, '选择 Agent，可多选')).toBe('7,8')

    clickRow(root, '普通用户')
    await flush()
    expect(selectValue(root, '选择技能')).toBe('')
    expect(selectValue(root, '选择 Agent，可多选')).toBe('')
  })
})