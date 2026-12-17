/**
 * @vitest-environment jsdom
 */
// useEditor 的 onBeforeUnmount 在 ChatInput 后续钩子之前执行 destroy()。
// 测试真实挂载组件，验证输入组件在该生命周期顺序下仍保存 HTML 草稿。
import { createApp, h, nextTick, ref } from 'vue'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useDraftStore } from '../../stores/draft'

vi.mock('element-plus', () => ({
  ElMessage: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
}))

vi.mock('./QuickCommandPanel.vue', () => ({ default: { name: 'QuickCommandPanel', render: () => null } }))
vi.mock('./FileReferencePanel.vue', () => ({ default: { name: 'FileReferencePanel', render: () => null } }))
vi.mock('./ChatNewTaskConfigBar.vue', () => ({ default: { name: 'ChatNewTaskConfigBar', render: () => null } }))
vi.mock('./ChatPendingFileList.vue', () => ({ default: { name: 'ChatPendingFileList', render: () => null } }))
vi.mock('./ChatInputToolbar.vue', () => ({ default: { name: 'ChatInputToolbar', render: () => null } }))
vi.mock('./ChatMobileConfigRow.vue', () => ({ default: { name: 'ChatMobileConfigRow', render: () => null } }))
vi.mock('./ImageAnnotatorDialog.vue', () => ({ default: { name: 'ImageAnnotatorDialog', render: () => null } }))

import ChatInput from './ChatInput.vue'

interface ChatInputApi {
  clearInput: () => void
  restoreContent: (text: string, files: File[], quotes?: Array<{ id: string; text: string; truncated: boolean }>) => void
  getPlainText: () => string
}

function installDomShims() {
  if (typeof window.matchMedia !== 'function') {
    window.matchMedia = ((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    })) as typeof window.matchMedia
  }
  if (typeof document.elementFromPoint !== 'function') {
    document.elementFromPoint = () => null
  }
}

function mountInput(pinia: Pinia, draftKey: string, props: Partial<InstanceType<typeof ChatInput>['$props']> = {}) {
  installDomShims()
  const el = document.createElement('div')
  document.body.appendChild(el)
  const key = ref<string | null>(draftKey)
  const exposed: { api: ChatInputApi | null } = { api: null }
  const app = createApp({
    setup() {
      return () => h(ChatInput, {
        ...props,
        draftKey: key.value,
        ref: (value: unknown) => {
          exposed.api = value as ChatInputApi | null
        },
      })
    },
  })
  app.use(pinia)
  app.config.warnHandler = () => {}
  app.mount(el)
  const area = () => el.querySelector('.textarea-area') as HTMLElement
  return {
    api: () => exposed.api,
    area,
    dropFile(file: File) {
      const event = new Event('drop', { bubbles: true, cancelable: true })
      Object.defineProperty(event, 'dataTransfer', {
        value: { files: [file], types: [], getData: () => '' },
      })
      area().dispatchEvent(event)
    },
    setDraftKey(value: string | null) {
      key.value = value
    },
    async settle() {
      await nextTick()
      await nextTick()
    },
    destroy() {
      app.unmount()
      el.remove()
    },
  }
}

describe('ChatInput 草稿换行与生命周期', () => {
  let pinia: Pinia

  beforeEach(() => {
    pinia = createPinia()
    setActivePinia(pinia)
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test')
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
  })

  afterEach(() => {
    vi.restoreAllMocks()
    document.body.innerHTML = ''
  })

  it('真实卸载前保存 HTML，返回后多行正文仍是多行', async () => {
    const first = mountInput(pinia, 's:1')
    await first.settle()
    first.api()?.restoreContent('1\n2\n3', [])
    await first.settle()
    first.destroy()

    const store = useDraftStore()
    expect(store.getDraft('s:1')?.text).toBe('1\n2\n3')
    expect(store.getDraft('s:1')?.html).toBe('<p>1<br>2<br>3</p>')

    const second = mountInput(pinia, 's:1')
    await second.settle()
    expect(second.api()?.getPlainText()).toBe('1\n2\n3')
    second.destroy()
  })

  it('后台期间输入可用，独立按钮发出整任务停止', async () => {
    const onStopTask = vi.fn()
    const input = mountInput(pinia, 's:9', {
      onStopTask,
      dispatch: {
        sessionId: 9, revision: 1, mainState: 'IDLE', activeChildren: 2, unhandledResults: 0,
        queuePausedReason: 'CHILDREN_ACTIVE', queuedCount: 1, canSendNow: true, canStopTask: true,
      },
    })
    await input.settle()
    expect(document.body.textContent).toContain('2 个子代理正在后台执行')
    const button = document.querySelector<HTMLButtonElement>('.dispatch-hint button')!
    expect(button.textContent).toBe('停止')
    button.click()
    expect(onStopTask).toHaveBeenCalledTimes(1)
    input.api()?.restoreContent('不要发布生产', [])
    expect(input.api()?.getPlainText()).toBe('不要发布生产')
    input.destroy()
  })

  it('后台任务中断时同时给出「继续任务」与「忽略」两个出口', async () => {
    const onResumeTask = vi.fn()
    const onStopTask = vi.fn()
    const input = mountInput(pinia, 's:9', {
      onResumeTask,
      onStopTask,
      dispatch: {
        sessionId: 9, revision: 1, mainState: 'IDLE', activeChildren: 0, unhandledResults: 1,
        queuePausedReason: 'RECOVERY_REQUIRED', queuedCount: 1, canSendNow: true, canStopTask: true,
      },
    })
    await nextTick()
    expect(document.body.textContent).toContain('后台任务中断，需要你选择继续或停止')
    const buttons = [...document.querySelectorAll<HTMLButtonElement>('.dispatch-hint button')]
    expect(buttons.map(button => button.textContent)).toEqual(['继续任务', '忽略'])
    // 「继续」不能被渲染成危险操作，且是正向出口
    expect(buttons[0].classList.contains('resume')).toBe(true)
    buttons[0].click()
    expect(onResumeTask).toHaveBeenCalledTimes(1)
    expect(onStopTask).not.toHaveBeenCalled()
    // 连点只发起一次
    buttons[0].click()
    expect(onResumeTask).toHaveBeenCalledTimes(1)
    input.destroy()
  })

  it('已经存成纯文本的历史草稿恢复时修复换行和空行', async () => {
    const store = useDraftStore()
    store.setDraft('s:1', { html: '1\n\n2', text: '1\n\n2', files: [] })
    const view = mountInput(pinia, 's:1')
    await view.settle()
    expect(view.api()?.getPlainText()).toBe('1\n\n2')
    view.destroy()
    expect(store.getDraft('s:1')?.html).toBe('<p>1<br><br>2</p>')
  })

  it('切换 draftKey 时先保存旧槽位且不串到新槽位', async () => {
    const view = mountInput(pinia, 's:1')
    await view.settle()
    view.api()?.restoreContent('旧槽位\n第二行', [])
    await view.settle()
    view.setDraftKey('s:2')
    await view.settle()

    const store = useDraftStore()
    expect(store.getDraft('s:1')?.text).toBe('旧槽位\n第二行')
    expect(view.api()?.getPlainText()).toBe('')

    view.api()?.restoreContent('新槽位', [])
    await view.settle()
    view.setDraftKey('s:1')
    await view.settle()
    expect(view.api()?.getPlainText()).toBe('旧槽位\n第二行')
    expect(store.getDraft('s:2')?.text).toBe('新槽位')
    view.destroy()
  })

  it('清空后再卸载不会把已清除草稿复活', async () => {
    const view = mountInput(pinia, 's:1')
    await view.settle()
    view.api()?.restoreContent('待清空', [])
    await view.settle()
    view.api()?.clearInput()
    view.destroy()
    expect(useDraftStore().getDraft('s:1')).toBeUndefined()
  })

  it('输入后清空，再拖入无文字文件，卸载时仍保存附件草稿', async () => {
    const view = mountInput(pinia, 's:1')
    await view.settle()
    view.api()?.restoreContent('旧文字', [])
    await view.settle()
    view.api()?.clearInput()
    view.dropFile(new File(['file'], 'note.txt', { type: 'text/plain' }))
    await view.settle()
    view.destroy()

    const draft = useDraftStore().getDraft('s:1')
    expect(draft?.text).toBe('')
    expect(draft?.files[0]?.file.name).toBe('note.txt')
  })

  it('restoreContent 空文本加图片后卸载时保存图片草稿', async () => {
    const view = mountInput(pinia, 's:1')
    await view.settle()
    view.api()?.restoreContent('', [new File(['image'], 'shot.png', { type: 'image/png' })])
    await view.settle()
    view.destroy()

    const draft = useDraftStore().getDraft('s:1')
    expect(draft?.text).toBe('')
    expect(draft?.files[0]?.file.name).toBe('shot.png')
  })

  it('清空后新增文本再卸载时保留新草稿', async () => {
    const view = mountInput(pinia, 's:1')
    await view.settle()
    view.api()?.restoreContent('旧文字', [])
    await view.settle()
    view.api()?.clearInput()
    view.api()?.restoreContent('新文字\n第二行', [])
    await view.settle()
    view.destroy()

    expect(useDraftStore().getDraft('s:1')?.text).toBe('新文字\n第二行')
  })

  it('清空后新增引用再卸载时保留引用草稿', async () => {
    const view = mountInput(pinia, 's:1')
    await view.settle()
    view.api()?.restoreContent('旧文字', [])
    await view.settle()
    view.api()?.clearInput()
    view.api()?.restoreContent('', [], [{ id: 'q1', text: '新引用', truncated: false }])
    await view.settle()
    view.destroy()

    expect(useDraftStore().getDraft('s:1')?.quotes).toEqual([
      { id: 'q1', text: '新引用', truncated: false },
    ])
  })

  it('clear 后立即卸载不会恢复旧草稿', async () => {
    const store = useDraftStore()
    store.setDraft('s:1', {
      html: '<p>旧文字</p>',
      text: '旧文字',
      files: [],
    })
    const view = mountInput(pinia, 's:1')
    await view.settle()
    view.api()?.clearInput()
    view.destroy()

    expect(store.getDraft('s:1')).toBeUndefined()
  })
})
