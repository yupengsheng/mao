import { describe, expect, it, vi } from 'vitest';
import { describe, expect, it, vi } from 'vitest';
import { Db } from '../db/db.js';
import { fakeDbPool } from '../testing/fake-db-pool.js';
import { sqlCall, sqlOf } from '../testing/db-call.js';
import { MysqlFeishuMessageRepository } from './message.repository.js';

// 只替换驱动层，保留真实 Db 的 snake_case → camelCase 转换契约。
function expectDbCall(fn: { mock: { calls: readonly unknown[][] } }, expectedSql: unknown, expectedValues: unknown[]): void {
  const call = fn.mock.calls[0];
  expect(sqlOf(call)).toEqual(expectedSql);
  expect(sqlCall(call).values).toEqual(expectedValues);
}

function setup(rows: Record<string, unknown>[]) {
  const query = vi.fn(async () => [rows, []]);
  const execute = vi.fn(async () => [{ affectedRows: 3 }, []]);
  const db = new Db(fakeDbPool({ query, execute }));
  return { repo: new MysqlFeishuMessageRepository(db), query, execute };
}

describe('MysqlFeishuMessageRepository active conversation pointer', () => {
  it('only returns a pointer whose session still exists', async () => {
    const { repo, query } = setup([{ session_id: 9, app_id: '1', chat_id: 'oc_group', owner_user_id: 3 }]);

    await expect(repo.findGroupConversation('1', 'oc_group')).resolves.toMatchObject({ sessionId: 9 });
    expectDbCall(query,
      expect.stringContaining('JOIN `session` s ON s.id = c.session_id AND s.deleted = 0'),
      ['1', 'oc_group'],
    );
  });

  it('applies the owner filter when looking up a p2p pointer', async () => {
    const { repo, query } = setup([]);

    await expect(repo.findGroupConversation('1', 'p2p:union:on_user', 3)).resolves.toBeNull();
    expectDbCall(query,
      expect.stringContaining('WHERE c.app_id = ? AND c.chat_id = ? AND c.owner_user_id = ? LIMIT 1'),
      ['1', 'p2p:union:on_user', 3],
    );
  });

  it('resets group context columns before switching the active session', async () => {
    const { repo, execute } = setup([{ session_id: 10, app_id: '1', chat_id: 'oc_group', owner_user_id: 3 }]);

    await repo.saveConversation({ appId: '1', chatId: 'oc_group', sessionId: 10, ownerUserId: 3, workspace: '/ws' });

    const sql = sqlOf(execute.mock.calls[0]);
    expect(sql).toContain('last_context_log_id = IF(session_id = VALUES(session_id), last_context_log_id, 0)');
    expect(sql).toContain('context_summary = IF(session_id = VALUES(session_id), context_summary, NULL)');
    expect(sql).toContain('context_summary_log_id = IF(session_id = VALUES(session_id), context_summary_log_id, 0)');
    expect(sql.indexOf('last_context_log_id = IF')).toBeLessThan(sql.indexOf('session_id = VALUES(session_id), owner_user_id'));
  });
});

describe('MysqlFeishuMessageRepository p2p mapping', () => {
  it('returns the mapped session after Db converts column names', async () => {
    const { repo, query } = setup([{ session_id: 5 }]);
    expect(await repo.findP2pMessageSession('1', 'om_assistant')).toBe(5);
    expectDbCall(query,
      'SELECT session_id FROM feishu_p2p_message WHERE app_id = ? AND message_id = ? LIMIT 1',
      ['1', 'om_assistant'],
    );
  });

  it('returns null for an unmapped message', async () => {
    const { repo } = setup([]);
    expect(await repo.findP2pMessageSession('1', 'om_missing')).toBeNull();
  });

  it('does not query for an empty message id', async () => {
    const { repo, query } = setup([]);
    expect(await repo.findP2pMessageSession('1', '')).toBeNull();
    expect(query).not.toHaveBeenCalled();
  });
});

describe('MysqlFeishuMessageRepository thread mapping', () => {
  it('returns the topic root message id for a topic session', async () => {
    const { repo, query } = setup([{ root_message_id: 'om_root' }]);
    expect(await repo.findThreadRootMessageId(7)).toBe('om_root');
    expectDbCall(query,
      'SELECT root_message_id FROM feishu_thread_session WHERE session_id = ? LIMIT 1',
      [7],
    );
  });

  it('returns null for a session without a topic mapping', async () => {
    const { repo } = setup([]);
    expect(await repo.findThreadRootMessageId(7)).toBeNull();
  });

  it('only returns a topic mapping whose session is still active', async () => {
    const { repo, query } = setup([{ session_id: 12, root_message_id: 'om_root', last_context_log_id: 3 }]);

    await expect(repo.findThreadSession('1', 'omt_1')).resolves.toEqual({
      sessionId: 12, rootMessageId: 'om_root', lastContextLogId: 3,
    });
    expectDbCall(query,
      `SELECT t.session_id, t.root_message_id, t.last_context_log_id FROM feishu_thread_session t
       JOIN \`session\` s ON s.id = t.session_id AND s.deleted = 0
       WHERE t.app_id = ? AND t.thread_id = ? LIMIT 1`,
      ['1', 'omt_1'],
    );
  });

  it('does not query for an empty thread id', async () => {
    const { repo, query } = setup([]);

    await expect(repo.findThreadSession('1', '')).resolves.toBeNull();
    expect(query).not.toHaveBeenCalled();
  });

  it('replaces an old topic mapping and only resets watermark for a new session', async () => {
    const { repo, execute } = setup([]);

    await repo.recordThreadSession({
      appId: '1', chatId: 'oc_group', threadId: 'omt_1', rootMessageId: 'om_root', sessionId: 12,
    });
    expectDbCall(execute,
      `INSERT INTO feishu_thread_session (app_id, chat_id, thread_id, root_message_id, session_id)
       VALUES (?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         last_context_log_id = IF(session_id = VALUES(session_id), last_context_log_id, 0),
         chat_id = VALUES(chat_id), root_message_id = VALUES(root_message_id),
         session_id = VALUES(session_id)`,
      ['1', 'oc_group', 'omt_1', 'om_root', 12],
    );
    const sql = sqlOf(execute.mock.calls[0]);
    expect(sql.indexOf('last_context_log_id = IF')).toBeLessThan(sql.indexOf('session_id = VALUES(session_id)'));
  });

  it('does not write an empty thread mapping', async () => {
    const { repo, execute } = setup([]);

    await repo.recordThreadSession({
      appId: '1', chatId: 'oc_group', threadId: '', rootMessageId: 'om_root', sessionId: 12,
    });
    expect(execute).not.toHaveBeenCalled();
  });
});

describe('MysqlFeishuMessageRepository pending enrichment rows', () => {
  it('lists group-scope pending rows ordered by id with the default limit', async () => {
    const { repo, query } = setup([{ id: 3, message_id: 'om_a', msg_type: 'merge_forward' }]);
    const rows = await repo.listPendingGroupMessages('1', 'oc_group');
    expect(rows).toEqual([{ id: 3, messageId: 'om_a', msgType: 'merge_forward' }]);
    expectDbCall(query,
      `SELECT id, message_id, msg_type FROM feishu_group_message_log
       WHERE app_id = ? AND chat_id = ? AND enrich_pending = 1 AND thread_id IS NULL
       ORDER BY id ASC LIMIT 10`,
      ['1', 'oc_group', 10],
    );
  });

  it('filters by thread and clamps the limit for topic scope', async () => {
    const { repo, query } = setup([]);
    await repo.listPendingGroupMessages('1', 'oc_group', 'omt_1', 500);
    expectDbCall(query,
      `SELECT id, message_id, msg_type FROM feishu_group_message_log
       WHERE app_id = ? AND chat_id = ? AND enrich_pending = 1 AND thread_id = ?
       ORDER BY id ASC LIMIT 50`,
      ['1', 'oc_group', 'omt_1', 50],
    );
  });

  it('does not query with a non-positive limit', async () => {
    const { repo, query } = setup([]);
    await repo.listPendingGroupMessages('1', 'oc_group', null, 0);
    expectDbCall(query,expect.stringContaining('LIMIT 1'), ['1', 'oc_group', 1]);
  });
});

describe('MysqlFeishuMessageRepository inbound event cleanup', () => {
  it('deletes expired rows in id order with a clamped limit', async () => {
    const { repo, execute } = setup([]);

    await expect(repo.deleteInboundBatch('2026-10-05 00:00:00', 999999)).resolves.toBe(3);

    expectDbCall(execute,
      'DELETE FROM feishu_inbound_event WHERE created_at < ? ORDER BY id LIMIT 5000',
      ['2026-10-05 00:00:00'],
    );
  });

  it('keeps at least one row per batch for a non-positive limit', async () => {
    const { repo, execute } = setup([]);

    await repo.deleteInboundBatch('2026-10-05 00:00:00', 0);

    expectDbCall(execute,expect.stringContaining('LIMIT 1'), ['2026-10-05 00:00:00']);
  });
});

describe('MysqlFeishuMessageRepository group message log cleanup', () => {
  it('deletes only enriched rows ordered by created_at and id', async () => {
    const { repo, execute } = setup([]);

    await expect(repo.deleteEnrichedGroupMessageBatch('2026-10-06 00:00:00', 999999)).resolves.toBe(3);

    expectDbCall(execute,
      `DELETE FROM feishu_group_message_log
       WHERE enrich_pending = 0 AND created_at < ?
       ORDER BY created_at, id LIMIT 5000`,
      ['2026-10-06 00:00:00'],
    );
  });

  it('deletes only stale pending rows ordered by created_at and id', async () => {
    const { repo, execute } = setup([]);

    await repo.deleteStalePendingGroupMessageBatch('2026-08-07 00:00:00', 10);

    expectDbCall(execute,
      `DELETE FROM feishu_group_message_log
       WHERE enrich_pending = 1 AND created_at < ?
       ORDER BY created_at, id LIMIT 10`,
      ['2026-08-07 00:00:00'],
    );
  });

  it('keeps at least one row per batch for a non-positive limit', async () => {
    const { repo, execute } = setup([]);

    await repo.deleteEnrichedGroupMessageBatch('2026-10-06 00:00:00', 0);

    expectDbCall(execute,expect.stringContaining('LIMIT 1'), ['2026-10-06 00:00:00']);
  });
});

describe('MysqlFeishuMessageRepository p2p message cleanup', () => {
  it('deletes expired mappings ordered by created_at and id', async () => {
    const { repo, execute } = setup([]);

    await expect(repo.deleteP2pMessageBatch('2026-05-09 00:00:00', 999999)).resolves.toBe(3);

    expectDbCall(execute,
      `DELETE FROM feishu_p2p_message
       WHERE created_at < ?
       ORDER BY created_at, id LIMIT 5000`,
      ['2026-05-09 00:00:00'],
    );
  });

  it('keeps at least one row per batch for a non-positive limit', async () => {
    const { repo, execute } = setup([]);

    await repo.deleteP2pMessageBatch('2026-05-09 00:00:00', 0);

    expectDbCall(execute,expect.stringContaining('LIMIT 1'), ['2026-05-09 00:00:00']);
  });
});
