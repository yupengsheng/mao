import { describe, expect, it } from 'vitest';
import { ToolResultSummarizer } from './tool-result-summarizer.js';

/**
 * 信号入口已收敛到定时任务工具：信号哨兵的创建、修改、删除和列表不再有独立工具名，
 * 结果摘要必须沿用定时任务入口的中文口径，避免模型或历史调用显示成已删除的工具。
 */
describe('signal watcher entry summary', () => {
  it('list success shows the scheduled-task count from total', () => {
    const result = JSON.stringify({ total: 2, tasks: [{ id: 1 }, { id: 2 }] });
    expect(ToolResultSummarizer.summarize('list_scheduled_tasks', '{}', result))
      .toBe('定时任务列表 (2 个)');
  });

  it('list success falls back to the task array length', () => {
    const result = JSON.stringify({ tasks: [{ id: 1 }] });
    expect(ToolResultSummarizer.summarize('list_scheduled_tasks', '{}', result))
      .toBe('定时任务列表 (1 个)');
  });

  it('list failure keeps the error reason', () => {
    const result = JSON.stringify({ error: '无法获取当前用户信息' });
    expect(ToolResultSummarizer.summarize('list_scheduled_tasks', '{}', result))
      .toBe('查询定时任务 (失败: 无法获取当前用户信息)');
  });

  it('create failure remains readable through the scheduled-task entry', () => {
    const args = JSON.stringify({ name: '服务器状态' });
    const result = JSON.stringify({ error: '脚本文件不存在' });
    expect(ToolResultSummarizer.summarize('create_scheduled_task', args, result))
      .toBe('创建定时任务 服务器状态 (失败: 脚本文件不存在)');
  });
});
