import { clipByCodePoints } from '../../utils/clip'
import { stripImageUrlLines } from '../../utils/imageUrlAnnotation'
import { stripPromptSectionsForDisplay } from '../../utils/promptSections'

/** 会话列表主标题：摘要优先，其次标题，最后兜底「新任务」。 */
export function sessionPrimaryText(session: { title?: string; summary?: string | null }): string {
  const text = (session.summary || session.title || '新任务').trim()
  return text || '新任务'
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

/** 刚发出的用户消息压成一行，给列表副标题即时用。纯图片显示「图片」。 */
export function lastUserPreviewText(content?: string | null, hasImages = false): string {
  // IM 来源（飞书 / 钉钉群聊）落库的是给模型看的段落包装，副标题只显示用户正文
  const visible = stripImageUrlLines(stripPromptSectionsForDisplay(content || '')).replace(/\s+/g, ' ').trim()
  if (visible) return visible.length > USER_PREVIEW_LIMIT ? clipByCodePoints(visible, USER_PREVIEW_LIMIT) : visible
  return hasImages ? '图片' : ''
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