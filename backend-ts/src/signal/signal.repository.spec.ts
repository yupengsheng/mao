import { describe, expect, it, vi } from 'vitest';
import { MysqlSignalCheckRepository, MysqlSignalWatcherRepository } from './signal.repository.js';

/**
 * 仓储 SQL 语义回归。
 *
 * 这些断言针对真实 MySQL 行为（第 3 轮 BUG-I / BUG-G）：
 * - BUG-I：`status = IF(consecutive_failures + 1 >= 5, ...)` 在 MySQL 里因为 SET 从左到右
 *   求值，实际第 4 次失败就停用；必须用累加后的当前值与阈值比。
 * - BUG-G：`markChecked` 不能无条件写 0，否则会打回探针在途期间并发累加的失败计数。
 *
 * 不连库，只断言发出的 SQL 与参数——这正是真实执行时求值的那一条语句。
 */

function capture() {
  const calls: Array<{ sql: string; params: unknown[] }> = [];
  const db = {
    queryOne: vi.fn(async () => ({ c: 1 })),
    query: vi.fn(async (sql: string, params: unknown[]) => {
      calls.push({ sql, params });
      return [];
    }),
    execute: vi.fn(async (sql: string, params: unknown[]) => {
      calls.push({ sql, params });
      return { affectedRows: 1, insertId: 0 };
    }),
  };
  const repo = new MysqlSignalWatcherRepository(db as never);
  const checkRepo = new MysqlSignalCheckRepository(db as never);
  return { repo, checkRepo, calls };
}

describe('recordFailure 停用阈值（BUG-I 回归 + V248 库内阈值）', () => {
  it('status 判定用累加后的当前值，不再 +1（否则第 4 次就停用）', async () => {
    const h = capture();
    // findById 复读：返回一行，供断言调用链完整
    h.calls.length = 0;
    await h.repo.recordFailure(1, 30).catch(() => undefined);
    const update = h.calls.find((c) => c.sql.includes('consecutive_failures = consecutive_failures + 1'));
    expect(update).toBeDefined();
    // V248：阈值与库内 auto_pause_threshold 列实时比较（SET 从左到右求值，
    // 第一项已累加，判断用累加后的值与阈值比——BUG-I 口径由求值顺序天然保证）
    const normalizedSql = update!.sql.replace(/\s+/g, ' ');
    expect(normalizedSql).toContain(
      "status = IF(auto_pause_threshold IS NOT NULL AND consecutive_failures >= auto_pause_threshold, 'DISABLED', status)",
    );
    expect(normalizedSql).not.toContain('consecutive_failures + 1 >=');
    // 参数顺序：backoffUntil（Node 钟算出的退避时刻）, id
    expect(update!.params[1]).toBe(1);
  });

  it('阈值关闭（auto_pause_threshold IS NULL）时 IF 恒取原值，永不自动停用', async () => {
    const h = capture();
    await h.repo.recordFailure(1, 30).catch(() => undefined);
    const update = h.calls.find((c) => c.sql.includes('consecutive_failures = consecutive_failures + 1'));
    expect(update!.sql).toContain('auto_pause_threshold IS NOT NULL');
  });

  it('WHERE 仍限定 status = ACTIVE（PAUSED 不被误停用）', async () => {
    const h = capture();
    await h.repo.recordFailure(1, 30).catch(() => undefined);
    const update = h.calls.find((c) => c.sql.includes('consecutive_failures = consecutive_failures + 1'));
    expect(update!.sql).toContain("WHERE id = ? AND status = 'ACTIVE'");
  });

  it('退避时刻用 Node 时钟算好传参，不再混用 DATE_ADD(NOW())', async () => {
    const h = capture();
    await h.repo.recordFailure(1, 30).catch(() => undefined);
    const update = h.calls.find((c) => c.sql.includes('consecutive_failures = consecutive_failures + 1'));
    expect(update).toBeDefined();
    expect(update!.sql).not.toMatch(/NOW\(\)|DATE_ADD|INTERVAL/i);
    expect(update!.sql).toContain('last_checked_at = ?');
    const parsed = Date.parse(String(update!.params[0]).replace(' ', 'T') + '+08:00');
    expect(Number.isNaN(parsed)).toBe(false);
    expect(Math.abs(parsed - (Date.now() + 30 * 60_000))).toBeLessThan(3000);
  });
});

describe('markChecked 失败计数条件清零（BUG-G 回归）', () => {
  it('仅在库内值等于本次读到的值时才写 0', async () => {
    const h = capture();
    await h.repo.markChecked(1, {
      lastValueHash: 'abc',
      lastValueSnippet: 'OLD',
      lastChangedAt: null,
      consecutiveFailures: 0,
    });
    const update = h.calls.find((c) => c.sql.includes('last_value_hash = ?'));
    expect(update).toBeDefined();
    expect(update!.sql).toContain('consecutive_failures = IF(? = 0, consecutive_failures, IF(consecutive_failures = ?, 0, consecutive_failures))');
    // 参数顺序：hash, snippet, changedAt, lastCheckedAt(now), resetFlag(默认 1), 本次读到的失败数, id
    expect(update!.params[0]).toBe('abc');
    expect(update!.params[1]).toBe('OLD');
    expect(update!.params[4]).toBe(1);
    expect(update!.params[5]).toBe(0);
    expect(update!.params[6]).toBe(1);
  });

  it('resetFailures=false 时不写清零条件（触发失败路径要接着 +1）', async () => {
    const h = capture();
    await h.repo.markChecked(1, {
      lastValueHash: 'abc',
      lastValueSnippet: null,
      lastChangedAt: null,
      consecutiveFailures: 3,
      resetFailures: false,
    });
    const update = h.calls.find((c) => c.sql.includes('last_value_hash = ?'));
    expect(update).toBeDefined();
    expect(update!.params[4]).toBe(0);
    expect(update!.params[5]).toBe(3);
  });

  it('update 可以清空 last_checked_at（重新启用时清退避）', async () => {
    const h = capture();
    await h.repo.update(1, 7, { status: 'ACTIVE', lastCheckedAt: null, consecutiveFailures: 0 });
    const update = h.calls.find((c) => c.sql.includes('UPDATE signal_watcher SET'));
    expect(update).toBeDefined();
    expect(update!.sql).toContain('last_checked_at = ?');
    expect(update!.params).toContain(null);
  });

  it('不再无条件覆盖（LEAST 取小等价于恒写 0，已废弃）', async () => {
    const h = capture();
    await h.repo.markChecked(1, {
      lastValueHash: 'abc',
      lastValueSnippet: null,
      lastChangedAt: null,
      consecutiveFailures: 0,
    });
    const update = h.calls.find((c) => c.sql.includes('last_value_hash = ?'));
    expect(update!.sql).not.toContain('LEAST(');
  });

  it('未传「上次变化」两列时 SQL 不写这两列（老调用方行为不变）', async () => {
    const h = capture();
    await h.repo.markChecked(1, {
      lastValueHash: 'abc',
      lastValueSnippet: 'OLD',
      lastChangedAt: null,
      consecutiveFailures: 0,
    });
    const update = h.calls.find((c) => c.sql.includes('last_value_hash = ?'))!;
    expect(update.sql).not.toContain('last_change_old_snippet');
    expect(update.sql).not.toContain('last_change_new_snippet');
    expect(update.params).toHaveLength(7);
  });

  it('传了「上次变化」两列时按旧值、新值、id 追加参数', async () => {
    const h = capture();
    await h.repo.markChecked(1, {
      lastValueHash: 'abc',
      lastValueSnippet: 'NEW',
      lastChangedAt: '2026-11-06 10:00:00',
      consecutiveFailures: 0,
      lastChangeOldSnippet: 'OLD',
      lastChangeNewSnippet: 'NEW',
    });
    const update = h.calls.find((c) => c.sql.includes('last_value_hash = ?'))!;
    expect(update.sql).toContain('last_change_old_snippet = ?');
    expect(update.sql).toContain('last_change_new_snippet = ?');
    expect(update.params.slice(-3)).toEqual(['OLD', 'NEW', 1]);
  });

  it('基线 CAS（BUG-15）：带 expectedLastValueHash 时追加 NULL 安全比较，命中才返回 true', async () => {
    const h = capture();
    const applied = await h.repo.markChecked(1, {
      lastValueHash: 'abc',
      lastValueSnippet: 'NEW',
      lastChangedAt: null,
      consecutiveFailures: 0,
      // 首轮建基线：快照 hash 为 null，库里也必须是 null 才允许回写
      expectedLastValueHash: null,
    });
    const update = h.calls.find((c) => c.sql.includes('last_value_hash = ?'))!;
    expect(update.sql).toContain('WHERE id = ? AND (last_value_hash <=> ?)');
    expect(update.params.slice(-2)).toEqual([1, null]);
    expect(applied).toBe(true);
  });

  it('不带 expectedLastValueHash 时不追加 CAS 条件（老调用方行为不变）', async () => {
    const h = capture();
    await h.repo.markChecked(1, {
      lastValueHash: 'abc',
      lastValueSnippet: 'NEW',
      lastChangedAt: null,
      consecutiveFailures: 0,
    });
    const update = h.calls.find((c) => c.sql.includes('last_value_hash = ?'))!;
    expect(update.sql).not.toContain('<=>');
    expect(update.params).toHaveLength(7);
  });
});

describe('watcher 更新与 check 取值回填（V202/V203）', () => {
  it('update 把 lastChange* 映射到 snake_case 列', async () => {
    const h = capture();
    await h.repo.update(1, 7, {
      lastChangeOldSnippet: 'prev-old',
      lastChangeNewSnippet: 'prev-new',
    });
    const update = h.calls.find((c) => c.sql.includes('UPDATE signal_watcher SET'))!;
    expect(update.sql).toContain('last_change_old_snippet = ?');
    expect(update.sql).toContain('last_change_new_snippet = ?');
    expect(update.params).toEqual(['prev-old', 'prev-new', 1, 7]);
  });

  it('updateValue 一次写入 hash、旧值片段、新值片段，并按列宽截断', async () => {
    const h = capture();
    await h.checkRepo.updateValue(9, {
      valueHash: 'h',
      oldValueSnippet: 'o'.repeat(1100),
      newValueSnippet: 'n'.repeat(1100),
    });
    const update = h.calls.find((c) => c.sql.includes('UPDATE signal_watcher_check'))!;
    expect(update.sql).toContain('value_hash = ?');
    expect(update.sql).toContain('old_value_snippet = ?');
    expect(update.sql).toContain('new_value_snippet = ?');
    expect(update.params[0]).toBe('h');
    expect(update.params[1]).toBe('o'.repeat(1024));
    expect(update.params[2]).toBe('n'.repeat(1024));
    expect(update.params[3]).toBe(9);
  });

  describe('listByUserAndSession 会话关联查询', () => {
    it('同时覆盖 specified_session_id / reuse_session_id / triggered_session_id 三种关联', async () => {
      const h = capture();
      await h.repo.listByUserAndSession(7, 42);
      const q = h.calls.find((c) => c.sql.includes('specified_session_id = ?'));
      expect(q).toBeDefined();
      expect(q!.sql).toContain('reuse_session_id = ?');
      expect(q!.sql).toContain('triggered_session_id = ?');
      expect(q!.params).toEqual([7, 42, 42, 42]);
    });
  });
});
