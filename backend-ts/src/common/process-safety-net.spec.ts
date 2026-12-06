import { EventEmitter } from 'node:events';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installProcessSafetyNet, type ProcessSafetyNetTarget } from './process-safety-net.js';

interface FakeProcess extends ProcessSafetyNetTarget {
  exit: ReturnType<typeof vi.fn>;
  emit(event: string, ...args: unknown[]): boolean;
  listenerCount(event: string): number;
}

function fakeProcess(): FakeProcess {
  const proc = new EventEmitter() as unknown as FakeProcess;
  proc.exit = vi.fn();
  return proc;
}

describe('installProcessSafetyNet', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('unhandledRejection 只记录日志，进程继续运行', () => {
    const proc = fakeProcess();
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    installProcessSafetyNet(proc);

    expect(() => proc.emit('unhandledRejection', new Error('connect ECONNREFUSED'))).not.toThrow();

    expect(proc.exit).not.toHaveBeenCalled();
    expect(error).toHaveBeenCalledWith(
      expect.stringContaining('未处理的 Promise rejection'),
      expect.any(Error),
    );
  });

  it('uncaughtException 只记录日志，不退出进程（本仓库无 systemd 自动重启）', () => {
    const proc = fakeProcess();
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    installProcessSafetyNet(proc);

    expect(() => proc.emit('uncaughtException', new Error('boom'))).not.toThrow();

    expect(proc.exit).not.toHaveBeenCalled();
    expect(error).toHaveBeenCalledWith(
      expect.stringContaining('未捕获异常'),
      expect.any(Error),
    );
  });

  it('重复安装对同一目标只注册一次监听，避免日志翻倍', () => {
    const proc = fakeProcess();
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    installProcessSafetyNet(proc);
    installProcessSafetyNet(proc);
    installProcessSafetyNet(proc);

    expect(proc.listenerCount('unhandledRejection')).toBe(1);
    expect(proc.listenerCount('uncaughtException')).toBe(1);

    proc.emit('unhandledRejection', new Error('db down'));
    expect(error).toHaveBeenCalledTimes(1);
  });

  it('不同目标各自安装，互不影响', () => {
    const first = fakeProcess();
    const second = fakeProcess();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);

    installProcessSafetyNet(first);
    installProcessSafetyNet(second);

    expect(first.listenerCount('unhandledRejection')).toBe(1);
    expect(second.listenerCount('unhandledRejection')).toBe(1);
    expect(first.listenerCount('uncaughtException')).toBe(1);
    expect(second.listenerCount('uncaughtException')).toBe(1);
  });
});