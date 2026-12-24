import { describe, expect, it, vi } from 'vitest';
import { Db } from '../db/db.js';
import { fakeDbPool } from '../testing/fake-db-pool.js';
import { sqlCall, sqlOf } from '../testing/db-call.js';
import { SessionActivityRepository, SessionTodoRepository, SubagentExecutionRepository } from './activity.repository.js';

function setup(affectedRows = 7) {
  const execute = vi.fn(async () => [{ affectedRows }, []]);
  const db = new Db(fakeDbPool({ execute }));
  return { repo: new SessionActivityRepository(db), execute };
}

describe('SessionActivityRepository.deleteBatch', () => {
  it('按创建时间删除并返回影响行数', async () => {
    const { repo, execute } = setup(7);

    await expect(repo.deleteBatch('2026-05-09 12:00:00', 1000)).resolves.toBe(7);
    const call = execute.mock.calls[0];
    expect(sqlOf(call)).toBe('DELETE FROM session_activity WHERE created_at < ? ORDER BY created_at, id LIMIT 1000');
    expect(sqlCall(call).values).toEqual(['2026-05-09 12:00:00']);
  });

  it('批量上限钳制在 1~5000', async () => {
    const { repo, execute } = setup();

    await repo.deleteBatch('2026-05-09 12:00:00', 999999);
    expect(sqlOf(execute.mock.calls.at(-1))).toBe(
      'DELETE FROM session_activity WHERE created_at < ? ORDER BY created_at, id LIMIT 5000',
    );
    expect(sqlCall(execute.mock.calls.at(-1)).values).toEqual(['2026-05-09 12:00:00']);

    await repo.deleteBatch('2026-05-09 12:00:00', 0);
    expect(sqlOf(execute.mock.calls.at(-1))).toBe(
      'DELETE FROM session_activity WHERE created_at < ? ORDER BY created_at, id LIMIT 1',
    );
    expect(sqlCall(execute.mock.calls.at(-1)).values).toEqual(['2026-05-09 12:00:00']);
  });
});

describe('SessionTodoRepository.logicalDeleteBySession', () => {
  it('按会话逻辑删除整段待办', async () => {
    const execute = vi.fn(async () => [{ affectedRows: 3 }, []]);
    const db = new Db(fakeDbPool({ execute }));
    const repo = new SessionTodoRepository(db);

    await repo.logicalDeleteBySession(42);

    const call = execute.mock.calls[0];
    expect(sqlOf(call)).toBe('UPDATE session_todo SET deleted = 1 WHERE session_id = ? AND deleted = 0');
    expect(sqlCall(call).values).toEqual([42]);
  });
});

describe('SubagentExecutionRepository.deleteBatch', () => {
  function setupSubagent(affectedRows = 9) {
    const execute = vi.fn(async () => [{ affectedRows }, []]);
    const db = new Db(fakeDbPool({ execute }));
    return { repo: new SubagentExecutionRepository(db), execute };
  }

  it('只清理终态且已收口投递、超过保留期、且非最新记录的执行行', async () => {
    const { repo, execute } = setupSubagent(9);

    await expect(repo.deleteBatch('2026-05-09 12:00:00', 1000)).resolves.toBe(9);

    const call = execute.mock.calls[0];
    const sql = sqlOf(call);
    const params = sqlCall(call).values;
    expect(params).toEqual(['2026-05-09 12:00:00']);
    expect(sql).toContain("e.status IN ('COMPLETED', 'FAILED', 'CANCELLED')");
    expect(sql).toContain("e.delivery_status IN ('DELIVERED', 'SUPPRESSED', 'LEGACY')");
    expect(sql).toContain('e.updated_at < ?');
    expect(sql).toContain('LEFT JOIN session s ON s.id = e.child_session_id AND s.deleted = 0');
    expect(sql).toContain('s.id IS NULL');
    expect(sql).toContain('SELECT MAX(latest.id) FROM subagent_execution latest');
    expect(sql).toContain('latest.child_session_id = e.child_session_id');
    expect(sql).toContain('ORDER BY e.updated_at, e.id');
    expect(sql).toContain('LIMIT 1000');
    expect(sql).not.toContain('LIMIT ?');
  });

  it('LIMIT 钳制在 1~5000，非法值不会拼进 SQL', async () => {
    const { repo, execute } = setupSubagent();

    await repo.deleteBatch('2026-05-09 12:00:00', 0);
    await repo.deleteBatch('2026-05-09 12:00:00', Number.NaN);
    await repo.deleteBatch('2026-05-09 12:00:00', Number.POSITIVE_INFINITY);
    await repo.deleteBatch('2026-05-09 12:00:00', 99999);
    await repo.deleteBatch('2026-05-09 12:00:00', 12.9);

    expect(sqlOf(execute.mock.calls[0])).toContain('LIMIT 1');
    expect(sqlOf(execute.mock.calls[1])).toContain('LIMIT 1');
    expect(sqlOf(execute.mock.calls[2])).toContain('LIMIT 1');
    expect(sqlOf(execute.mock.calls[3])).toContain('LIMIT 5000');
    expect(sqlOf(execute.mock.calls[4])).toContain('LIMIT 12');
  });
});

function mockDb(query: unknown[] = [], queryOne: unknown = null) {
  return {
    query: vi.fn(async () => query),
    queryOne: vi.fn(async () => queryOne),
    execute: vi.fn(async () => ({ affectedRows: 1, insertId: 1 })),
    insert: vi.fn(async () => 42),
  };
}

describe('SessionActivityRepository trace queries', () => {
  it('selectBySessionWindow applies inclusive lower and exclusive upper bounds', async () => {
    const db = mockDb([{ id: 1 }]);
    const repo = new SessionActivityRepository(db as never);
    await repo.selectBySessionWindow(3, '2026-10-09 10:00:00', '2026-10-09 10:05:00');
    const [sql, params] = db.query.mock.calls.at(-1) as [string, unknown[]];
    expect(sql).toContain('created_at >= ?');
    expect(sql).toContain('created_at < ?');
    expect(sql).toContain('ORDER BY created_at ASC, id ASC');
    expect(params).toEqual([3, '2026-10-09 10:00:00', '2026-10-09 10:05:00']);

    await repo.selectBySessionWindow(3, null, null);
    const [openSql, openParams] = db.query.mock.calls.at(-1) as [string, unknown[]];
    expect(openSql).not.toContain('created_at >=');
    expect(openSql).not.toContain('created_at <');
    expect(openParams).toEqual([3]);
  });

  it('selectBySessionAndToolCallIds matches detail_json.toolCallId against the wanted JSON array', async () => {
    const db = mockDb([{ id: 7 }]);
    const repo = new SessionActivityRepository(db as never);
    expect(await repo.selectBySessionAndToolCallIds(3, ['tc1', 'tc2'])).toEqual([{ id: 7 }]);
    const [sql, params] = db.query.mock.calls.at(-1) as [string, unknown[]];
    expect(sql).toContain('JSON_TABLE(CAST(? AS JSON)');
    expect(sql).toContain("JSON_EXTRACT(a.detail_json, '$.toolCallId')");
    expect(sql).toContain('a.session_id = ?');
    expect(params).toEqual([JSON.stringify(['tc1', 'tc2']), 3]);

    db.query.mockClear();
    expect(await repo.selectBySessionAndToolCallIds(3, [])).toEqual([]);
    expect(db.query).not.toHaveBeenCalled();
  });
});
