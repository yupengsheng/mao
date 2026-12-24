import type { SessionDispatchSnapshot } from '@mao/contracts'

type PauseReason = NonNullable<SessionDispatchSnapshot['queuePausedReason']>
export const processingResultsText = '正在处理子代理结果'
const pauseReasons: Record<PauseReason, string> = {
  CHILDREN_ACTIVE: '子代理仍在执行',
  RESULTS_PENDING: '子代理结果待处理',
  WAKE_RESERVED: processingResultsText,
  RECOVERY_REQUIRED: '后台任务中断，需要你选择继续或停止',
}

/** 暂停只约束旧队列，不代表主执行忙。 */
export function queuePauseText(reason: PauseReason): string {
  return reason === 'RECOVERY_REQUIRED' ? pauseReasons[reason]
    : `${pauseReasons[reason]}，等待后台任务及结果处理完成后执行`
}

/**
 * 主代理终态后是否重拉消息，把单条流式气泡换成可折叠的分步历史。
 * 队列为空就拉。队列里还有消息时，只有主代理已经空闲且队列被暂停（后台子代理、结果未处理等，不会马上自动消费）才拉。
 * 队列即将自动消费时不拉，避免 REST 和刚写入的下一条用户消息竞态。
 */
export function shouldRefetchMessagesAfterTurn(
  queueLength: number,
  snapshot?: SessionDispatchSnapshot | null,
): boolean {
  if (queueLength <= 0) return true
  return snapshot?.mainState === 'IDLE' && snapshot.queuePausedReason != null
}

/** 主执行忙时，输入框已经说明消息会排队；后台门槛只在空闲时向排队区解释。 */
export function queuePauseBanner(snapshot?: SessionDispatchSnapshot): string {
  const reason = snapshot?.queuePausedReason
  if (!reason) return ''
  if (snapshot.mainState !== 'IDLE' && reason !== 'RECOVERY_REQUIRED') return ''
  return queuePauseText(reason)
}

export function backgroundStatus(snapshot?: SessionDispatchSnapshot): string {
  if (!snapshot || snapshot.mainState !== 'IDLE') return ''
  const { queuePausedReason, unhandledResults, activeChildren } = snapshot
  if (queuePausedReason === 'RECOVERY_REQUIRED' || queuePausedReason === 'WAKE_RESERVED') return pauseReasons[queuePausedReason]
  if (unhandledResults) return `有 ${unhandledResults} 条子代理结果待处理`
  return activeChildren ? `${activeChildren} 个子代理正在后台执行` : ''
}

export function dispatchLabel(snapshot?: SessionDispatchSnapshot): string {
  if (snapshot?.mainState === 'WAITING_SUBAGENTS') return '等待子代理'
  if (snapshot?.queuePausedReason === 'RECOVERY_REQUIRED') return '需人工处理'
  return backgroundStatus(snapshot) ? '后台执行中' : ''
}
