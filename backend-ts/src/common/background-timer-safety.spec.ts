import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OpenApiCallLogCleanup } from '../openapi/open-api-call-log.cleanup.js';
import type { OpenApiCallLogRepository } from '../openapi/open-api-call-log.repository.js';
import {
  ScheduledTaskScheduler,
  type ScheduledTaskService,
  type ScheduledTaskStore,
} from '../schedule/scheduled-task.service.js';
import { SignalCheckCleanup } from '../signal/signal-check-cleanup.js';
import type { MysqlSignalCheckRepository } from '../signal/signal.repository.js';

/**
 * 后台定时器都是 fire-and-forget（`setInterval(() => { void task() })`）。
 * 任务里的 rejection 必须被调用点自己 catch，否则会升级成 unhandledRejection，
 * 由进程安全网兜底也只是记日志——这些用例守的是「兜底日志 + 不停摆」。
 */

type IntervalHandler = () => void;

describe('后台定时器的 rejection 兜底', () => {
  let handlers: IntervalHandler[];
  let consoleError: ReturnType<typeof vi.spyOn>;

  const flushTick = (): Promise<void> => new Promise((resolve) => { setTimeout(resolve, 0); });

  beforeEach(() => {
    handlers = [];
    vi.spyOn(globalThis, 'setInterval').mockImplementation(((fn: IntervalHandler) => {
      handlers.push(fn);
      return handlers.length as unknown as ReturnType<typeof setInterval>;
    }) as typeof setInterval);
    vi.spyOn(globalThis, 'clearInterval').mockImplementation((() => undefined) as typeof clearInterval);
    consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('定时任务扫描失败只记日志，不把 rejection 丢给进程', async () => {
    const service = {
      compensateMissed: vi.fn(async () => undefined),
      reconcileOnStartup: vi.fn(async () => undefined),
    } as unknown as ScheduledTaskService;
    const scheduler = new ScheduledTaskScheduler({} as ScheduledTaskStore, service);
    const scan = vi.spyOn(scheduler, 'scanAndExecute').mockRejectedValue(new Error('connect ECONNREFUSED'));

    scheduler.start();
    await flushTick(); // boot 是 fire-and-forget：等首轮扫描跑完并注册定时器
    expect(handlers).toHaveLength(1);

    scan.mockClear();
    handlers[0]!();
    await flushTick();

    expect(scan).toHaveBeenCalledTimes(1);
    expect(consoleError).toHaveBeenCalledWith('定时任务扫描失败（保留进程，等待下轮重试）', expect.any(Error));
    scheduler.stop();
  });

  it('OpenAPI 调用日志清理失败只记日志，不把 rejection 丢给进程', async () => {
    const cleanup = new OpenApiCallLogCleanup(
      { deleteBatch: vi.fn(async () => { throw new Error('MySQL server has gone away'); }) } as unknown as OpenApiCallLogRepository,
      async () => 90,
    );

    cleanup.start();
    handlers[0]!();
    await flushTick();

    expect(consoleError).toHaveBeenCalledWith('OpenAPI 调用日志清理失败（保留进程，等待下轮重试）', expect.any(Error));
    cleanup.stop();
  });

  it('信号哨兵检查记录清理失败只记日志，不把 rejection 丢给进程', async () => {
    const cleanup = new SignalCheckCleanup(
      { deleteBatch: vi.fn(async () => { throw new Error('ER_LOCK_WAIT_TIMEOUT'); }) } as unknown as MysqlSignalCheckRepository,
      async () => 90,
    );

    cleanup.start();
    handlers[0]!();
    await flushTick();

    expect(consoleError).toHaveBeenCalledWith('信号哨兵检查记录清理失败（保留进程，等待下轮重试）', expect.any(Error));
    cleanup.stop();
  });
});