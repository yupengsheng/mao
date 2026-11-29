import { describe, expect, it } from 'vitest';
import type { SessionTodo } from '../todo/entity/session-todo.js';
import { buildTodoStateNotice, noticeFromTaskToolResult } from './todo-state-notice.js';

function todo(id: number, status: string, content: string, sortOrder = id): SessionTodo {
  return { id, sessionId: 1, status, content, sortOrder };
}

describe('任务台账 notice', () => {
  it('查库与 task_* 结果对同一状态逐字节一致', () => {
    const todos = [
      todo(12, 'completed', '完成接口实现', 0),
      todo(13, 'in_progress', '补充回归测试', 1),
      todo(14, 'pending', '运行构建验证', 2),
    ];
    const fromTool = noticeFromTaskToolResult('task_update', JSON.stringify({ todos }));
    expect(fromTool).toEqual({ ok: true, notice: buildTodoStateNotice(todos) });
  });

  it('task_delete 清空台账时返回成功清空信号', () => {
    expect(noticeFromTaskToolResult('task_delete', JSON.stringify({ todos: [] })))
      .toEqual({ ok: true, notice: null });
  });

  it('解析失败或错误结果返回 null，由调用方保留旧值', () => {
    expect(noticeFromTaskToolResult('task_update', '{bad json')).toBeNull();
    expect(noticeFromTaskToolResult('task_update', JSON.stringify({ error: 'unknown id' }))).toBeNull();
    expect(noticeFromTaskToolResult('task_update', JSON.stringify({ todos: [{ id: 1, content: 42 }] }))).toBeNull();
  });

  it('全部 completed 使用中性短提示，多行内容稳定折叠', () => {
    expect(buildTodoStateNotice([
      todo(1, 'completed', '第一行\n第二行'),
      todo(2, 'completed', '第二项'),
    ])).toBe('任务台账：2/2 已完成。');
    expect(buildTodoStateNotice([todo(1, 'pending', '第一行\n第二行')])).toContain('- #1 pending 第一行 第二行');
  });

  it('按 sort_order、id 排序，保证刷新来源确定性', () => {
    const ordered = [todo(1, 'pending', 'a', 0), todo(2, 'pending', 'b', 1)];
    const shuffled = [todo(2, 'pending', 'b', 1), todo(1, 'pending', 'a', 0)];
    expect(buildTodoStateNotice(shuffled)).toBe(buildTodoStateNotice(ordered));
  });
});
