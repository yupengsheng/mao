import { describe, expect, it, vi } from 'vitest';
import { PENDING_CLAIM_STALE_MS, PENDING_RECOVER_GRACE_MS } from '../channel-bind/pending-binding-policy.js';
import { MysqlDingtalkPendingBindingRepository } from './pending-binding.repository.js';

const NOW = Date.parse('2026-11-30T10:00:00Z');

function fakeDb(rows: Record<string, unknown>[] = []) {
  const insert = vi.fn(async () => 1);
  const execute = vi.fn(async (_sql: string, _params: unknown[] = []) => ({ affectedRows: _sql.includes('DELETE') ? 3 : 1 }));
  const query = vi.fn(async () => rows);
  const queryOne = vi.fn(async () => rows[0] ?? null);
  return { db: { insert, execute, query, queryOne } as never, insert, execute, query, queryOne };
}

function dbRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    state: 'st-1',
    botId: 5,
    messageId: 'msg-1',
    cardMessageId: 'out-track-1',
    payload: JSON.stringify({ messageId: 'msg-1', senderUserid: 'u1' }),
    status: 'SENT',
    bindingMethod: 'PASSWORD',
    expiresAt: '2026-11-30 10:14:00',
    updatedAt: '2026-11-30 09:59:00',
    ...overrides,
  };
}

describe('MysqlDingtalkPendingBindingRepository · 生命周期', () => {
  it('insert 落库 message_id / card_message_id 与 expires_at', async () => {
    const { db, insert } = fakeDb();
    const repo = new MysqlDingtalkPendingBindingRepository(db);
    const expiresAt = new Date(NOW + 15 * 60_000);
    await repo.insert({ state: 'st-1', botId: 5, messageId: 'msg-1', event: { messageId: 'msg-1' } as never }, expiresAt);
    expect(insert).toHaveBeenCalledWith('dingtalk_pending_binding_message', expect.objectContaining({
      state: 'st-1',
      botId: 5,
      messageId: 'msg-1',
      status: 'PENDING',
      expiresAt,
    }));
  });

  it('markSent 带卡片 id 时一并回写 card_message_id', async () => {
    const { db, execute } = fakeDb();
    const repo = new MysqlDingtalkPendingBindingRepository(db);
    await repo.markSent('st-1', 'out-track-1');
    expect(execute.mock.calls[0][0]).toContain('SET card_message_id = ?');
    expect(execute.mock.calls[0][1]).toEqual(['out-track-1', 'st-1']);
  });

  it('markSent 无卡片 id 时只置 SENT', async () => {
    const { db, execute } = fakeDb();
    const repo = new MysqlDingtalkPendingBindingRepository(db);
    await repo.markSent('st-1');
    expect(execute.mock.calls[0][0]).toContain("SET status = 'SENT'");
  });

  it('claim 只认「有效期 + 救援窗口内」的 SENT 或卡住的 CLAIMED', async () => {
    const { db, queryOne } = fakeDb([dbRow()]);
    const repo = new MysqlDingtalkPendingBindingRepository(db);
    const claimed = await repo.claim('st-1');
    expect(claimed).toMatchObject({ state: 'st-1', status: 'CLAIMED', messageId: 'msg-1', bindingMethod: 'PASSWORD' });
    const [sql, params] = queryOne.mock.calls[0] as unknown as [string, Date[]];
    expect(sql).toContain("status = 'SENT' AND expires_at > ?");
    expect(Math.abs(params[1].getTime() - (Date.now() - PENDING_RECOVER_GRACE_MS))).toBeLessThan(5_000);
    expect(Math.abs(params[2].getTime() - (Date.now() - PENDING_CLAIM_STALE_MS))).toBeLessThan(5_000);
  });

  it('listForRecovery 映射生命周期字段', async () => {
    const { db, query } = fakeDb([dbRow()]);
    const repo = new MysqlDingtalkPendingBindingRepository(db);
    const rows = await repo.listForRecovery(NOW);
    expect(rows[0]).toMatchObject({
      state: 'st-1', botId: 5, status: 'SENT', expiresAt: '2026-11-30 10:14:00', updatedAt: '2026-11-30 09:59:00',
    });
    const [sql, params] = query.mock.calls[0] as unknown as [string, Date[]];
    expect(sql).toContain("status = 'CLAIMED' AND updated_at < ?");
    expect(Math.abs(params[0].getTime() - (NOW - PENDING_RECOVER_GRACE_MS))).toBeLessThan(1_000);
  });

  it('expireOverdue / deleteTerminalOlderThan 口径与飞书一致', async () => {
    const { db, execute } = fakeDb();
    const repo = new MysqlDingtalkPendingBindingRepository(db);
    expect(await repo.expireOverdue(NOW)).toBe(1);
    expect(execute.mock.calls[0][0]).toContain("SET status = 'EXPIRED'");
    expect(await repo.deleteTerminalOlderThan(NOW)).toBe(3);
    expect(execute.mock.calls[1][0]).toContain("status IN ('COMPLETED', 'FAILED', 'EXPIRED')");
  });
});

import { describe, expect, it, vi } from 'vitest';

describe('MysqlDingtalkPendingBindingRepository 补投幂等标记', () => {
  it('markReplayed 把落库消息 id 写到待绑定行', async () => {
    const db = { execute: vi.fn(async () => ({ affectedRows: 1 })) };
    const repo = new MysqlDingtalkPendingBindingRepository(db as never);
    await repo.markReplayed('st-1', 99);
    const [sql, params] = db.execute.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain('UPDATE dingtalk_pending_binding_message SET replayed_message_id = ? WHERE state = ?');
    expect(params).toEqual([99, 'st-1']);
  });

  it('findReplayedMessageId 按 state 读待绑定行，不再扫 message.metadata', async () => {
    const db = { queryOne: vi.fn(async () => ({ replayedMessageId: 99 })) };
    const repo = new MysqlDingtalkPendingBindingRepository(db as never);
    expect(await repo.findReplayedMessageId('st-1')).toBe(99);
    const [sql, params] = db.queryOne.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain('FROM dingtalk_pending_binding_message WHERE state = ?');
    expect(sql).not.toContain('JSON_EXTRACT');
    expect(sql).not.toMatch(/FROM\s+`?message`?\s/i);
    expect(params).toEqual(['st-1']);

    db.queryOne.mockResolvedValueOnce({ replayedMessageId: null });
    expect(await repo.findReplayedMessageId('st-2')).toBeNull();
    db.queryOne.mockResolvedValueOnce(null);
    expect(await repo.findReplayedMessageId('st-3')).toBeNull();
  });
});
