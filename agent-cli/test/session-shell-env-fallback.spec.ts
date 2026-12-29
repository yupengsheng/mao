/**
 * 会话 shell 环境注入面回归（本地口径）。
 *
 * 守护 vendored 运行时的一条容易在「类型收窄」时静默退化的行为：每次 exec 前由
 * `injectToken` 兜底写入会话标识——`ctx.workspace` 有值时写 `MAO_SESSION_WORKSPACE`，
 * 无值时显式 `unset`（不残留上一轮的会话工作区），并同步 `MAO_SESSION_ID`。
 *
 * 上游同名用例还覆盖「服务端下发 shell 环境包时由包内值接管、跳过兜底」分支：
 * 该分支依赖 upstream 的 SessionShellEnv / applyShellEnv 钩子，本地运行时（vendor/localShell.cjs）
 * 与 @mao/contracts 均未实现，故不迁入。
 *
 * 用假 spawn 截获 stdin 写入，不依赖本机 bash。
 */
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

const require = createRequire(__filename);
const { createLocalShellRuntime } = require('../vendor/localShell.cjs') as {
  createLocalShellRuntime: (opts?: Record<string, unknown>) => {
    handle: (args: Record<string, unknown>, ctx: Record<string, unknown>) => Promise<Record<string, unknown>>;
    closeAll: () => void;
  };
};

interface FakeProc extends EventEmitter {
  pid: number;
  stdin: { write: (d: string) => void; end: () => void };
  stdout: EventEmitter & { setEncoding: () => void };
  stderr: EventEmitter & { setEncoding: () => void };
  kill: () => void;
  exitCode: number | null;
  killed: boolean;
  signalCode: string | null;
}

function makeFakeSpawn(writes: string[]) {
  return (): FakeProc => {
    const proc = new EventEmitter() as FakeProc;
    proc.pid = 4242;
    proc.exitCode = null;
    proc.killed = false;
    proc.signalCode = null;
    proc.kill = () => {};
    proc.stdout = new EventEmitter() as FakeProc['stdout'];
    proc.stdout.setEncoding = () => {};
    proc.stderr = new EventEmitter() as FakeProc['stderr'];
    proc.stderr.setEncoding = () => {};
    proc.stdin = {
      write: (data: string) => {
        writes.push(data);
        // 命中结束标记即回一帧输出，让命令立即完成
        const marker = /__CMD_DONE_[A-Za-z0-9]+__/.exec(data);
        if (marker) setTimeout(() => proc.stdout.emit('data', `${marker[0]} 0\n`), 0);
      },
      end: () => {},
    };
    return proc;
  };
}

function makeRuntime(writes: string[]) {
  return createLocalShellRuntime({
    buildEnv: async () => ({ PATH: '/usr/bin', TERM: 'dumb', PS1: '' }),
    spawn: makeFakeSpawn(writes),
    resolveOutput: () => ({ absPath: '/tmp/mao-shell-env-test.out', displayPath: '/tmp/mao-shell-env-test.out' }),
    idleTimeoutMs: 5_000,
    // 固定 bash 协议：断言写的是 `export` / `unset`（POSIX 口径）。不注入的话 Windows 宿主
    // 解析出 PowerShell，envSet/envUnset 语法不同，用例会把平台差异误判成回归
    protocol: {
      command: 'bash', args: ['--norc', '--noprofile'], isPowerShell: false,
      commandDone: (m: string) => `echo "${m} $?"`,
      markerEcho: (m: string) => `echo ${m}`,
      chdir: (d: string) => `cd '${d}'`,
      envSet: (n: string, v: string) => `export ${n}='${v}'`,
      envUnset: (n: string) => `unset ${n}`,
    },
  });
}

const runtimes: Array<{ closeAll: () => void }> = [];

afterEach(() => {
  for (const rt of runtimes.splice(0)) {
    try {
      rt.closeAll();
    } catch {
      // 清理失败不影响断言
    }
  }
});

describe('会话 shell 环境：workspace 兜底注入', () => {
  it('exec 前仍写入 ctx.workspace 的 MAO_SESSION_WORKSPACE 与会话标识', async () => {
    const writes: string[] = [];
    const runtime = makeRuntime(writes);
    runtimes.push(runtime);

    await runtime.handle(
      { action: 'exec', command: 'echo hi' },
      { conversationId: 7701, workspace: '/tmp/ws-trusted', needApproval: false },
    );

    const joined = writes.join('');
    // 运行时经 path.resolve 归一工作区（Windows 上 '/tmp/…' 落到当前盘符），期望值现算不写死形态
    expect(joined).toContain(`export MAO_SESSION_WORKSPACE='${resolve('/tmp/ws-trusted')}'`);
    expect(joined).toContain("export MAO_SESSION_ID='7701'");
  });

  it('没有工作区时显式 unset，不残留上一轮的值', async () => {
    const writes: string[] = [];
    const runtime = makeRuntime(writes);
    runtimes.push(runtime);

    await runtime.handle(
      { action: 'exec', command: 'echo hi' },
      { conversationId: 7701, needApproval: false },
    );

    expect(writes.join('')).toContain('unset MAO_SESSION_WORKSPACE');
  });
});
