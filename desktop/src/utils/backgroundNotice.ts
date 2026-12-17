import type { ChatMessage } from '../types/chat'
import { clipByCodePoint } from './toolDisplay'

/** 后台子代理完成通知的 metadata，由后端 persistCompletionNotice 写入 */
export interface BackgroundCompletionMeta {
  childSessionId?: number
  executionId?: number
  status?: string
  agentType?: string | null
}

/** 通知正文超过此长度默认折叠成摘要，避免子代理输出占满主会话时间线 */
export const NOTICE_COLLAPSE_CHARS = 200

/** 折叠态摘要的截断长度 */
export const NOTICE_EXCERPT_CHARS = 120

export function getBackgroundCompletion(message: ChatMessage): BackgroundCompletionMeta | null {
  const node = message.metadata?.backgroundSubagentCompletion
  if (!node || typeof node !== 'object') return null
  return node as BackgroundCompletionMeta
}

/**
 * 卡片是否展示（2026-12-16 用户反馈）：取消的通知同样是噪音——取消是用户自己按下的
 * 动作，卡片和正文摘要（「后台子代理（worker）已取消：后台子代理已取消」）只是把这次
 * 操作回显一遍，没有诊断价值，整条不展示。
 * 失败仍保留：卡片带的原因摘要才有诊断价值。
 * 完成态也不展示（2026-12-09）：完成状态在派发/收集它的工具行（spawn_subagent /
 * wait_subagents / check_subagent）里已经能看到，卡片突兀地插在正文之间没人会点。
 */
export function isBackgroundNoticeVisible(meta: BackgroundCompletionMeta | null | undefined): boolean {
  return meta?.status === 'FAILED'
}

/** 时间线是否要丢掉这条消息：完成/取消的后台子代理通知整条不展示（不成空气泡占位） */
export function isHiddenBackgroundNotice(message: ChatMessage): boolean {
  const meta = getBackgroundCompletion(message)
  return meta != null && !isBackgroundNoticeVisible(meta)
}

export function isNoticeLong(content?: string): boolean {
  return (content ?? '').length > NOTICE_COLLAPSE_CHARS
}

/** 压成一行纯文本摘要。通知正文是后端纯文本拼装的，折叠态不需要 markdown 渲染 */
export function noticeExcerpt(content?: string): string {
  const text = (content ?? '').replace(/\s+/g, ' ').trim()
  if (text.length <= NOTICE_EXCERPT_CHARS) return text
  return `${clipByCodePoint(text, NOTICE_EXCERPT_CHARS)}…`
}
