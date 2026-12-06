import { describe, expect, it, vi } from 'vitest';
import { ErrorCode } from '../common/error-code.js';
import { SearchConcurrencyLimiter } from './search-concurrency-limiter.js';

function deferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

describe('SearchConcurrencyLimiter', () => {
  it('allows the default five different searches concurrently and rejects a sixth', async () => {
    const limiter = new SearchConcurrencyLimiter();
    const gates = [deferred(), deferred(), deferred(), deferred(), deferred()];
    const searches = gates.map((gate, index) => limiter.run(`user:${index}`, async () => {
      await gate.promise;
      return `search:${index}`;
    }));
    const rejected = vi.fn(async () => 'nope');
    await expect(limiter.run('user:99', rejected)).rejects.toMatchObject({ code: ErrorCode.SEARCH_BUSY.code });
    expect(rejected).not.toHaveBeenCalled();
    for (const gate of gates) gate.resolve();
    await expect(Promise.all(searches)).resolves.toEqual([
      'search:0', 'search:1', 'search:2', 'search:3', 'search:4',
    ]);
  });

  it('keeps global room for other users when one user fills the per-key limit', async () => {
    const limiter = new SearchConcurrencyLimiter();
    const mineGate = deferred();
    const mine = limiter.run('user:7', async () => { await mineGate.promise; return 'mine'; });
    // 单用户在途额度只有 1 个，但全局 5 个里其余 4 个仍应留给其他用户
    const otherGates = [deferred(), deferred(), deferred(), deferred()];
    const others = otherGates.map((gate, index) => limiter.run(`user:${index + 8}`, async () => {
      await gate.promise;
      return `other:${index + 8}`;
    }));
    const duplicate = vi.fn(async () => 'duplicate');
    await expect(limiter.run('user:7', duplicate)).rejects.toMatchObject({ code: ErrorCode.SEARCH_BUSY.code });
    expect(duplicate).not.toHaveBeenCalled();
    const rejected = vi.fn(async () => 'nope');
    await expect(limiter.run('user:12', rejected)).rejects.toMatchObject({ code: ErrorCode.SEARCH_BUSY.code });
    expect(rejected).not.toHaveBeenCalled();
    mineGate.resolve();
    for (const gate of otherGates) gate.resolve();
    await expect(mine).resolves.toBe('mine');
    await expect(Promise.all(others)).resolves.toEqual(['other:8', 'other:9', 'other:10', 'other:11']);
  });

  it('rejects a concurrent search for the same key without invoking it', async () => {
    const limiter = new SearchConcurrencyLimiter(3, 1);
    const gate = deferred();
    const firstFn = vi.fn(async () => { await gate.promise; });
    const first = limiter.run('user:7', firstFn);
    const duplicateFn = vi.fn(async () => undefined);
    await expect(limiter.run('user:7', duplicateFn)).rejects.toMatchObject({ code: ErrorCode.SEARCH_BUSY.code });
    expect(duplicateFn).not.toHaveBeenCalled();
    gate.resolve();
    await first;
    await expect(limiter.run('user:7', duplicateFn)).resolves.toBeUndefined();
    expect(duplicateFn).toHaveBeenCalledTimes(1);
  });

  it('releases both global and per-key slots after success', async () => {
    const limiter = new SearchConcurrencyLimiter(1, 1);
    await expect(limiter.run('user:1', async () => 'ok')).resolves.toBe('ok');
    await expect(limiter.run('user:1', async () => 'again')).resolves.toBe('again');
    await expect(limiter.run('user:2', async () => 'other')).resolves.toBe('other');
  });

  it('releases both global and per-key slots after rejection', async () => {
    const limiter = new SearchConcurrencyLimiter(1, 1);
    const failure = new Error('query failed');
    await expect(limiter.run('user:1', async () => { throw failure; })).rejects.toBe(failure);
    await expect(limiter.run('user:1', async () => 'recovered')).resolves.toBe('recovered');
  });

  it('releases only the slot belonging to the finished key', async () => {
    const limiter = new SearchConcurrencyLimiter(2, 1);
    const slowGate = deferred();
    const fastGate = deferred();
    const slow = limiter.run('user:1', async () => { await slowGate.promise; });
    const fast = limiter.run('user:2', async () => { await fastGate.promise; });
    fastGate.resolve();
    await fast;
    await expect(limiter.run('user:1', vi.fn())).rejects.toMatchObject({ code: ErrorCode.SEARCH_BUSY.code });
    await expect(limiter.run('user:2', async () => 'slot reused')).resolves.toBe('slot reused');
    slowGate.resolve();
    await slow;
  });
});
