import { describe, expect, it, vi } from 'vitest';
import { WaitSubagentsTool } from './background-subagent-tools.js';
import { sessionDispatch } from '../../../session/session-dispatch-coordinator.js';

vi.mock('../../../session/session-dispatch-coordinator.js', () => ({ sessionDispatch: vi.fn() }));

describe('wait_subagents 调度状态', () => {
  it('第二次并发递增失败仍正常等待，不扣减第一个长等待的计数', async () => {
    let count = 0;
    const setWaiting = vi.fn(async (_sid: number, waiting: boolean) => {
      if (waiting && count === 1) throw new Error('injected increment failure');
      count += waiting ? 1 : -1;
    });
    vi.mocked(sessionDispatch).mockReturnValue({ setWaiting } as never);
    let started!: () => void;
    let release!: () => void;
    const entered = new Promise<void>(resolve => { started = resolve; });
    const gate = new Promise<void>(resolve => { release = resolve; });
    const manager = {
      waitForAll: vi.fn().mockImplementationOnce(async () => {
        started();
        await gate;
        return { completed: true, timedOut: false };
      }).mockResolvedValueOnce({ completed: false, timedOut: true }),
      consumeResults: async () => ({}), progress: async () => [],
    };
    const tool = new WaitSubagentsTool(manager as never);
    const longWait = tool.execute('{}', 7, null, null);
    try {
      await entered;
      const shortWait = await tool.execute('{"timeout_seconds":0}', 7, null, null);
      expect(JSON.parse(shortWait)).toMatchObject({ timed_out: true, all_completed: false });
      expect(manager.waitForAll).toHaveBeenCalledTimes(2);
      expect(count).toBe(1);
    } finally {
      release();
      vi.mocked(sessionDispatch).mockReset();
      await longWait;
    }
    expect(count).toBe(0);
    expect(setWaiting.mock.calls).toEqual([[7, true], [7, true], [7, false]]);
  });
  it.each(['完成', '超时', '取消', '异常'])('%s 路径均等待状态写入和清理', async scenario => {
    const order: string[] = [];
    const setWaiting = vi.fn(async (sid: number, waiting: boolean) => {
      await Promise.resolve();
      order.push(`${sid}:${waiting}`);
    });
    vi.mocked(sessionDispatch).mockReturnValue({ setWaiting } as never);
    try {
      const manager = {
        waitForAll: async () => {
          order.push('wait');
          if (scenario === '异常') throw new Error('wait failed');
          return { completed: scenario === '完成', timedOut: scenario === '超时' };
        },
        consumeResults: async () => ({}), progress: async () => [],
      };
      const tool = new WaitSubagentsTool(manager as never);
      await tool.execute('{"timeout_seconds":-1}', 7, null, null);
      expect(setWaiting).not.toHaveBeenCalled();
      const result = tool.execute('{}', 7, null, null);
      if (scenario === '异常') await expect(result).rejects.toThrow('wait failed');
      else await result;
      expect(order).toEqual(['7:true', 'wait', '7:false']);
    } finally {
      vi.mocked(sessionDispatch).mockReset();
    }
  });
});

describe('WaitSubagentsTool', () => {
  it('waits through manager with default timeout', async () => {
    const manager = {
      waitForAll: vi.fn().mockResolvedValue({ completed: true, timedOut: false }),
      consumeResults: vi.fn().mockResolvedValue({ 1: '{"ok":true}' }),
      progress: vi.fn(),
    } as never;

    const tool = new WaitSubagentsTool(manager);
    const result = await tool.execute('{}', 1, null, null);

    expect(result).toContain('"completed":1');
    expect(result).toContain('"all_completed":true');
    expect(result).toContain('"timed_out":false');
    expect(manager.waitForAll).toHaveBeenCalledWith(1, null, 1_800_000);
    expect(manager.consumeResults).toHaveBeenCalledWith(1);
    expect(manager.progress).not.toHaveBeenCalled();
  });

  it('uses custom timeout and returns progress when timed out', async () => {
    const manager = {
      waitForAll: vi.fn().mockResolvedValue({ completed: false, timedOut: true }),
      consumeResults: vi.fn().mockResolvedValue({}),
      progress: vi.fn().mockResolvedValue([
        { taskId: 7, childSessionId: 8, agentType: 'worker', status: 'RUNNING' },
      ]),
    } as never;

    const tool = new WaitSubagentsTool(manager);
    const result = await tool.execute('{"timeout_seconds":5}', 1, null, null);

    expect(result).toContain('"completed":0');
    expect(result).toContain('"all_completed":false');
    expect(result).toContain('"timed_out":true');
    expect(result).toContain('"taskId":7');
    expect(manager.waitForAll).toHaveBeenCalledWith(1, null, 5000);
    expect(manager.progress).toHaveBeenCalledWith(1, null);
  });

  it('取消等待不领取结果，已全部结束但无新结果仍返回完成', async () => {
    const manager = {
      waitForAll: vi.fn().mockResolvedValueOnce({ completed: false, timedOut: false })
        .mockResolvedValueOnce({ completed: true, timedOut: false }),
      consumeResults: vi.fn().mockResolvedValue({}),
    };
    const tool = new WaitSubagentsTool(manager as never);
    expect(JSON.parse(await tool.execute('{}', 1, null, null))).toEqual({
      all_completed: false, timed_out: false, completed: 0, results: [],
    });
    expect(manager.consumeResults).not.toHaveBeenCalled();
    expect(JSON.parse(await tool.execute('{}', 1, null, null))).toEqual({
      all_completed: true, timed_out: false, completed: 0, results: [],
    });
    expect(manager.consumeResults).toHaveBeenCalledOnce();
  });

  it('rejects invalid timeout', async () => {
    const manager = {
      waitForAll: vi.fn(),
      consumeResults: vi.fn(),
      progress: vi.fn(),
    } as never;

    const tool = new WaitSubagentsTool(manager);
    const result = await tool.execute('{"timeout_seconds":-1}', 1, null, null);

    expect(result).toContain('参数 timeout_seconds 必须是非负数字');
    expect(manager.waitForAll).not.toHaveBeenCalled();
  });
});
