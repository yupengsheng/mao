// GitManagerPanel 顶部刷新按钮回归（0.0.373）：
// 原「获取远端更新」文本按钮与变更工具栏 ↻ 合并为状态条上一个刷新图标——
// - 有远端：先显式 fetch --prune（run('fetch')，toast + 活动审计），再全量刷新
//   （仓库列表 + 远端状态 + 已加载的历史/分支/Stash 视图）；
// - 未配置远端：按钮仍可用，跳过 fetch 退化为纯本地刷新（对应原工具栏 ↻ 的能力，
//   原 fetch 按钮在该场景禁用，合并后不能丢失这个入口）；
// - 非 git 仓库：按钮禁用并直接在 title 说明原因。
// @vitest-environment jsdom
import { createApp, h, nextTick } from 'vue'
import { describe, expect, it, vi, beforeEach } from 'vitest'

const info = vi.hoisted(() => ({
  confirm: vi.fn(),
}))

const state = vi.hoisted(() => ({
  status: null as any,
  loading: false,
  files: [] as Array<{ path: string; changeType: string }>,
  stagedFiles: [] as Array<{ path: string; changeType: string }>,
  stagingSupported: false,
  calls: [] as string[],
  callArgs: [] as unknown[][],
  selectedRepoPath: '',
  operationsProvider: null as { value: any } | null,
  // GitChangeList 桩收到的 props（断言两分区接线）
  changeListProps: null as Record<string, any> | null,
  refreshReposCalls: 0,
  refreshRemoteCalls: 0,
  refreshLoadedViewsCalls: 0,
  isRootGit: false,
  multiRepoMode: false,
  requestReady: true,
  reposLoading: false,
  reposError: '',
  statusProvider: null as { value: any } | null,
  managerProvider: null as { value: any } | null,
  requestReadyRef: null as { value: boolean } | null,
  reposLoadingRef: null as { value: boolean } | null,
  reposErrorRef: null as { value: string } | null,
  tooltips: [] as string[],
  // 新建合并请求弹窗打开前的两份懒加载计数（入口用例断言）
  loadBranchesCalls: 0,
  loadRemotesCalls: 0,
}))

// element-plus 只桩到本组件用到的三件：ElMessage（toast）、ElTooltip（透传渲染，content 收集到 state.tooltips）、ElMessageBox（提交确认框）
vi.mock('element-plus', () => ({
  ElMessage: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
  ElMessageBox: { confirm: info.confirm },
  ElTooltip: {
    name: 'ElTooltip',
    props: ['content'],
    setup(props: any, { slots }: any) {
      state.tooltips.push(props?.content ?? '')
      return () => slots.default?.() ?? null
    },
  },
}))

// ---- mock 子视图（断言只关心状态条按钮）----
vi.mock('../task/GitChangeList.vue', async () => {
  const { h } = await import('vue')
  return {
    default: {
      name: 'GitChangeList',
      props: {
        loading: Boolean,
        files: Array,
        stagedFiles: Array,
        stagingSupported: Boolean,
        showStageActions: Boolean,
        operation: String,
        twoStepCommit: Boolean,
      },
      emits: ['stage', 'unstage', 'generate-commit-message', 'commit-with-message', 'update:commit-message'],
      setup(props: any, { emit }: any) {
        return () => {
          state.changeListProps = props
          return h('div', { class: 'git-change-list-stub' }, [
            props.loading ? '加载中' : '',
            h('button', { class: 'mock-stage-all', onClick: () => emit('stage', null) }),
            h('button', { class: 'mock-unstage-all', onClick: () => emit('unstage', null) }),
            h('button', { class: 'mock-generate', onClick: () => emit('generate-commit-message') }),
            h('button', { class: 'mock-set-draft', onClick: () => emit('update:commit-message', 'feat: 暂存提交') }),
            h('button', { class: 'mock-commit', onClick: () => emit('commit-with-message') }),
          ])
        }
      },
    },
  }
})
vi.mock('./GitHistoryView.vue', () => ({ default: { name: 'GitHistoryView', render() { return null } } }))
vi.mock('./GitBranchesView.vue', () => ({ default: { name: 'GitBranchesView', render() { return null } } }))
vi.mock('./GitStashView.vue', () => ({ default: { name: 'GitStashView', render() { return null } } }))
vi.mock('./GitCompareView.vue', async () => {
  const { h } = await import('vue')
  return { default: { name: 'GitCompareView', render() { return h('div', { class: 'git-compare-stub' }) } } }
})

// 新建合并请求弹窗：记录 visible 的桩（入口断言只关心开关与懒加载调用）
vi.mock('./CreateMergeRequestDialog.vue', async () => {
  const { h } = await import('vue')
  return {
    default: {
      name: 'CreateMergeRequestDialog',
      props: ['visible'],
      emits: ['close', 'push', 'retry-branches', 'retry-remotes'],
      setup(props: any) {
        return () => h('div', {
          class: 'merge-request-stub',
          'data-visible': String(!!props.visible),
        })
      },
    },
  }
})

// ---- mock composables：真实实现返回 ref，mock 也要用真 ref（异步工厂里取 vue）----
vi.mock('../../composables/useGitRepos', async () => {
  const { ref } = await import('vue')
  return {
    useGitRepos: () => {
      const requestReady = ref(state.requestReady)
      const loading = ref(state.reposLoading)
      const error = ref(state.reposError)
      state.requestReadyRef = requestReady
      state.reposLoadingRef = loading
      state.reposErrorRef = error
      return {
        repos: ref([]),
        isRootGit: ref(state.isRootGit),
        multiRepoMode: ref(state.multiRepoMode),
        requestReady,
        loading,
        error,
        selectedRepoPath: ref(state.selectedRepoPath),
        selectedRepo: ref(null),
        refresh: async () => { state.refreshReposCalls += 1 },
        selectRepo: () => {},
      }
    },
  }
})

vi.mock('../../composables/useGitStatus', async () => {
  const { ref } = await import('vue')
  return {
    useGitStatus: (providerRef: { value: any }) => {
      state.statusProvider = providerRef
      return {
        loading: ref(state.loading),
        error: ref(null),
        status: ref(state.status),
        files: ref(state.files),
        stagedFiles: ref(state.stagedFiles),
        unstagedFiles: ref(state.files),
        stagingSupported: ref(state.stagingSupported),
        remoteLoading: ref(false),
        refreshRemote: async () => { state.refreshRemoteCalls += 1 },
        refreshWithRemoteConfirmation: async () => { state.refreshRemoteCalls += 1 },
      }
    },
  }
})

vi.mock('../../composables/useGitManager', async () => {
  const { ref } = await import('vue')
  return {
    useGitManager: (providerRef: { value: any }) => {
      state.managerProvider = providerRef
      return {
        // 真实实现里 activeView 是 ref：子导航点击会赋值，mock 也必须是 ref
        activeView: ref('changes'),
        logEntries: [], logLoading: false, logError: '', logExhausted: false,
        expandedCommit: null, commitFiles: [], commitFilesLoading: false,
        loadMoreLog: async () => {}, retryLog: async () => {}, toggleCommit: async () => {},
        branches: [], branchesLoading: false, branchesError: '',
        loadBranches: async () => { state.loadBranchesCalls += 1 },
        compareBase: ref(''), compareTarget: ref(''), compareResult: ref(null),
        compareLoading: ref(false), compareError: ref(''), loadCompare: async () => {},
        stashes: [], stashesLoading: false, stashesError: '', loadStashes: async () => {},
        remotes: ref([]), remotesLoading: ref(false), remotesError: ref(''),
        loadRemotes: async () => { state.loadRemotesCalls += 1 },
        refreshLoadedViews: async () => { state.refreshLoadedViewsCalls += 1 },
      }
    },
  }
})

vi.mock('../../composables/useGitOperations', async () => {
  const { ref } = await import('vue')
  return {
    useGitOperations: (providerRef: { value: any }) => {
      state.operationsProvider = providerRef
      return {
        operation: ref(null),
        run: async (op: string, ...args: unknown[]) => {
          state.calls.push(op)
          state.callArgs.push(args)
          return { success: true, message: '远端已更新' }
        },
      }
    },
  }
})

import GitManagerPanel from './GitManagerPanel.vue'

function mountPanel(_unused?: unknown, provider: any = {}) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const app = createApp({
    render: () => h(GitManagerPanel as any, { sessionId: 's1', gitProvider: provider } as any),
  })
  app.mount(host)
  return { host, app }
}

const statusBtn = (host: HTMLElement, label: string) =>
  host.querySelector(`button.git-status-btn[aria-label="${label}"]`) as HTMLButtonElement | null

const mergeRequestVisible = (host: HTMLElement) =>
  host.querySelector('.merge-request-stub')?.getAttribute('data-visible') === 'true'

const refreshBtn = (host: HTMLElement) => statusBtn(host, '刷新 Git 状态')

/** 点击后链路是多段 await（fetch → 仓库列表 → 远端状态 → 视图），多轮宏任务排空 */
const settle = async () => {
  for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setTimeout(resolve, 0))
}

beforeEach(() => {
  document.body.innerHTML = ''
  state.status = null
  state.loading = false
  state.files = []
  state.stagedFiles = []
  state.stagingSupported = false
  state.calls = []
  state.callArgs = []
  state.selectedRepoPath = ''
  state.operationsProvider = null
  state.changeListProps = null
  info.confirm.mockReset()
  state.refreshReposCalls = 0
  state.refreshRemoteCalls = 0
  state.refreshLoadedViewsCalls = 0
  state.loadBranchesCalls = 0
  state.loadRemotesCalls = 0
  state.isRootGit = false
  state.multiRepoMode = false
  state.requestReady = true
  state.reposLoading = false
  state.reposError = ''
  state.statusProvider = null
  state.managerProvider = null
  state.requestReadyRef = null
  state.reposLoadingRef = null
  state.reposErrorRef = null
  state.tooltips = []
})

describe('GitManagerPanel 仓库扫描就绪态', () => {
  it('未 ready 时将 null provider 传给状态与管理器，显示加载态，成功后恢复 provider', async () => {
    state.requestReady = false
    state.reposLoading = true
    const { host, app } = mountPanel()

    expect(state.statusProvider?.value).toBeNull()
    expect(state.managerProvider?.value).toBeNull()
    expect(host.querySelector('.git-change-list-stub')?.textContent).toContain('加载中')

    state.reposLoadingRef!.value = false
    state.reposErrorRef!.value = '扫描 Git 仓库失败'
    await nextTick()
    expect(host.textContent).toContain('识别工作区 Git 仓库失败：扫描 Git 仓库失败')
    expect(host.querySelector('.git-retry')).not.toBeNull()

    ;(host.querySelector('.git-retry') as HTMLButtonElement).click()
    await nextTick()
    expect(state.refreshReposCalls).toBe(1)

    state.reposErrorRef!.value = ''
    state.requestReadyRef!.value = true
    await nextTick()
    expect(state.statusProvider?.value).toBeTruthy()
    expect(state.managerProvider?.value).toBeTruthy()
    app.unmount()
  })
})

describe('GitManagerPanel 顶部刷新按钮', () => {
  it('有远端：点击先显式 fetch --prune，再全量刷新各面板', async () => {
    state.status = { isGit: true, branch: 'main', hasRemote: true }
    const { host, app } = mountPanel()
    const btn = refreshBtn(host)!
    expect(btn.disabled).toBe(false)
    expect(btn.title).toContain('fetch --prune')

    btn.click()
    await settle()
    expect(state.calls).toEqual(['fetch'])
    expect(state.refreshReposCalls).toBe(1)
    expect(state.refreshRemoteCalls).toBe(1)
    expect(state.refreshLoadedViewsCalls).toBe(1)
    app.unmount()
  })

  it('未配置远端：按钮可用，点击只做本地刷新不 fetch', async () => {
    state.status = { isGit: true, branch: 'main', hasRemote: false }
    const { host, app } = mountPanel()
    const btn = refreshBtn(host)!
    expect(btn.disabled).toBe(false)
    expect(btn.title).toBe('刷新 Git 状态')

    btn.click()
    await settle()
    expect(state.calls).toEqual([])
    expect(state.refreshReposCalls).toBe(1)
    expect(state.refreshRemoteCalls).toBe(1)
    expect(state.refreshLoadedViewsCalls).toBe(1)
    app.unmount()
  })

  it('非 git 仓库：按钮禁用并说明原因', () => {
    state.status = { isGit: false }
    const { host, app } = mountPanel()
    const btn = refreshBtn(host)!
    expect(btn.disabled).toBe(true)
    expect(btn.title).toBe('当前目录不是 Git 仓库')
    app.unmount()
  })
})

// 仓库区显隐回归（0.0.375）：工作区自身即 git 仓库时（isRootGit，后端不再扫子目录），
// 它是唯一仓库，顶部徽章只是重复工作区名——整行不渲染；仅多仓库工作区
// （工作区非 git、一级子目录含 git 仓库）才渲染仓库下拉选择器。
describe('GitManagerPanel 仓库区显隐', () => {
  it('工作区自身即 git 仓库：不渲染仓库徽章行', () => {
    state.status = { isGit: true, branch: 'main', hasRemote: true, repoRoot: '/ws/mao' }
    state.isRootGit = true
    const { host, app } = mountPanel()
    expect(host.querySelector('.git-repo-badge-row')).toBeNull()
    app.unmount()
  })

  it('多仓库工作区：仍渲染仓库下拉选择行', () => {
    state.status = { isGit: true, branch: 'dev', hasRemote: true }
    state.multiRepoMode = true
    const { host, app } = mountPanel()
    expect(host.querySelector('.git-repo-select-row')).not.toBeNull()
    expect(host.querySelector('.git-repo-badge-row')).toBeNull()
    app.unmount()
  })
})

// 同步入口上移回归（0.0.376）：拉取 / 推送从变更工具栏收敛到顶部状态条，与 ↻ 并排，
// 禁用原因与侧边栏工具栏同一口径（utils/git-manager 的 gitPull/gitPushDisabledReason）。
describe('GitManagerPanel 顶部拉取 / 推送按钮', () => {
  const fullStatus = {
    isGit: true,
    branch: 'main',
    hasRemote: true,
    remoteStatusAvailable: true,
    upstream: 'origin/main',
    behindCount: 2,
    hasHead: true,
    hasCommitsToPush: true,
  }

  it('状态条上拉取 / 推送 / 新建合并请求 / 刷新四个图标按钮并排，均在 git 仓库时渲染', () => {
    state.status = { ...fullStatus }
    const { host, app } = mountPanel()
    const labels = [...host.querySelectorAll('.git-status-actions button')].map((b) => b.getAttribute('aria-label'))
    expect(labels).toEqual(['拉取代码', '推送代码', '新建合并请求', '刷新 Git 状态'])
    app.unmount()
  })

  it('新建合并请求按钮：有 upstream 可点，点击后打开弹窗并补齐懒加载数据', async () => {
    state.status = { ...fullStatus }
    const { host, app } = mountPanel()
    const btn = statusBtn(host, '新建合并请求')!
    expect(btn.disabled).toBe(false)
    btn.click()
    await settle()
    expect(mergeRequestVisible(host)).toBe(true)
    expect(state.loadBranchesCalls).toBe(1)
    expect(state.loadRemotesCalls).toBe(1)
    app.unmount()
  })

  it('无 upstream 时新建合并请求置灰且 tooltip 说明先推送', () => {
    state.status = { ...fullStatus, upstream: undefined }
    const { host, app } = mountPanel()
    const btn = statusBtn(host, '新建合并请求')!
    expect(btn.disabled).toBe(true)
    expect(state.tooltips).toContain('当前分支未配置远端跟踪分支，请先推送后再新建合并请求')
    app.unmount()
  })

  it('点击拉取 / 推送触发对应写操作，并带一次全量刷新', async () => {
    state.status = { ...fullStatus }
    const { host, app } = mountPanel()
    statusBtn(host, '拉取代码')!.click()
    await settle()
    statusBtn(host, '推送代码')!.click()
    await settle()
    expect(state.calls).toEqual(['pull', 'push'])
    expect(state.refreshReposCalls).toBe(2)
    expect(state.refreshLoadedViewsCalls).toBe(2)
    app.unmount()
  })

  it('没有可拉取更新 / 无可推送提交时按钮禁用并说明原因', () => {
    state.status = { ...fullStatus, behindCount: 0, hasCommitsToPush: false }
    const { host, app } = mountPanel()
    const pull = statusBtn(host, '拉取代码')!
    const push = statusBtn(host, '推送代码')!
    expect(pull.disabled).toBe(true)
    expect(push.disabled).toBe(true)
    expect(state.tooltips).toContain('没有可拉取的更新')
    expect(state.tooltips).toContain('没有可推送的提交')
    app.unmount()
  })

  it('未配置 upstream / 远端状态未确认时按钮禁用并说明原因', () => {
    state.status = { ...fullStatus, upstream: undefined, remoteStatusAvailable: false, remoteStatusError: 'fetch 失败' }
    const { host, app } = mountPanel()
    const pull = statusBtn(host, '拉取代码')!
    const push = statusBtn(host, '推送代码')!
    expect(pull.disabled).toBe(true)
    expect(push.disabled).toBe(true)
    expect(state.tooltips).toContain('fetch 失败')
    app.unmount()
  })

  it('非 git 仓库：同步按钮不渲染，刷新按钮仍在并禁用说明原因', () => {
    state.status = { isGit: false }
    const { host, app } = mountPanel()
    for (const label of ['拉取代码', '推送代码']) {
      expect(statusBtn(host, label), label).toBeNull()
    }
    const refresh = refreshBtn(host)!
    expect(refresh.disabled).toBe(true)
    expect(refresh.title).toBe('当前目录不是 Git 仓库')
    app.unmount()
  })
})

// 对比视图入口（0.0.376）：子导航第五项「对比」，点击切到 GitCompareView。
describe('GitManagerPanel 对比视图入口', () => {
  it('子导航含第五项「对比」，点击切到对比视图', async () => {
    const { host, app } = mountPanel()
    const labels = [...host.querySelectorAll('.git-subnav-btn')].map(b => (b.textContent || '').trim())
    expect(labels).toEqual(['变更', '历史', '分支', 'Stash', '对比'])

    const compareBtn = [...host.querySelectorAll('.git-subnav-btn')]
      .find(b => (b.textContent || '').trim() === '对比') as HTMLButtonElement
    compareBtn.click()
    await nextTick()
    expect(host.querySelector('.git-compare-stub')).not.toBeNull()
    app.unmount()
  })
})

// ===== 暂存区：两分区接线、暂存 / 取消暂存、提交与生成 scope =====
const STAGED_FILE = { path: 'staged.txt', changeType: 'MODIFIED' }
const UNSTAGED_FILE = { path: 'unstaged.txt', changeType: 'MODIFIED' }

const mockBtn = (host: HTMLElement, cls: string) => host.querySelector(`.${cls}`) as HTMLButtonElement

/** 点一次「填入草稿」再点提交（模拟两步提交：输入框由 GitChangeList 的 update:commit-message 驱动） */
async function clickCommitWithDraft(host: HTMLElement) {
  mockBtn(host, 'mock-set-draft').click()
  await nextTick()
  mockBtn(host, 'mock-commit').click()
  await settle()
}

describe('GitManagerPanel 暂存区：两分区接线', () => {
  it('把 stagedFiles / unstagedFiles / stagingSupported 与 show-stage-actions 传给 GitChangeList', async () => {
    state.status = { isGit: true, branch: 'main', hasRemote: false }
    state.files = [UNSTAGED_FILE]
    state.stagedFiles = [STAGED_FILE]
    state.stagingSupported = true
    const { app } = mountPanel()
    await nextTick()
    const props = state.changeListProps!
    expect(props.files).toEqual([UNSTAGED_FILE])
    expect(props.stagedFiles).toEqual([STAGED_FILE])
    expect(props.stagingSupported).toBe(true)
    expect(props.showStageActions).toBe(true)
    app.unmount()
  })

  it('暂存 / 取消暂存事件转发到 run 并全量刷新', async () => {
    state.status = { isGit: false }
    const { host, app } = mountPanel()
    await nextTick()
    mockBtn(host, 'mock-stage-all').click()
    await settle()
    mockBtn(host, 'mock-unstage-all').click()
    await settle()
    expect(state.calls).toEqual(['stage', 'unstage'])
    expect(state.callArgs).toEqual([[null], [null]])
    expect(state.refreshReposCalls).toBe(2)
    app.unmount()
  })
})

describe('GitManagerPanel 多仓库包装的 scope 与暂存 repoPath', () => {
  const provider = () => ({
    getFileDiff: vi.fn(async () => ({ path: 'a.txt', changeType: 'MODIFIED', beforeContent: '', afterContent: '' })),
    commit: vi.fn(async () => ({ success: true, operation: 'commit' })),
    generateCommitMessage: vi.fn(async () => ({ title: 't', message: 'm' })),
    commitWithMessage: vi.fn(async () => ({ success: true, operation: 'commit' })),
    stage: vi.fn(async () => ({ success: true, operation: 'stage' })),
    unstage: vi.fn(async () => ({ success: true, operation: 'unstage' })),
  })

  it('显式覆盖 getFileDiff / commit / generateCommitMessage / commitWithMessage 的 scope 与 repoPath', async () => {
    state.status = { isGit: true, branch: 'main', hasRemote: false }
    state.multiRepoMode = true
    state.selectedRepoPath = 'sub-repo'
    const p = provider()
    const { app } = mountPanel(undefined, p)
    const wrapped = state.operationsProvider!.value
    await wrapped.getFileDiff('a.txt', undefined, 'staged')
    expect(p.getFileDiff).toHaveBeenCalledWith('a.txt', 'sub-repo', 'staged')
    await wrapped.commit(undefined, 'staged')
    expect(p.commit).toHaveBeenCalledWith('sub-repo', 'staged')
    await wrapped.generateCommitMessage(undefined, 'all')
    expect(p.generateCommitMessage).toHaveBeenCalledWith('sub-repo', 'all')
    await wrapped.commitWithMessage('feat: 暂存', undefined, 'staged')
    expect(p.commitWithMessage).toHaveBeenCalledWith('feat: 暂存', 'sub-repo', 'staged')
    app.unmount()
  })

  it('显式覆盖 stage / unstage：绑当前仓库 repoPath，不落到工作区根仓库', async () => {
    state.status = { isGit: true, branch: 'main', hasRemote: false }
    state.multiRepoMode = true
    state.selectedRepoPath = 'sub-repo'
    const p = provider()
    const { app } = mountPanel(undefined, p)
    const wrapped = state.operationsProvider!.value
    await wrapped.stage(null)
    expect(p.stage).toHaveBeenCalledWith(null, 'sub-repo')
    await wrapped.unstage(['a.txt'])
    expect(p.unstage).toHaveBeenCalledWith(['a.txt'], 'sub-repo')
    app.unmount()
  })
})

describe('GitManagerPanel 提交 scope 与确认流程', () => {
  it('有暂存：直接只提交暂存区（scope=staged），不弹确认', async () => {
    state.status = { isGit: true, branch: 'main', hasRemote: false }
    state.files = [UNSTAGED_FILE]
    state.stagedFiles = [STAGED_FILE]
    state.stagingSupported = true
    const { host, app } = mountPanel()
    await nextTick()
    await clickCommitWithDraft(host)
    expect(info.confirm).not.toHaveBeenCalled()
    expect(state.calls).toEqual(['commit-with-message'])
    expect(state.callArgs[0]).toEqual(['feat: 暂存提交', undefined, 'staged'])
    expect(state.refreshReposCalls).toBe(1)
    app.unmount()
  })

  it('暂存为空有未暂存：弹确认，取消不发请求，确认后传 scope=all', async () => {
    state.status = { isGit: true, branch: 'main', hasRemote: false }
    state.files = [UNSTAGED_FILE]
    state.stagedFiles = []
    state.stagingSupported = true
    info.confirm.mockRejectedValueOnce('cancel')
    const { host, app } = mountPanel()
    await nextTick()
    await clickCommitWithDraft(host)
    expect(info.confirm).toHaveBeenCalledTimes(1)
    expect(info.confirm.mock.calls[0][0]).toBe('没有已暂存的更改，是否暂存全部更改并提交？')
    expect(state.calls).toEqual([])

    info.confirm.mockResolvedValueOnce('confirm')
    mockBtn(host, 'mock-commit').click()
    await settle()
    expect(state.calls).toEqual(['commit-with-message'])
    expect(state.callArgs[0]).toEqual(['feat: 暂存提交', undefined, 'all'])
    app.unmount()
  })

  it('降级（stagingSupported=false）：不弹确认，提交不带 scope', async () => {
    state.status = { isGit: true, branch: 'main', hasRemote: false }
    state.files = [UNSTAGED_FILE]
    state.stagingSupported = false
    const { host, app } = mountPanel()
    await nextTick()
    await clickCommitWithDraft(host)
    expect(info.confirm).not.toHaveBeenCalled()
    expect(state.calls).toEqual(['commit-with-message'])
    expect(state.callArgs[0]).toEqual(['feat: 暂存提交', undefined, undefined])
    app.unmount()
  })
})

describe('GitManagerPanel 生成提交信息 scope', () => {
  const mountWithGenerate = async () => {
    const generateCommitMessage = vi.fn(async () => ({ title: 'feat', message: 'feat: x' }))
    const { host, app } = mountPanel(undefined, { generateCommitMessage })
    await nextTick()
    return { host, app, generateCommitMessage }
  }

  it('有暂存：按暂存区生成（scope=staged）', async () => {
    state.status = { isGit: true, branch: 'main', hasRemote: false }
    state.files = [UNSTAGED_FILE]
    state.stagedFiles = [STAGED_FILE]
    state.stagingSupported = true
    const { host, app, generateCommitMessage } = await mountWithGenerate()
    mockBtn(host, 'mock-generate').click()
    await settle()
    expect(generateCommitMessage).toHaveBeenCalledWith(undefined, 'staged')
    app.unmount()
  })

  it('暂存为空：按全量生成（scope=all）', async () => {
    state.status = { isGit: true, branch: 'main', hasRemote: false }
    state.files = [UNSTAGED_FILE]
    state.stagingSupported = true
    const { host, app, generateCommitMessage } = await mountWithGenerate()
    mockBtn(host, 'mock-generate').click()
    await settle()
    expect(generateCommitMessage).toHaveBeenCalledWith(undefined, 'all')
    app.unmount()
  })

  it('降级（stagingSupported=false）：不传 scope', async () => {
    state.status = { isGit: true, branch: 'main', hasRemote: false }
    state.files = [UNSTAGED_FILE]
    state.stagingSupported = false
    const { host, app, generateCommitMessage } = await mountWithGenerate()
    mockBtn(host, 'mock-generate').click()
    await settle()
    expect(generateCommitMessage).toHaveBeenCalledWith(undefined, undefined)
    app.unmount()
  })
})
