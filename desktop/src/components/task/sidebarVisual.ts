import { parseLocalGroupKey } from '../../utils/cloud-project'
import { clipByCodePoints } from '../../utils/clip'
import { stripImageUrlLines } from '../../utils/imageUrlAnnotation'
import { stripPromptSectionsForDisplay } from '../../utils/promptSections'

/** 会话列表主标题：摘要优先，其次标题，最后兜底「新任务」。 */
export function sessionPrimaryText(session: { title?: string; summary?: string | null }): string {
  const text = (session.summary || session.title || '新任务').trim()
  return text || '新任务'
}

/**
 * 列表过滤行的主文本（技术方案 2026-12-20 §5.7）：关键词为空走原逻辑；否则在摘要、
 * 标题里取第一个包含关键词的（忽略大小写），都没有则回落原主文本——关键词只命中标题时，
 * 原逻辑显示的是摘要，命中处看不到高亮。
 */
export function filterPrimaryText(session: { title?: string; summary?: string | null }, keyword: string): string {
  const needle = keyword.trim().toLowerCase()
  const summary = (session.summary || '').trim()
  const title = (session.title || '').trim()
  if (needle && summary.toLowerCase().includes(needle)) return summary
  if (needle && title.toLowerCase().includes(needle)) return title
  return sessionPrimaryText(session)
}

const USER_PREVIEW_LIMIT = 160
const DRAFT_PREVIEW_LIMIT = 60

/** 草稿在列表里只需要结构信息；用最小字段，避免侧栏文案依赖 draft store 类型。 */
export interface DraftPreviewSource {
  text?: string
  files?: Array<{ previewUrl?: string; type?: string }>
  quotes?: unknown[]
}

/**
 * 会话列表副标题用的草稿预览：正文压成一行；只有待发图片/附件或引用时给占位文案。
 * 草稿只存在本机，发送或清空后列表自动回退到最近一条用户消息。
 */
export function draftPreviewText(entry?: DraftPreviewSource | null): string {
  if (!entry) return ''
  const text = (entry.text || '').replace(/\s+/g, ' ').trim()
  if (text) return text.length > DRAFT_PREVIEW_LIMIT ? clipByCodePoints(text, DRAFT_PREVIEW_LIMIT) : text
  const files = entry.files ?? []
  if (files.length > 0) return files.some(file => file.previewUrl || (file.type ?? '').startsWith('image/')) ? '图片' : '附件'
  if ((entry.quotes?.length ?? 0) > 0) return '引用回复'
  return ''
}

/**
 * 列表副标题落在根主会话行上。边路任务 id 先反查根，查不到就用传入的 id。
 * 占位 tab、非数字 id 原样返回。
 */
export function sessionListRowId(
  sessionId: string | number | null | undefined,
  findRoot: (id: number) => string | null,
): string {
  const id = sessionId == null ? '' : String(sessionId)
  const numeric = Number(id)
  if (!Number.isInteger(numeric) || numeric <= 0) return id
  return findRoot(numeric) ?? id
}

/** 把刚出现的用户消息写到会话列表副标题。边路任务写回它所属的根主会话。 */
export function applySessionListUserPreview(
  sessionId: string | number | null | undefined,
  content: string | null | undefined,
  hasImages: boolean,
  deps: {
    findSideTaskRootKey: (id: number) => string | null
    updateSession: (id: string, updates: { lastUserText: string }) => void
  },
): void {
  const preview = lastUserPreviewText(content, hasImages)
  if (!preview) return
  const rowId = sessionListRowId(sessionId, deps.findSideTaskRootKey)
  if (!rowId) return
  deps.updateSession(rowId, { lastUserText: preview })
}

interface PreviewFrame {
  preview: string
  /** 这次写入之前，列表上实际显示的副标题。 */
  before: string | null
}

interface PreviewClaimDeps {
  findSideTaskRootKey: (id: number) => string | null
  updateSession: (id: string, updates: { lastUserText: string | null }) => void
  readPreview: (rowId: string) => string | null | undefined
}

/**
 * 同一条主会话行上可能有多个边路面板同时乐观写入。
 * 按写入顺序叠在一起：失败只撤掉自己这次；上面还有更新的写入时不动显示。
 */
const previewClaims = new Map<string, PreviewFrame[]>()

export interface SessionListPreviewClaim {
  rollback(): void
  commit(): void
}

/** 乐观写入副标题，并返回这次发送专属的回滚 / 确认。空预览是空操作。 */
export function claimSessionListUserPreview(
  sessionId: string | number | null | undefined,
  content: string | null | undefined,
  hasImages: boolean,
  deps: PreviewClaimDeps,
): SessionListPreviewClaim {
  const preview = lastUserPreviewText(content, hasImages)
  const rowId = sessionListRowId(sessionId, deps.findSideTaskRootKey)
  const noop = { rollback() {}, commit() {} }
  if (!preview || !rowId) return noop
  const stack = previewClaims.get(rowId) ?? []
  const frame: PreviewFrame = { preview, before: deps.readPreview(rowId) ?? null }
  stack.push(frame)
  previewClaims.set(rowId, stack)
  deps.updateSession(rowId, { lastUserText: preview })
  let settled = false
  const settle = (mode: 'rollback' | 'commit') => {
    if (settled) return
    settled = true
    const frames = previewClaims.get(rowId)
    if (!frames) return
    const index = frames.indexOf(frame)
    if (index < 0) return
    const wasTop = index === frames.length - 1
    frames.splice(index, 1)
    if (mode === 'rollback' && !wasTop) {
      for (let cursor = index; cursor < frames.length; cursor++) {
        const later = frames[cursor]
        if (later != null && later.before === frame.preview) later.before = frame.before
      }
    }
    if (frames.length === 0 || (mode === 'commit' && wasTop)) previewClaims.delete(rowId)
    if (mode !== 'rollback' || !wasTop) return
    if ((deps.readPreview(rowId) ?? null) !== frame.preview) return
    const next = frames[frames.length - 1]
    deps.updateSession(rowId, { lastUserText: next ? next.preview : frame.before })
  }
  return {
    rollback() { settle('rollback') },
    commit() { settle('commit') },
  }
}

/** 刚发出的用户消息压成一行，给列表副标题即时用。纯图片显示「图片」。 */
export function lastUserPreviewText(content?: string | null, hasImages = false): string {
  // IM 来源（飞书 / 钉钉群聊）落库的是给模型看的段落包装，副标题只显示用户正文
  const visible = stripImageUrlLines(stripPromptSectionsForDisplay(content || '')).replace(/\s+/g, ' ').trim()
  if (visible) return visible.length > USER_PREVIEW_LIMIT ? clipByCodePoints(visible, USER_PREVIEW_LIMIT) : visible
  return hasImages ? '图片' : ''
}

/**
 * 列表过滤的正文命中摘要（技术方案 2026-12-20）：服务端已围绕关键词截取，
 * 这里只做展示清洗（提示词段落包装 / 图片标注行）与一行限长，口径同副标题。
 */
export function filterSnippetText(snippet?: string | null): string {
  return lastUserPreviewText(snippet)
}

/**
 * 副标题始终展示最近一条用户消息；没有这条时，
 * 再在摘要和标题不同的情况下展示另一条。
 */
export function sessionSecondaryText(session: { title?: string; summary?: string | null; lastUserText?: string | null }): string {
  const primary = sessionPrimaryText(session)
  const last = (session.lastUserText || '').replace(/\s+/g, ' ').trim()
  if (last) return last
  const title = (session.title || '').trim()
  const summary = (session.summary || '').trim()
  if (summary && title && summary !== title) return primary === summary ? title : summary
  return ''
}

/** 本地工作区设备名来源：会话上的绑定快照。 */
export interface LocalGroupDeviceSource {
  targetDeviceId?: string | null
  targetDeviceName?: string | null
}

export interface LocalDeviceNameSource {
  deviceId: string
  deviceName: string
}

/**
 * 本地工作区名称后括号里的设备名：设备 id 来自 LOCAL_DEV 分组 key（不同设备的同名路径各成一组），
 * 优先用设备清单里的最新名称，没有时回落会话绑定快照；
 * 绑定过设备但名称缺失时兜底「本地设备」。未绑定设备的旧分组不显示。
 */
export function localGroupDeviceName(
  key: string,
  sessions?: ReadonlyArray<LocalGroupDeviceSource> | null,
  devices?: ReadonlyArray<LocalDeviceNameSource> | null,
): string | null {
  const deviceId = parseLocalGroupKey(key)?.deviceId
  if (!deviceId) return null
  const bound = devices?.find((item) => item.deviceId === deviceId)
  const snapshot = (sessions ?? []).find(
    (session) => (session.targetDeviceId ?? '').trim() === deviceId && (session.targetDeviceName ?? '').trim().length > 0,
  )
  const name = (bound?.deviceName || snapshot?.targetDeviceName || '').trim()
  return name || '本地设备'
}