import { describe, expect, it, vi } from 'vitest';
import { Db } from '../db/db.js';
import { fakeDbPool } from '../testing/fake-db-pool.js';
import { sqlCall, sqlOf } from '../testing/db-call.js';
import { WeixinInboundMessageRepository } from './inbound-message.repository.js';

function setup() {
  const execute = vi.fn(async () => [{ affectedRows: 7 }, []]);
  const db = new Db(fakeDbPool({ query: vi.fn(), execute }));
  return { repo: new WeixinInboundMessageRepository(db), execute };
}

describe('WeixinInboundMessageRepository terminal retention cleanup', () => {
  it('只删除终态记录，保留 CLAIMED 并钳制单批上限', async () => {
    const { repo, execute } = setup();

    await expect(repo.deleteTerminalBatch('2026-10-05 00:00:00', 999999)).resolves.toBe(7);

    const call = execute.mock.calls[0];
    expect(sqlOf(call)).toBe(
      `DELETE FROM weixin_inbound_message
       WHERE status IN ('DONE', 'FAILED') AND updated_at < ?
       ORDER BY updated_at, id LIMIT 5000`,
    );
    expect(sqlCall(call).values).toEqual(['2026-10-05 00:00:00']);
    expect(sqlOf(call)).not.toContain("'CLAIMED'");
  });

  it('非正数批次上限至少保留 1 条，避免清理空转', async () => {
    const { repo, execute } = setup();

    await repo.deleteTerminalBatch('2026-10-05 00:00:00', 0);

    const call = execute.mock.calls[0];
    expect(sqlOf(call)).toContain('LIMIT 1');
    expect(sqlCall(call).values).toEqual(['2026-10-05 00:00:00']);
  });
});

describe('WeixinInboundMessageRepository resend reclaim', () => {
  it('清理与合法重发并发时用 upsert 保证幂等行仍存在', async () => {
    const { repo, execute } = setup();

    await repo.reclaimForResend('acc', 'key', '{"text":"hi"}');

    const call = execute.mock.calls[0];
    expect(sqlOf(call)).toContain('ON DUPLICATE KEY UPDATE status = \'CLAIMED\'');
    expect(sqlCall(call).values).toEqual(['acc', 'key', '{"text":"hi"}']);
  });
});
