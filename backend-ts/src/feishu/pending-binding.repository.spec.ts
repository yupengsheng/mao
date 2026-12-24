import { describe, expect, it, vi } from 'vitest';
import { PENDING_BINDING_STATE_METADATA_KEY, PENDING_CLAIM_STALE_MS, PENDING_RECOVER_GRACE_MS } from '../channel-bind/pending-binding-policy.js';
import { MysqlFeishuPendingBindingRepository } from './pending-binding.repository.js';

const NOW = Date.parse('2026-11-30T10:00:00Z');

function fakeDb(rows: Record<string, unknown>[] = []) {
  const insert = vi.fn(async () => 1);
  const execute = vi.fn(async (sql: string) => ({ affectedRows: sql.includes('DELETE') ? 3 : 1 }));
  const query = vi.fn(async () => rows);
  const queryOne = vi.fn(async () => rows[0] ?? null);
  return { db: { insert, execute, query, queryOne } as never, insert, execute, query, queryOne };
}

function dbRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 7,
    state: 'st-1',
    appId: 3,
    messageId: 'om-in',
    cardMessageId: 'cm-1',
    eventJson: JSON.stringify({ messageId: 'om-in', senderId: 'ou-1', senderUnionId: 'on-1' }),
    status: 'SENT',
    bindingMethod: 'PASSWORD',
    replayedAt: null,
    expiresAt: '2026-11-30 10:04:00',
    updatedAt: '2026-11-30 09:59:00',
    ...overrides,
  };
}

describe('MysqlFeishuPendingBindingRepository · 生命周期', () => {
  it('insert 落库时写入 expires_at（新建行必须显式给出有效期）', async () => {
    const { db, insert } = fakeDb();
    const repo = new MysqlFeishuPendingBindingRepository(db);
    const expiresAt = new Date(NOW + 5 * 60_000);
    await repo.insert({
      state: 'st-1', appId: 3, messageId: 'om-in', event: { messageId: 'om-in' } as never, expiresAt,
    });
    expect(insert).toHaveBeenCalledWith('feishu_pending_binding_message', expect.objectContaining({
      state: 'st-1',
      status: 'PENDING',
      bindingMethod: 'OAUTH',
      expiresAt,
    }));
  });

  it('claim 只认「有效期 + 救援窗口内」的 SENT 或卡住的 CLAIMED', async () => {
    const { db, queryOne, execute } = fakeDb([dbRow()]);
    const repo = new MysqlFeishuPendingBindingRepository(db);
    const claimed = await repo.claim('st-1');
    expect(claimed?.status).toBe('CLAIMED');
    expect(claimed?.expiresAt).toBe('2026-11-30 10:04:00');
    const [selectSql, selectParams] = queryOne.mock.calls[0] as unknown as [string, Date[]];
    expect(selectSql).toContain("status = 'SENT' AND expires_at > ?");
    expect(selectSql).toContain("status = 'CLAIMED' AND updated_at < ?");
    // 救援窗口内的 SENT 用 expires_at > now - grace 判定
    expect(Math.abs(selectParams[1].getTime() - (Date.now() - PENDING_RECOVER_GRACE_MS))).toBeLessThan(5_000);
    expect(Math.abs(selectParams[2].getTime() - (Date.now() - PENDING_CLAIM_STALE_MS))).toBeLessThan(5_000);
    expect(execute.mock.calls[0][0]).toContain("SET status = 'CLAIMED'");
  });

  it('claim CAS 未命中时返回 null', async () => {
    const { db, execute } = fakeDb([dbRow()]);
    execute.mockResolvedValueOnce({ affectedRows: 0 } as never);
    const repo = new MysqlFeishuPendingBindingRepository(db);
    expect(await repo.claim('st-1')).toBeNull();
  });

  it('listForRecovery 映射生命周期字段（过期/更新时间为空时按空返回）', async () => {
    const { db, query } = fakeDb([dbRow({ expiresAt: null, updatedAt: null })]);
    const repo = new MysqlFeishuPendingBindingRepository(db);
    const rows = await repo.listForRecovery(NOW);
    expect(rows[0]).toMatchObject({
      id: 7, state: 'st-1', status: 'SENT', bindingMethod: 'PASSWORD', expiresAt: null, updatedAt: null,
    });
    const [sql, params] = query.mock.calls[0] as unknown as [string, Date[]];
    expect(sql).toContain("status = 'SENT' AND expires_at > ?");
    expect(Math.abs(params[0].getTime() - (NOW - PENDING_RECOVER_GRACE_MS))).toBeLessThan(1_000);
  });

  it('expireOverdue 只回收超期行并返回影响行数', async () => {
    const { db, execute } = fakeDb();
    const repo = new MysqlFeishuPendingBindingRepository(db);
    expect(await repo.expireOverdue(NOW)).toBe(1);
    const [sql, params] = execute.mock.calls[0] as unknown as [string, Date[]];
    expect(sql).toContain("SET status = 'EXPIRED'");
    expect(sql).toContain("status IN ('PENDING', 'SENT')");
    expect(Math.abs(params[0].getTime() - (NOW - PENDING_RECOVER_GRACE_MS))).toBeLessThan(1_000);
  });

  it('deleteTerminalOlderThan 只删终态行', async () => {
    const { db, execute } = fakeDb();
    const repo = new MysqlFeishuPendingBindingRepository(db);
    expect(await repo.deleteTerminalOlderThan(NOW)).toBe(3);
    expect(execute.mock.calls[0][0]).toContain("status IN ('COMPLETED', 'FAILED', 'EXPIRED')");
  });

  it('findReplayedMessageId 按行内幂等标记查询', async () => {
    const { db, queryOne } = fakeDb([{ replayedMessageId: 42 }]);
    const repo = new MysqlFeishuPendingBindingRepository(db);
    expect(await repo.findReplayedMessageId('st-1')).toBe(42);
    const [sql, params] = queryOne.mock.calls[0] as unknown as [string, string[]];
    expect(sql).toContain('replayed_message_id');
    expect(params).toEqual(['st-1']);
  });

  it('findReplayedMessageId 未命中返回 null', async () => {
    const { db } = fakeDb([]);
    const repo = new MysqlFeishuPendingBindingRepository(db);
    expect(await repo.findReplayedMessageId('st-1')).toBeNull();
  });

  it('findByState 兼容 snake_case 返回值并暴露 expiresAt 供严格 TTL 判定', async () => {
    const { db } = fakeDb([{
      id: 7, state: 'st-1', app_id: 3, message_id: 'om-in', card_message_id: null,
      event_json: JSON.stringify({ messageId: 'om-in' }), status: 'SENT',
      binding_method: 'PASSWORD', replayed_at: null, expires_at: '2026-11-30 10:04:00',
    }]);
    const repo = new MysqlFeishuPendingBindingRepository(db);
    const row = await repo.findByState('st-1');
    expect(row).toMatchObject({ bindingMethod: 'PASSWORD', expiresAt: '2026-11-30 10:04:00' });
  });
});

import { describe, expect, it, vi } from 'vitest';

describe('MysqlFeishuPendingBindingRepository 补投幂等标记', () => {
  it('markReplayed 把落库消息 id 写到待绑定行', async () => {
    const db = { execute: vi.fn(async () => ({ affectedRows: 1 })) };
    const repo = new MysqlFeishuPendingBindingRepository(db as never);
    await repo.markReplayed('st-1', 99);
    const [sql, params] = db.execute.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain('UPDATE feishu_pending_binding_message SET replayed_message_id = ? WHERE state = ?');
    expect(params).toEqual([99, 'st-1']);
  });

  it('findReplayedMessageId 按 state 读待绑定行，不再扫 message.metadata', async () => {
    const db = { queryOne: vi.fn(async () => ({ replayedMessageId: 99 })) };
    const repo = new MysqlFeishuPendingBindingRepository(db as never);
    expect(await repo.findReplayedMessageId('st-1')).toBe(99);
    const [sql, params] = db.queryOne.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain('FROM feishu_pending_binding_message WHERE state = ?');
    expect(sql).not.toContain('JSON_EXTRACT');
    expect(sql).not.toMatch(/FROM\s+`?message`?\s/i);
    expect(params).toEqual(['st-1']);

    // 未登记（NULL / 行不存在）→ null
    db.queryOne.mockResolvedValueOnce({ replayedMessageId: null });
    expect(await repo.findReplayedMessageId('st-2')).toBeNull();
    db.queryOne.mockResolvedValueOnce(null);
    expect(await repo.findReplayedMessageId('st-3')).toBeNull();
  });
});
