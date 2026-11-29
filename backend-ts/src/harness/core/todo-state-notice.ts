import type { SessionTodo } from '../todo/entity/session-todo.js';

const TASK_TOOL_NAMES = new Set(['task_create', 'task_update', 'task_list', 'task_delete']);
const MAX_CONTENT_LENGTH = 80;

/**
 * 将当前会话任务台账渲染为确定性的请求期提示。
 * 查库恢复和 task_* 结果刷新共用此函数，避免两条来源的前缀内容分叉。
 */
export function buildTodoStateNotice(todos: SessionTodo[]): string | null {
  if (todos.length === 0) return null;
  const sorted = [...todos].sort((a, b) =>
    (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || (a.id ?? 0) - (b.id ?? 0));
  const completedCount = sorted.filter((todo) => todo.status === 'completed').length;
  if (completedCount === sorted.length) {
    return `任务台账：${completedCount}/${sorted.length} 已完成。`;
  }
  return [
    '当前任务台账（系统注入的权威状态，不要向用户复述本条）：',
    ...sorted.map((todo) => `- #${todo.id ?? '?'} ${todo.status ?? 'pending'} ${renderContent(todo.content)}`),
    `进度：${completedCount}/${sorted.length} 已完成。`,
    '请维持任务纪律：每完成一项，立即用 task_update 将该项标记为 completed（带上对应 id），'
      + '并将下一项置为 in_progress；不要批量补标，也不要重复本清单。',
  ].join('\n');
}

function renderContent(content: string | null | undefined): string {
  const singleLine = (content ?? '').replace(/\s+/g, ' ').trim();
  return singleLine.length <= MAX_CONTENT_LENGTH
    ? singleLine
    : `${singleLine.slice(0, MAX_CONTENT_LENGTH)}…`;
}

export interface TodoNoticeFromResult {
  ok: true;
  notice: string | null;
}

/**
 * 从 task_* 成功结果中读取完整台账。返回 null 表示非 task 工具、JSON 无效或错误结果，
 * 调用方应保留旧 notice；ok=true 且 notice=null 表示 task_delete 已清空台账，必须清空旧值。
 */
export function noticeFromTaskToolResult(
  toolName: string,
  resultContent: string,
): TodoNoticeFromResult | null {
  if (!TASK_TOOL_NAMES.has(toolName)) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(resultContent) as unknown;
  } catch {
    return null;
  }
  if (!isRecord(parsed) || !Array.isArray(parsed.todos)) return null;
  const todos: SessionTodo[] = [];
  for (const item of parsed.todos) {
    if (!isRecord(item)) return null;
    if (item.id != null && (typeof item.id !== 'number' || !Number.isFinite(item.id))) return null;
    if (item.content != null && typeof item.content !== 'string') return null;
    if (item.status != null && typeof item.status !== 'string') return null;
    if (item.sortOrder != null && (typeof item.sortOrder !== 'number' || !Number.isFinite(item.sortOrder))) return null;
    todos.push(item as unknown as SessionTodo);
  }
  return { ok: true, notice: buildTodoStateNotice(todos) };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value != null && typeof value === 'object' && !Array.isArray(value);
}
