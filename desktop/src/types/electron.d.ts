/** 浏览器直播画质档（与 @mao/contracts 同义；本声明文件保持自包含）。 */
type BrowserQualityLevel = 0 | 1 | 2 | 3

/** 浏览器直播回放：与 @mao/contracts browser-replay 同构（electron.d.ts 自包含，不引入包依赖） */
interface BrowserReplayFrameMeta {
  seq: number
  ts: number
  pageUrl: string
  width: number
  height: number
  bytes: number
  file: string
}

interface BrowserReplayManifest {
  version: number
  liveId: string
  sessionId: number
  startedAt: number
  endedAt: number | null
  frameCount: number
  durationMs: number | null
  approxBytes: number
  cliSessions: string[]
  urls: string[]
  truncated: boolean
}

interface BrowserReplaySummary {
  liveId: string
  startedAt: number
  endedAt: number | null
  frameCount: number
  durationMs: number | null
  approxBytes: number
  truncated: boolean
}

/**
 * 跨会话本机回放扫描行：与 @mao/contracts BrowserReplayListItem 的录制字段同构，
 * 缺会话标题 / Agent（由渲染层按 sessionId 批量补齐）。
 */
interface BrowserReplayListAllRow {
  sessionId: number
  liveId: string
  startedAt: number
  endedAt: number | null
  durationMs: number | null
  frameCount: number
  approxBytes: number
  truncated: boolean
  /** manifest.urls[0] ?? '' */
  pageUrl: string
}

interface TerminalCreateOptions {
  cwd?: string
  cols?: number
  rows?: number
  shell?: string
}

interface TerminalCreateResult {
  id: string
  shell: string
  cwd: string
}

interface TerminalDataPayload {
  id: string
  data: string
}

interface TerminalExitPayload {
  id: string
  exitCode: number
}

interface WorkspaceFile {
  path: string
  name: string
  size: number
}

interface DirectoryEntry {
  name: string
  path: string
  isDirectory: boolean
  size: number
  mtime: number
  isSymlink: boolean
}

interface DirectoryResult {
  entries?: DirectoryEntry[]
  error?: string
  truncated?: boolean
}

interface LocalSkillDoc {
  folderName: string
  name: string
  description: string
  folderPath: string
}

interface LocalSkillListResult {
  skills?: LocalSkillDoc[]
  skillsDir?: string
  error?: string
}

interface LocalSkillFileEntry {
  relativePath: string
  base64: string
}

interface LocalSkillFilesResult {
  folderName?: string
  files?: LocalSkillFileEntry[]
  error?: string
}

interface LocalSkillDetail {
  folderName: string
  name: string
  description: string
  body: string
  folderPath: string
  filePath: string
}

interface AuthTokens {
  token: string | null
  refreshToken: string | null
}

interface GitCommitGenerationInput {
  files: Array<{
    path: string
    changeType: string
    insertions: number
    deletions: number
    binary: boolean
    sensitive: boolean
    truncated: boolean
    diff?: string
  }>
  truncated: boolean
  diffBytes: number
  error?: string
}

interface GitStatusResult {
  isGit: boolean
  repoRoot?: string
  branch?: string
  insertions?: number
  deletions?: number
  changedFileCount?: number
  remotes?: string[]
  hasRemote?: boolean
  hasHead?: boolean
  detachedHead?: boolean
  upstream?: string
  remoteStatusAvailable: boolean
  remoteStatusError?: string
  aheadCount?: number
  behindCount?: number
  hasCommitsToPush?: boolean
  files?: Array<{
    path: string
    oldPath?: string
    changeType: string
    untracked?: boolean
    insertions?: number
    deletions?: number
    binary?: boolean
  }>
  error?: string
}

interface GitOperationResult {
  success: boolean
  operation: 'commit' | 'pull' | 'push' | 'fetch' | 'switch' | 'stash' | 'discard' | 'stage' | 'unstage'
  message?: string
  error?: string
  branch?: string
  commitHash?: string
  commitTitle?: string
  stashRef?: string
  conflict?: boolean
}

interface GitLogEntry {
  hash: string
  shortHash: string
  title: string
  author: string
  date: string
  refs?: string
}

interface GitBranchInfo {
  name: string
  isCurrent: boolean
  isRemote: boolean
  upstream?: string
  ahead?: number
  behind?: number
  lastCommitHash?: string
  lastCommitTitle?: string
}

interface GitStashEntry {
  ref: string
  message: string
  date: string
}

interface GitRemoteInfo {
  name: string
  fetchUrl: string
  pushUrl: string
}

interface GitCommitFilesResult {
  hash: string
  files: Array<{
    path: string
    oldPath?: string
    changeType: string
    untracked?: boolean
    insertions?: number
    deletions?: number
    binary?: boolean
  }>
  /** 提交正文：`git show -s --format=%B` 去除首行标题后的剩余部分（trim，空串表示无正文）。 */
  body: string
}

type GitStashAction = 'apply' | 'pop' | 'drop'
type GitDiffScope = 'staged' | 'unstaged'
type GitCommitScope = 'staged' | 'all'

type RemoveListener = () => void

/** 桌面壳（P1/P2/P3）契约类型集中在 ./desktop.ts，这里用行内 import 引用（避免把本文件变成 module） */
type LocalCopyAttachmentParams = import('./desktop').LocalCopyAttachmentParams
type LocalCopyAttachmentResult = import('./desktop').LocalCopyAttachmentResult
type DesktopNotifyPayload = import('./desktop').DesktopNotifyPayload
type DesktopNotifyResult = import('./desktop').DesktopNotifyResult
type DesktopNotificationClickPayload = import('./desktop').DesktopNotificationClickPayload
type DesktopNotifyResultPayload = import('./desktop').DesktopNotifyResultPayload
type DesktopPrefs = import('./desktop').DesktopPrefs
type DesktopPrefsGetResult = import('./desktop').DesktopPrefsGetResult
type DesktopPrefsSetResult = import('./desktop').DesktopPrefsSetResult
type DesktopDeviceInfo = import('./desktop').DesktopDeviceInfo
type DesktopShortcutFailedPayload = import('./desktop').DesktopShortcutFailedPayload

interface AppUpdateInfo {
  version?: string
  releaseName?: string
  releaseNotes?: string | Array<{ version: string; note: string }>
  releaseDate?: string
  files?: Array<{ url: string; sha512: string; size?: number }>
}

interface AppUpdateProgress {
  percent?: number
  bytesPerSecond?: number
  transferred?: number
  total?: number
}

interface AppUpdateError {
  message: string
  stack?: string
}

type ServerUpdateFeedMode = 'follow-site' | 'package-default' | 'disabled'

interface ServerConfigHistoryEntry {
  serverBaseUrl: string
  allowHttp: boolean
  lastConnectedAt: string | null
}

interface ServerConfigInfo {
  serverBaseUrl: string
  updateFeedMode: ServerUpdateFeedMode
  allowHttp: boolean
  configured: boolean
  envOverride: boolean
  appVersion: string
  hostKey: string
  apiBase: string
  updateFeed: { mode: string; url: string | null }
  history?: ServerConfigHistoryEntry[]
}

interface ServerConfigSetResult {
  ok: boolean
  serverBaseUrl?: string
  hostChanged?: boolean
  updateFeedMode?: ServerUpdateFeedMode
  error?: string
  probe?: { ok: boolean; error?: string; detail?: string }
}

interface ServerConfigProbeResult {
  ok: boolean
  baseUrl?: string
  detail?: string
  error?: string
}

interface ElectronAPI {
  getAuthTokens(): Promise<AuthTokens>
  setAuthTokens(tokens: { token: string; refreshToken: string }): Promise<void>
  clearAuthTokens(): Promise<void>

  serverConfig: {
    get(): Promise<ServerConfigInfo>
    set(payload: {
      serverBaseUrl: string
      updateFeedMode?: ServerUpdateFeedMode
      allowHttp?: boolean
      skipProbe?: boolean
    }): Promise<ServerConfigSetResult>
    probe(serverBaseUrl: string, options?: { allowHttp?: boolean }): Promise<ServerConfigProbeResult>
    openPicker(): Promise<{ ok: boolean }>
    closePicker(): Promise<{ ok: boolean }>
    removeHistory(serverBaseUrl: string): Promise<{ ok: boolean; error?: string; history?: ServerConfigHistoryEntry[]; authCleared?: boolean }>
  }

  getAppVersion(): Promise<string>
  /** 本机剪贴板纯文本。直播画面粘贴用；菜单快捷键被屏蔽时页面读不到 clipboardData。 */
  readClipboardText(): Promise<string>
  getPlatform(): Promise<string>
  getEnvironmentInfo(workspace?: string): Promise<{
    isGit: boolean
    platform: string
    shell: string
    osVersion: string
  }>
  gitStatus(workspace?: string, repoPath?: string): Promise<GitStatusResult>
  refreshGitStatus(workspace?: string, repoPath?: string): Promise<GitStatusResult>
  gitFileDiff(workspace: string | undefined, repoPath: string | undefined, path: string, scope?: GitDiffScope): Promise<{
    path: string
    changeType: string
    beforeContent: string
    afterContent: string
    truncated?: boolean
    binary?: boolean
    unavailableReason?: string
  }>
  gitRepos(workspace?: string): Promise<{
    isRootGit: boolean
    repos: Array<{
      name: string
      path: string
      branch?: string
      changedFileCount: number
      insertions: number
      deletions: number
      unavailable?: boolean
    }>
    error?: string
  }>
  gitCommitInput(workspace?: string, repoPath?: string, scope?: GitCommitScope): Promise<GitCommitGenerationInput>
  gitCommit(workspace: string | undefined, repoPath: string | undefined, message: string, scope?: GitCommitScope): Promise<GitOperationResult>
  gitPull(workspace?: string, repoPath?: string): Promise<GitOperationResult>
  gitPush(workspace?: string, repoPath?: string): Promise<GitOperationResult>
  gitLog(workspace: string | undefined, repoPath: string | undefined, options?: { limit?: number; offset?: number; path?: string; keyword?: string }): Promise<GitLogEntry[] | { error: string }>
  gitCommitFiles(workspace: string | undefined, repoPath: string | undefined, hash: string): Promise<GitCommitFilesResult | { error: string }>
  gitCommitFileDiff(workspace: string | undefined, repoPath: string | undefined, hash: string, path: string, oldPath?: string): Promise<{
    path: string
    changeType: string
    beforeContent: string
    afterContent: string
    truncated?: boolean
    binary?: boolean
    unavailableReason?: string
  }>
  gitBranchCompare(workspace: string | undefined, repoPath: string | undefined, base: string, target: string): Promise<{
    base: string
    target: string
    aheadCount: number
    behindCount: number
    files: Array<{
      path: string
      oldPath?: string
      changeType: string
      insertions: number
      deletions: number
      binary?: boolean
    }>
  } | { error: string }>
  gitBranchCompareFileDiff(workspace: string | undefined, repoPath: string | undefined, base: string, target: string, path: string, oldPath?: string): Promise<{
    path: string
    changeType: string
    beforeContent: string
    afterContent: string
    truncated?: boolean
    binary?: boolean
    unavailableReason?: string
  }>
  gitBranches(workspace: string | undefined, repoPath: string | undefined): Promise<GitBranchInfo[] | { error: string }>
  gitStashes(workspace: string | undefined, repoPath: string | undefined): Promise<GitStashEntry[] | { error: string }>
  gitRemotes(workspace: string | undefined, repoPath: string | undefined): Promise<GitRemoteInfo[] | { error: string }>
  gitFetch(workspace: string | undefined, repoPath: string | undefined): Promise<GitOperationResult>
  gitSwitchBranch(workspace: string | undefined, repoPath: string | undefined, branch: string, create?: boolean): Promise<GitOperationResult>
  gitStashOp(workspace: string | undefined, repoPath: string | undefined, action: GitStashAction, ref: string): Promise<GitOperationResult>
  gitDiscard(workspace: string | undefined, repoPath: string | undefined, paths: string[] | null, expectedDigest?: string): Promise<GitOperationResult>
  gitStage(workspace: string | undefined, repoPath: string | undefined, paths: string[] | null): Promise<GitOperationResult>
  gitUnstage(workspace: string | undefined, repoPath: string | undefined, paths: string[] | null): Promise<GitOperationResult>
  checkForUpdate(): Promise<{ skipped?: boolean; reason?: string; updateInfo?: AppUpdateInfo | null }>
  installUpdate(): Promise<{ success: boolean; error?: string }>
  onUpdateChecking(callback: (data: { feedUrl?: string }) => void): RemoveListener
  onDownloadProgress(callback: (data: AppUpdateProgress) => void): RemoveListener
  onUpdateAvailable(callback: (data: AppUpdateInfo) => void): RemoveListener
  onUpdateNotAvailable(callback: (data: AppUpdateInfo) => void): RemoveListener
  onUpdateDownloaded(callback: (data: AppUpdateInfo) => void): RemoveListener
  onUpdateError(callback: (data: AppUpdateError) => void): RemoveListener
  minimizeWindow(): Promise<void>
  maximizeWindow(): Promise<void>
  closeWindow(): Promise<void>
  openExternal(url: string): Promise<void>
  openFeishuAuthWindow(authUrl: string, callbackPath?: string): Promise<{ state: string; code?: string }>
  selectDirectory(): Promise<string | null>
  openFolder(folderPath: string): Promise<void>
  openTerminal(folderPath: string): Promise<void>
  showItemInFolder(fullPath: string): Promise<void>
  /** 在系统浏览器中打开本机 HTML 文件（仅在 LOCAL 工作区可用；主进程只放行 .html / .htm）。 */
  openInBrowser(fullPath: string): Promise<{ ok: boolean; error?: string }>

  toolExecute(toolName: string, args: any, requestId: string, workspace: string, sessionId: string, needApproval: boolean, dangerReason?: string): Promise<any>
  localReadFile(args: any): Promise<any>
  /** LOCAL 二进制字节读取（技术方案 §5.2）：zip / xlsx / docx / 媒体预览取数，返回 Buffer（结构化克隆为 Uint8Array）。 */
  localReadBytes(args: { path: string }): Promise<{ bytes?: Uint8Array; size?: number; error?: string }>
  localReadWorkspaceBytes?(args: { workspace: string; path: string }): Promise<{ bytes?: Uint8Array; size?: number; error?: string }>
  /** LOCAL 文件管理写操作（技术方案 2026-12-28）：六操作 + upload，返回 { ok, data|error, code }。 */
  localWorkspaceWrite?(args: { workspace: string; op: string; params: Record<string, unknown> }): Promise<{ ok: true; data: { path: string } } | { ok: false; error: string; code?: number }>
  localWriteFile(args: any): Promise<any>
  localEditFile(args: any): Promise<any>
  listWorkspaceFiles(workspace: string, filter?: string, limit?: number): Promise<WorkspaceFile[]>
  listDirectory(dirPath: string, workspace: string): Promise<DirectoryResult>

  onToolApprovalRequest(callback: (data: any) => void): void
  removeToolApprovalRequestListener(): void
  onToolApprovalDismiss(callback: (data: any) => void): void
  removeToolApprovalDismissListener(): void
  respondToolApprovalRemote(requestId: string, approved: boolean, alwaysAllow?: boolean): Promise<boolean>

  skillSync(sessionId: number, syncUrl: string, token: string, workspace: string, apiBase?: string): Promise<any>
  onSkillSyncComplete(callback: (data: any) => void): void
  removeSkillSyncCompleteListener(): void

  listLocalSkills(): Promise<LocalSkillListResult>
  getLocalSkillDetail(folderName: string): Promise<LocalSkillDetail | { error: string }>
  readLocalSkillFiles(folderName: string): Promise<LocalSkillFilesResult>

  terminal: {
    create(options: TerminalCreateOptions): Promise<TerminalCreateResult>
    write(id: string, data: string): void
    resize(id: string, cols: number, rows: number): void
    kill(id: string): Promise<void>
    list(): Promise<Array<{ id: string; shell: string; cwd: string; createdAt: number }>>
    onData(callback: (payload: TerminalDataPayload) => void): () => void
    onExit(callback: (payload: TerminalExitPayload) => void): () => void
  }

  // LOCAL attachments (P1)
  localCopyAttachment(params: LocalCopyAttachmentParams): Promise<LocalCopyAttachmentResult>
  /** Electron 32+ 的 webUtils.getPathForFile 兜底（28-31 恒走 File.path）；取不到返回空串 */
  getPathForFile(file: File): string

  // Desktop shell (P2/P3)
  desktopNotify(payload: DesktopNotifyPayload): Promise<DesktopNotifyResult>
  /** 等待审批任务栏闪烁：true 开始，false 复位 */
  flashFrame(on: boolean): Promise<{ ok: boolean }>
  onDesktopNotificationClick(callback: (data: DesktopNotificationClickPayload) => void): RemoveListener
  /** 桥接就绪后拉取主进程积存的点击深链（无积存返回 null）；取出即清空 */
  consumePendingDesktopNotificationClick(): Promise<DesktopNotificationClickPayload | null>
  /** 已收到立即派发的点击深链：通知主进程清除待派发队列，防陈旧跳转 */
  ackDesktopNotificationClick(): Promise<{ ok: boolean }>
  onDesktopNotifyResult(callback: (data: DesktopNotifyResultPayload) => void): RemoveListener
  desktopBadge(count: number): Promise<{ ok: boolean }>
  /** 有任务在跑时菜单栏羽毛切到金色书写动画；false 回到空闲剪影（仅 macOS 有书写帧） */
  desktopTrayActivity(active: boolean): Promise<{ ok: boolean }>
  /** 羽毛旁的未读完成数，以及单击托盘菜单里的最近会话（边路任务带 parentSessionId） */
  desktopTrayMenu(payload: {
    unreadCount: number
    sessions: Array<{ id: string; title: string; unread?: boolean; parentSessionId?: string }>
  }): Promise<{ ok: boolean }>
  desktopPrefsGet(): Promise<DesktopPrefsGetResult>
  desktopPrefsSet(patch: Partial<DesktopPrefs>): Promise<DesktopPrefsSetResult>
  /** 本机设备身份（稳定 deviceId + 主机名 + 平台）：WS auth 帧与建 LOCAL 会话使用 */
  getDeviceInfo(): Promise<DesktopDeviceInfo>
  desktopShortcutSet(accel: string | null): Promise<DesktopPrefsSetResult>
  onDesktopShortcutFailed(callback: (data: DesktopShortcutFailedPayload) => void): RemoveListener
  onTrayNewTask(callback: () => void): RemoveListener
  onTrayOpenSession(callback: (data: { sessionId?: string; parentSessionId?: string | null; title?: string }) => void): RemoveListener
  onTrayFirstCloseHint(callback: () => void): RemoveListener
  /** 会话深链（方案 2026-12-26 §4.3）：主窗当前文档就绪后推送命中的 mao://tasks/{id} */
  onAppOpenSession(callback: (data: { sessionId: string }) => void): RemoveListener
  /** 渲染层注册监听后调用一次：取回早于监听到达的深链（无则返回 null）；主进程只认主窗 */
  takePendingOpen(): Promise<{ sessionId: string } | null>
  /** 浏览器直播：画中画窗口与直播 Tab 的桥 */
  browserLive: {
    getState(): Promise<BrowserLiveStateSnapshot>
    /** CLOUD 帧：useStreamWS 收到 browser_live_* 事件后回灌主进程枢纽 */
    relayEvent(msg: { sessionId: number | null; type: string; data?: Record<string, unknown> }): void
    /** 停止浏览器：LOCAL 主进程直停 sidecar；CLOUD 主进程转请 renderer 发 WS 帧 */
    stop(sessionId: number): void
    /** 会话已删除：主进程向 sidecar 发停止（杀浏览器 + 收窗）。终态不再调用（租约方案 2026-12-14 §3.2） */
    sessionEnded(sessionId: number, phase?: string): void
    /** 画中画双击放大 → 主进程 hide 小窗并通知主窗开 Tab */
    expand(): void
    /**
     * 协作输入：LOCAL 主进程直 POST sidecar /input；CLOUD 主进程转请 renderer 发 WS 帧。
     * 'unsupported' = LOCAL 旧 sidecar 无 /input 路由（renderer 据此关闭交互入口）。
     */
    input(sessionId: number, payload: { targetId: string | null; events: unknown[] }): Promise<'ok' | 'unsupported'>
    /** 协作画质反馈（legacy 通道）：低频档位上报，send 即忘。新壳的 qualityControl 可用时不再走此路 */
    quality(sessionId: number, level: BrowserQualityLevel): void
    /**
     * 画质/帧率控制：透传整个 control 对象（{quality,fps} 双旋钮或 {level} legacy 回退），
     * LOCAL 直 POST / CLOUD 转请 WS，send 即忘。旧壳无此方法。
     */
    qualityControl(payload: { sessionId: number; data: { level?: BrowserQualityLevel; quality?: BrowserQualityLevel; fps?: 4 | 8 | 12 } }): void
    /** 协作键盘捕获：overlay 聚焦时屏蔽主窗菜单加速键，失焦 / 退出时恢复 */
    setCollabKeys(active: boolean): void
    /** Tab 内还原画中画 */
    restore(): void
    /** 收起画中画（仅停止观看）：只隐藏窗口，不停浏览器、不中断 Agent */
    hide(): void
    /** 回放场次列表：fs 直读本机 runtime 目录，含未结算场；与 CLOUD API 同结构 */
    replayList(sessionId: number): Promise<BrowserReplaySummary[]>
    /**
     * 跨会话本机回放扫描：扫当前 hostKey 下全部会话目录，按数字时间窗（epoch ms，
     * null = 无界）过滤，单次上限 2000 场，按 startedAt 倒序。truncated = 触达返回
     * 场数上限或会话目录枚举上限，结果可能不完整。
     */
    replayListAll(from: number | null, to: number | null): Promise<{ rows: BrowserReplayListAllRow[]; truncated: boolean }>
    /** 回放 manifest + 全量帧索引 */
    replayTimeline(sessionId: number, liveId: string): Promise<{ manifest: BrowserReplayManifest; frames: BrowserReplayFrameMeta[] } | null>
    /** 单帧 JPEG 字节（invoke 结构化克隆直达，非法/缺失返回 null） */
    replayFrame(sessionId: number, liveId: string, seq: number): Promise<Uint8Array | null>
    onEvent(callback: (payload: { sessionId: number; type: string; data?: Record<string, unknown> }) => void): RemoveListener
    onActiveSession(callback: (payload: { sessionId: number | null }) => void): RemoveListener
    onExpand(callback: (payload: { sessionId: number | null }) => void): RemoveListener
    /** CLOUD 停止下行：主进程 → 主窗 renderer，由 useStreamWS 发 browser_live_stop 帧 */
    onStopRelay(callback: (payload: { sessionId: number }) => void): RemoveListener
    /** CLOUD 协作输入下行：主进程 → 主窗 renderer，由 useStreamWS 发 browser_live_input 帧 */
    onInputRelay(callback: (payload: { sessionId: number; payload: { targetId: string | null; events: unknown[] } }) => void): RemoveListener
    /** CLOUD 协作画质下行：主进程 → 主窗 renderer，由 useStreamWS 发 browser_live_quality 帧 */
    onQualityRelay(callback: (payload: { sessionId: number; level: BrowserQualityLevel }) => void): RemoveListener
    /** CLOUD 画质/帧率控制下行：data 为完整 control 对象 */
    onQualityControlRelay(callback: (payload: { sessionId: number; data: { level?: BrowserQualityLevel; quality?: BrowserQualityLevel; fps?: 4 | 8 | 12 } }) => void): RemoveListener
    /** 按需推流：直播 Tab 观看边沿上报（主窗） */
    watchSet(sessionId: number, watch: boolean): void
    /** 按需推流：hub 聚合（Tab OR PiP）翻转后转请本 renderer 发 browser_live_watch WS 帧 */
    onWatchRelay(callback: (payload: { sessionId: number; watch: boolean }) => void): RemoveListener
  }
}

declare interface BrowserLiveStateSnapshot {
  activeSessionId: number | null
  sessions: Record<string, {
    isLive: boolean
    pageUrl: string
    width: number
    height: number
    cliSession: string
    stoppedReason: string | null
    lastSeq: number
    source: 'local' | 'cloud'
    /** sidecar 能力协商：刷新后经 getState 快照恢复协作输入入口 */
    startedControl: boolean
  }>
}

declare interface Window {
  electronAPI: ElectronAPI
}
