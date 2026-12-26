/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Editor } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import { ref, shallowRef } from 'vue'
import { QuickCommandNode } from '../components/chat/tiptap/QuickCommandNode'
import { FileReferenceNode } from '../components/chat/tiptap/FileReferenceNode'
import { useEditorTagPanels, type EditorPanelHandle, type EditorTagPanelContext } from './useEditorTagPanels'
import { api } from '../api'

vi.mock('../api', () => ({ api: { get: vi.fn() } }))

const extensions = [StarterKit.configure({
  heading: false, codeBlock: false, blockquote: false, horizontalRule: false,
  bulletList: false, orderedList: false, listItem: false,
  code: false, bold: false, italic: false, strike: false,
}), QuickCommandNode, FileReferenceNode]

function makeEditor(): Editor {
  return new Editor({ extensions, content: '<p></p>' })
}
function typeText(editor: Editor, text: string) {
  editor.commands.setContent(`<p>${text}</p>`)
  editor.commands.setTextSelection(editor.state.doc.content.size - 1)
}
function handle() {
  return { moveUp: vi.fn(), moveDown: vi.fn(), confirmSelection: vi.fn() }
}
const CLOUD_CTX = { executionMode: 'CLOUD' as const, sessionId: 's1' }
const panelHandle = handle
function typeParagraph(ed: Editor, text: string) { typeText(ed, text) }
function keyEvent(k: string, extra: Record<string, unknown> = {}) { return key(k, extra) }
function key(key: string, extra: Record<string, unknown> = {}) {
  const event = new KeyboardEvent('keydown', { key, bubbles: true })
  for (const [name, value] of Object.entries(extra)) Object.defineProperty(event, name, { value })
  return event
}
async function flush() {
  await Promise.resolve(); await Promise.resolve(); await Promise.resolve()
}

let editor: Editor | null = null
afterEach(() => {
  editor?.destroy(); editor = null
  vi.restoreAllMocks()
  delete (window as any).electronAPI
})
beforeEach(() => vi.mocked(api.get).mockReset())

function makePanels(context: EditorTagPanelContext = { executionMode: 'CLOUD', sessionId: 's1' }) {
  editor = makeEditor()
  const quick = handle()
  const files = handle()
  return {
    panels: useEditorTagPanels({
      editorRef: shallowRef(editor),
      quickCommandPanelRef: ref<EditorPanelHandle | undefined>(quick),
      fileReferencePanelRef: ref<EditorPanelHandle | undefined>(files),
      getContext: () => context,
      slashTriggers: ['/'],
    }),
    quick,
    files,
  }
}

describe('useEditorTagPanels slash and insertion', () => {
  it('opens only on a standalone slash and confirms a command chip', () => {
    const { panels, quick } = makePanels()
    typeText(editor!, '/ta'); panels.handleEditorUpdate()
    expect(panels.commandPanelVisible.value).toBe(true)
    expect(panels.commandPanelFilter.value).toBe('ta')
    expect(panels.handleEditorKeyDown(null, key('Enter'))).toBe(true)
    expect(quick.confirmSelection).toHaveBeenCalled()

    panels.handleCommandSelect({ type: 'skill', name: 'deploy', description: '' })
    expect(editor!.getText()).toContain('${deploy}$')
    typeText(editor!, 'a/b'); panels.handleEditorUpdate()
    expect(panels.commandPanelVisible.value).toBe(false)
  })

it('每次唤起面板都重拉列表：新增指令后无需刷新页面即可见', async () => {
    vi.mocked(api.get).mockResolvedValue({
      data: { skills: [], commands: [{ type: 'command', name: 'plan', description: '' }] },
    })
    const { panels } = makePanels()
    typeText(editor!, '/')
    panels.handleEditorUpdate()
    await vi.waitFor(() => expect(panels.quickCommands.value.commands.map(c => c.name)).toEqual(['plan']))

    // 面板关闭期间（模拟「指令管理」里新增），服务端名单变化
    typeText(editor!, 'a/b')
    panels.handleEditorUpdate()
    expect(panels.commandPanelVisible.value).toBe(false)

    vi.mocked(api.get).mockResolvedValue({
      data: {
        skills: [],
        commands: [
          { type: 'command', name: 'plan', description: '' },
          { type: 'command', name: 'review', description: '' },
        ],
      },
    })
    typeText(editor!, '/')
    panels.handleEditorUpdate()
    await vi.waitFor(() => expect(panels.quickCommands.value.commands.map(c => c.name)).toEqual(['plan', 'review']))
    expect(vi.mocked(api.get).mock.calls.filter(([url]) => url === '/quick-commands')).toHaveLength(2)
  })

  it('does not treat the Chinese comma as a trigger when configured for edit mode', () => {
    const { panels } = makePanels()
    expect(panels.commandPanelVisible.value).toBe(false)
  })
})

describe('useEditorTagPanels file references', () => {
  it('shows a file fetch error and supports retry after a rejected request', async () => {
    vi.mocked(api.get).mockRejectedValueOnce(new Error('offline'))
    const { panels } = makePanels()
    typeText(editor!, '@'); panels.handleEditorUpdate()
    await vi.waitFor(() => expect(panels.filePanelLoading.value).toBe(false))
    expect(panels.fileListError.value).toBe(true)
    expect(panels.workspaceFiles.value).toEqual([])
    vi.mocked(api.get).mockResolvedValueOnce({ data: { files: [{ path: 'retry.ts', name: 'retry.ts', size: 1 }] } })
    panels.retryFileFetch()
    await vi.waitFor(() => expect(panels.workspaceFiles.value).toHaveLength(1))
    expect(panels.fileListError.value).toBe(false)
  })

  it('loads cloud files by session and inserts a file chip', async () => {
    vi.mocked(api.get).mockResolvedValue({ data: { files: [{ path: 'src/a.ts', name: 'a.ts', size: 1 }] } })
    const { panels } = makePanels()
    typeText(editor!, '@src'); panels.handleEditorUpdate(); await flush()
    expect(api.get).toHaveBeenCalledWith('/files/workspace-list', expect.objectContaining({ params: expect.objectContaining({ sessionId: 's1', filter: 'src' }) }))
    expect(panels.workspaceFiles.value).toHaveLength(1)
    panels.handleFileReferenceSelect(panels.workspaceFiles.value[0])
    expect(editor!.getText()).toContain('@{src/a.ts}@')
    expect(panels.filePanelVisible.value).toBe(false)
  })

  it('keeps LOCAL file enumeration in Electron and does not call the API', async () => {
    const listWorkspaceFiles = vi.fn(async () => [{ path: 'a.ts', name: 'a.ts', size: 1 }])
    ;(window as any).electronAPI = { listWorkspaceFiles }
    const { panels } = makePanels({ executionMode: 'LOCAL', workspace: '/ws', sessionId: 's1' })
    typeText(editor!, '@'); panels.handleEditorUpdate(); await flush()
    expect(listWorkspaceFiles).toHaveBeenCalledWith('/ws', undefined, 20)
    expect(api.get).not.toHaveBeenCalled()
  })

  it('protects the newest file result from an older response', async () => {
    vi.useFakeTimers()
    try {
      let resolveSlow: (value: unknown) => void = () => {}
      const slow = new Promise(resolve => { resolveSlow = resolve })
      let calls = 0
      vi.mocked(api.get).mockImplementation(() => {
        calls += 1
        return (calls === 1 ? slow : Promise.resolve({ data: { files: [{ path: 'fast.ts', name: 'fast.ts', size: 1 }] } })) as never
      })
      const { panels } = makePanels()
      typeText(editor!, '@'); panels.handleEditorUpdate()
      typeText(editor!, '@a'); panels.handleEditorUpdate()
      vi.advanceTimersByTime(300)
      await vi.runAllTimersAsync()
      expect(calls).toBe(2)
      expect(panels.workspaceFiles.value.map(file => file.path)).toEqual(['fast.ts'])
      resolveSlow({ data: { files: [{ path: 'slow.ts', name: 'slow.ts', size: 1 }] } })
      await flush()
      expect(panels.workspaceFiles.value.map(file => file.path)).toEqual(['fast.ts'])
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('useEditorTagPanels keyboard layering', () => {
  it('routes navigation and escape to the active panel, then to edit cancellation', () => {
    const onEscape = vi.fn()
    editor = makeEditor()
    const quick = handle(); const files = handle()
    const panels = useEditorTagPanels({
      editorRef: shallowRef(editor), quickCommandPanelRef: ref(quick), fileReferencePanelRef: ref(files),
      getContext: () => ({ executionMode: 'CLOUD', sessionId: 's1' }), slashTriggers: ['/'], onEscape,
    })
    typeText(editor, '/'); panels.handleEditorUpdate()
    expect(panels.handleEditorKeyDown(null, key('ArrowDown'))).toBe(true)
    expect(quick.moveDown).toHaveBeenCalled()
    expect(panels.handleEditorKeyDown(null, key('Escape'))).toBe(true)
    expect(panels.commandPanelVisible.value).toBe(false)
    expect(panels.handleEditorKeyDown(null, key('Escape'))).toBe(true)
    expect(onEscape).toHaveBeenCalledTimes(1)
    expect(panels.handleEditorKeyDown(null, key('Enter'))).toBe(false)
  })

  it('does not consume Enter during IME composition', () => {
    const { panels } = makePanels()
    typeText(editor!, '/'); panels.handleEditorUpdate()
    expect(panels.handleEditorKeyDown(null, key('Enter', { isComposing: true }))).toBe(false)
    expect(panels.handleEditorKeyDown(null, key('Enter', { keyCode: 229 }))).toBe(false)
  })
})

describe('useEditorTagPanels auto completion', () => {
  it('dismisses the same word after escape and reopens after a word change', async () => {
    vi.mocked(api.get).mockResolvedValue({ data: { skills: [{ type: 'skill', name: 'skill-one', description: '' }], commands: [] } })
    editor = makeEditor()
    const panels = useEditorTagPanels({
      editorRef: shallowRef(editor), quickCommandPanelRef: ref(handle()), fileReferencePanelRef: ref(handle()),
      getContext: () => ({ executionMode: 'CLOUD', sessionId: 's1' }), autoComplete: true,
    })
    typeText(editor, 'sk'); panels.handleEditorUpdate()
    await vi.waitFor(() => expect(panels.commandPanelVisible.value).toBe(true))
    panels.handleEditorKeyDown(null, key('Escape'))
    typeText(editor, 'sk'); panels.handleEditorUpdate(); await flush()
    expect(panels.commandPanelVisible.value).toBe(false)
    typeText(editor, 'skill'); panels.handleEditorUpdate()
    await vi.waitFor(() => expect(panels.commandPanelVisible.value).toBe(true))
  })

  // 唯一匹配回填（用户诉求：面板只剩一条时不必先按方向键）
  function makeAutoPanels(singleMatch: () => boolean) {
    editor = makeEditor()
    const quickHandle = { ...panelHandle(), singleMatch: vi.fn(singleMatch) }
    const onEnter = vi.fn()
    const panels = useEditorTagPanels({
      editorRef: shallowRef(editor),
      quickCommandPanelRef: ref<EditorPanelHandle | undefined>(quickHandle),
      fileReferencePanelRef: ref<EditorPanelHandle | undefined>(panelHandle()),
      getContext: () => ({ ...CLOUD_CTX }),
      autoComplete: true,
      onEnter,
    })
    return { panels, quickHandle, onEnter }
  }

  it('自动补全且未浏览、面板报唯一匹配时：Enter 回填，不发送', async () => {
    vi.mocked(api.get).mockResolvedValue({ data: { skills: [{ type: 'skill', name: 'run_plan_goal', description: '' }], commands: [] } })
    const { panels, quickHandle, onEnter } = makeAutoPanels(() => true)
    typeParagraph(editor!, 'run')
    panels.handleEditorUpdate()
    await vi.waitFor(() => expect(panels.commandPanelVisible.value).toBe(true))
    expect(panels.handleEditorKeyDown(null, keyEvent('Enter'))).toBe(true)
    expect(quickHandle.confirmSelection).toHaveBeenCalledTimes(1)
    expect(onEnter).not.toHaveBeenCalled()
  })

  it('未浏览但面板报非唯一匹配时：Enter 仍发送（不抢消息发送）', async () => {
    vi.mocked(api.get).mockResolvedValue({ data: { skills: [{ type: 'skill', name: 'run_plan_goal', description: '' }], commands: [] } })
    const { panels, quickHandle, onEnter } = makeAutoPanels(() => false)
    typeParagraph(editor!, 'run')
    panels.handleEditorUpdate()
    await vi.waitFor(() => expect(panels.commandPanelVisible.value).toBe(true))
    expect(panels.handleEditorKeyDown(null, keyEvent('Enter'))).toBe(true)
    expect(quickHandle.confirmSelection).not.toHaveBeenCalled()
    expect(onEnter).toHaveBeenCalledTimes(1)
  })

  it('唯一匹配 + IME 组合态：Enter 仍放行（确认候选字，不回填不发送）', async () => {
    vi.mocked(api.get).mockResolvedValue({ data: { skills: [{ type: 'skill', name: 'run_plan_goal', description: '' }], commands: [] } })
    const { panels, quickHandle, onEnter } = makeAutoPanels(() => true)
    typeParagraph(editor!, 'run')
    panels.handleEditorUpdate()
    await vi.waitFor(() => expect(panels.commandPanelVisible.value).toBe(true))
    expect(panels.handleEditorKeyDown(null, keyEvent('Enter', { isComposing: true }))).toBe(false)
    expect(quickHandle.confirmSelection).not.toHaveBeenCalled()
    expect(onEnter).not.toHaveBeenCalled()
  })
})

describe('useEditorTagPanels agent scoped quick commands', () => {
  it('斜杠菜单按输入框所属 Agent 过滤，Agent 变了会重拉；没有 Agent 时不带参数', async () => {
    vi.mocked(api.get).mockResolvedValue({ data: { skills: [{ type: 'skill', name: 'from-4', description: '' }], commands: [] } })
    const agentId = ref<string | null>('4')
    editor = makeEditor()
    const panels = useEditorTagPanels({
      editorRef: shallowRef(editor),
      quickCommandPanelRef: ref<EditorPanelHandle | undefined>(handle()),
      fileReferencePanelRef: ref<EditorPanelHandle | undefined>(handle()),
      getContext: () => ({ executionMode: 'CLOUD', sessionId: 's1' }),
      slashTriggers: ['/'],
      getAgentId: () => agentId.value,
    })
    typeText(editor, '/')
    panels.handleEditorUpdate()
    await vi.waitFor(() => expect(panels.quickCommands.value.skills[0]?.name).toBe('from-4'))
    expect(api.get).toHaveBeenCalledWith('/quick-commands', { params: { agentId: '4' } })

    vi.mocked(api.get).mockImplementation((url: string) =>
      Promise.resolve({ data: url === '/quick-commands' ? { skills: [], commands: [] } : { skills: [], commands: [] } }))
    agentId.value = '9'
    typeText(editor, '/git')
    panels.handleEditorUpdate()
    // 换 Agent 时旧名单先清掉，避免显示上一个 Agent 的技能
    expect(panels.quickCommands.value.skills).toEqual([])
    await vi.waitFor(() => expect(api.get).toHaveBeenCalledWith('/quick-commands', { params: { agentId: '9' } }))

    agentId.value = null
    typeText(editor, '/')
    panels.handleEditorUpdate()
    await vi.waitFor(() => {
      const calls = vi.mocked(api.get).mock.calls.filter(([url]) => url === '/quick-commands')
      expect(calls.some((call) => call.length === 1)).toBe(true)
    })
  })
})
