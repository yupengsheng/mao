/**
 * 进程级安全网：后台任务（定时器、fire-and-forget Promise、连接事件）里的异常
 * 不能让整个后端退出。MySQL 瞬断时若定时任务扫描的 rejection 无人接收，Node 22
 * 默认按 unhandledRejection 终止进程，整站连同在线会话与 WebSocket 一起不可用。
 *
 * 本仓库后端由 scripts/lib/blue-green.sh 以 `setsid nohup` 拉起，没有 systemd
 * 自动重启（进程崩溃不会被单元拉起）。进程一旦退出就是整站不可用，所以两类事件
 * 都只记录、不退出：
 * - unhandledRejection：多来自 DB 瞬断、单次后台任务失败等可恢复错误，丢的只是
 *   这一次任务，下一轮定时器会重试。
 * - uncaughtException：同步代码 / 事件回调里的异常可能已破坏内部状态，但退出没有
 *   任何进程接管；留下明确日志供排查，同时保住服务。
 *
 * 重复调用是幂等的：同一目标进程只注册一次监听，避免多个入口重复安装后日志翻倍。
 */

export interface ProcessSafetyNetTarget {
  on(event: string, listener: (...args: unknown[]) => void): unknown;
}

const installedTargets = new WeakSet<object>();

export function installProcessSafetyNet(proc: ProcessSafetyNetTarget = process): void {
  const key = proc as object;
  if (installedTargets.has(key)) {
    return;
  }
  installedTargets.add(key);

  proc.on('unhandledRejection', (reason: unknown) => {
    console.error('[process] 未处理的 Promise rejection（保留进程继续运行，等待下轮重试）', reason);
  });

  proc.on('uncaughtException', (error: unknown) => {
    console.error('[process] 未捕获异常（保留进程继续运行；若后续行为异常请重启后端排查）', error);
  });
}