import { describe, expect, it, vi } from 'vitest';
import { BusinessException } from '../common/business-exception.js';
import { ErrorCode } from '../common/error-code.js';
import { WEIXIN_PROJECT_KEY } from '../domain/types.js';
import {
  MemoryService,
  computeDedupHash,
  isRobotChannelProjectKey,
  memoryContentLength,
  normalizeMemoryContent,
} from './memory.service.js';
import type { MemoryRepository } from './memory.repository.js';
import type { MemoryItemRow } from './types.js';

function repo(): MemoryRepository {
  return {
    page: vi.fn(async () => []),
    count: vi.fn(async () => 0),
    countActive: vi.fn(async () => 0),
    findById: vi.fn(async () => null),
    findByHash: vi.fn(async () => null),
    insert: vi.fn(async () => 1),
    updateContent: vi.fn(async () => undefined),
    updateStatus: vi.fn(async () => undefined),
    dismiss: vi.fn(async () => undefined),
    touch: vi.fn(async () => undefined),
    deleteById: vi.fn(async () => undefined),
    listActiveUser: vi.fn(async () => []),
    listActiveProject: vi.fn(async () => []),
    findPreference: vi.fn(async () => null),
    insertPreference: vi.fn(async () => undefined),
    updatePreference: vi.fn(async () => undefined),
    withUserLock: vi.fn(async (_userId: number, fn: (db: unknown) => Promise<unknown>) => fn({})),
    listEnabledRules: vi.fn(async () => []),
    listRules: vi.fn(async () => []),
    findRule: vi.fn(async () => null),
    insertRule: vi.fn(async () => 1),
    updateRule: vi.fn(async () => undefined),
    deleteRule: vi.fn(async () => undefined),
  } as never as MemoryRepository;
}

function row(overrides: Partial<MemoryItemRow> = {}): MemoryItemRow {
  return {
    id: 1,
    userId: 7,
    scope: 'USER',
    projectKey: '',
    content: '输出报告用中文',
    source: 'MANUAL',
    status: 'ACTIVE',
    dedupHash: 'h',
    originSessionId: null,
    createdAt: '2026-10-02 10:00:00',
    updatedAt: '2026-10-02 10:00:00',
    ...overrides,
  };
}

function codeOf(fn: () => Promise<unknown>): Promise<number> {
  return fn().then(
    () => 0,
    (e) => (e instanceof BusinessException ? e.code : -1),
  );
}

describe('memory content normalization and dedup hash', () => {
  it('normalizesTrimAndCollapsesWhitespace', () => {
    expect(normalizeMemoryContent('  输出  报告\t用\n\n中文  ')).toBe('输出 报告 用 中文');
    expect(normalizeMemoryContent(null)).toBe('');
    expect(memoryContentLength('a👍b')).toBe(3);
  });

  it('sameNormalizedContentYieldsSameHashRegardlessOfRawWhitespace', () => {
    const a = computeDedupHash('USER', '', normalizeMemoryContent('输出  报告用中文'));
    const b = computeDedupHash('USER', '', normalizeMemoryContent(' 输出 报告用中文 '));
    expect(a).toBe(b);
    expect(a).toMatch(/^[0-9a-f]{40}$/);
  });

  it('hashSeparatesScopeAndProjectKey', () => {
    const user = computeDedupHash('USER', '', 'x');
    const project = computeDedupHash('PROJECT', 'mao', 'x');
    const otherProject = computeDedupHash('PROJECT', 'web', 'x');
    expect(new Set([user, project, otherProject]).size).toBe(3);
  });
});

describe('robot channel project keys', () => {
  it('flagsWeixinAndFeishuKeysButKeepsRealProjects', () => {
    expect(isRobotChannelProjectKey(WEIXIN_PROJECT_KEY, null)).toBe(true);
    expect(isRobotChannelProjectKey('feishu-2-private-9', null)).toBe(true);
    // 飞书群聊键仅靠 workspace 识别不到，前缀判定兜底（手工创建路径无 workspace）
    expect(isRobotChannelProjectKey('feishu-chat-1-oc_abc', null)).toBe(true);
    expect(isRobotChannelProjectKey('oc_abc', '/opt/mao-data/workspace/feishu-chat/3/oc_abc')).toBe(true);
    expect(isRobotChannelProjectKey('mao', null)).toBe(false);
    expect(isRobotChannelProjectKey(null, null)).toBe(false);
  });
});

describe('MemoryService governance and admin methods', () => {
  it.each(['user', 'admin'] as const)('%s explicitly dismisses with USER reason even if already evicted', async (actor) => {
    for (const status of ['ACTIVE', 'DISMISSED']) {
      const r = repo();
      vi.mocked(r.findById).mockResolvedValue(row({ status, dismissReason: 'EVICTED' }));
      const svc = new MemoryService(r, { listProjectKeyRows: async () => [] });
      if (actor === 'user') await svc.update(7, 1, { status: 'DISMISSED' });
      else await svc.updateForAdmin(1, { status: 'DISMISSED' });
      expect(r.dismiss).toHaveBeenCalledWith(1, 'USER', expect.anything());
      expect(r.updateStatus).not.toHaveBeenCalled();
    }
  });

  it('adminEditsOtherUserButUsesSameDedupAndLimits', async () => {
    const r = repo();
    vi.mocked(r.findById).mockResolvedValue(row({ userId: 8, content: '旧内容', status: 'DISMISSED' }));
    const svc = new MemoryService(r, { listProjectKeyRows: async () => [] });
    await svc.updateForAdmin(1, { content: ' 新  内容 ' });
    expect(r.updateContent).toHaveBeenCalledWith(1, '新 内容', computeDedupHash('USER', '', '新 内容'), expect.anything());
    expect(r.findByHash).toHaveBeenCalledWith(8, computeDedupHash('USER', '', '新 内容'), expect.anything());
    expect(r.updateStatus).not.toHaveBeenCalled();
    vi.mocked(r.countActive).mockResolvedValue(200);
    expect(await codeOf(() => svc.updateForAdmin(1, { status: 'ACTIVE' }))).toBe(ErrorCode.MEMORY_LIMIT_EXCEEDED.code);
    vi.mocked(r.findByHash).mockResolvedValue(row({ id: 9, userId: 8 }));
    expect(await codeOf(() => svc.updateForAdmin(1, { content: '重复内容' }))).toBe(ErrorCode.MEMORY_CONTENT_DUPLICATE.code);
    await svc.removeForAdmin(1);
    expect(r.deleteById).toHaveBeenCalledWith(1, expect.anything());
    vi.mocked(r.findById).mockResolvedValue(null);
    expect(await codeOf(() => svc.updateForAdmin(1, { content: 'x' }))).toBe(ErrorCode.MEMORY_ITEM_NOT_FOUND.code);
    expect(await codeOf(() => svc.removeForAdmin(0))).toBe(ErrorCode.MEMORY_ITEM_NOT_FOUND.code);
  });

  it('adminCreateMatchesUserCreateManualSourceAndValidation', async () => {
    const r = repo();
    vi.mocked(r.findById).mockResolvedValue(row());
    const svc = new MemoryService(r, { listProjectKeyRows: async () => [] });
    await svc.create(7, { scope: 'USER', content: ' 新  内容 ' });
    await svc.createForAdmin(7, { scope: 'USER', content: ' 新  内容 ' });
    const calls = vi.mocked(r.insert).mock.calls;
    expect(calls[0]).toEqual(calls[1]);
    expect(calls[1][0]).toMatchObject({ source: 'MANUAL', status: 'ACTIVE', content: '新 内容', originSessionId: null });
    expect(await codeOf(() => svc.createForAdmin(7, { scope: 'PROJECT', projectKey: 'weixin-bot', content: 'x' }))).toBe(ErrorCode.PARAM_INVALID.code);
    vi.mocked(r.countActive).mockResolvedValue(200);
    expect(await codeOf(() => svc.createForAdmin(7, { scope: 'USER', content: 'x' }))).toBe(ErrorCode.MEMORY_LIMIT_EXCEEDED.code);
  });

  it('adminListSupportsCrossUserButUserListForcesOwner', async () => {
    const r = repo();
    const svc = new MemoryService(r, { listProjectKeyRows: async () => [] });
    await svc.listForAdmin({ userId: null, keyword: 'k', source: 'AUTO', updatedFrom: '2026-11-01 00:00:00', page: 2, pageSize: 10 });
    expect(r.page).toHaveBeenLastCalledWith(expect.objectContaining({ userId: null, keyword: 'k', source: 'AUTO', updatedFrom: '2026-11-01 00:00:00' }));
    await svc.list(7, { userId: 8, page: 1, pageSize: 20 });
    expect(r.page).toHaveBeenLastCalledWith(expect.objectContaining({ userId: 7 }));
  });
});

describe('MemoryService.create', () => {
  it('rejectsBlankAndOverlongContent', async () => {
    const svc = new MemoryService(repo(), { listProjectKeyRows: async () => [] });
    expect(await codeOf(() => svc.create(7, { scope: 'USER', content: '   ' }))).toBe(ErrorCode.PARAM_INVALID.code);
    expect(await codeOf(() => svc.create(7, { scope: 'USER', content: '长'.repeat(501) }))).toBe(ErrorCode.PARAM_INVALID.code);
  });

  it('projectScopeRequiresProjectKeyAndRejectsRobotKeys', async () => {
    const svc = new MemoryService(repo(), { listProjectKeyRows: async () => [] });
    expect(await codeOf(() => svc.create(7, { scope: 'PROJECT', content: 'x' }))).toBe(ErrorCode.PARAM_INVALID.code);
    expect(await codeOf(() => svc.create(7, { scope: 'PROJECT', content: 'x', projectKey: WEIXIN_PROJECT_KEY }))).toBe(ErrorCode.PARAM_INVALID.code);
    expect(await codeOf(() => svc.create(7, { scope: 'PROJECT', content: 'x', projectKey: 'feishu-1-private-2' }))).toBe(ErrorCode.PARAM_INVALID.code);
  });

  it('enforcesActiveLimit200', async () => {
    const r = repo();
    (r.countActive as ReturnType<typeof vi.fn>).mockResolvedValue(200);
    const svc = new MemoryService(r, { listProjectKeyRows: async () => [] });
    expect(await codeOf(() => svc.create(7, { scope: 'USER', content: 'x' }))).toBe(ErrorCode.MEMORY_LIMIT_EXCEEDED.code);
    expect(r.insert).not.toHaveBeenCalled();
  });

  it('rejectsDuplicateContentWithinSameUser', async () => {
    const r = repo();
    (r.findByHash as ReturnType<typeof vi.fn>).mockResolvedValue(row());
    const svc = new MemoryService(r, { listProjectKeyRows: async () => [] });
    expect(await codeOf(() => svc.create(7, { scope: 'USER', content: '输出报告用中文' }))).toBe(ErrorCode.MEMORY_CONTENT_DUPLICATE.code);
    // 不同 scope 的相同内容各自独立去重：命中 USER 级哈希不挡 PROJECT 级新增
    (r.findByHash as ReturnType<typeof vi.fn>).mockImplementation(async (_uid, hash) => (
      hash === computeDedupHash('USER', '', '输出报告用中文') ? row() : null
    ));
    (r.insert as ReturnType<typeof vi.fn>).mockResolvedValue(6);
    (r.findById as ReturnType<typeof vi.fn>).mockResolvedValue(row({ id: 6, scope: 'PROJECT', projectKey: 'mao', dedupHash: computeDedupHash('PROJECT', 'mao', '输出报告用中文') }));
    const vo = await svc.create(7, { scope: 'PROJECT', content: '输出报告用中文', projectKey: 'mao' });
    expect(vo.scope).toBe('PROJECT');
    expect(vo.projectKey).toBe('mao');
  });

  it('insertsAsManualActiveAndNormalizesContent', async () => {
    const r = repo();
    (r.insert as ReturnType<typeof vi.fn>).mockResolvedValue(5);
    (r.findById as ReturnType<typeof vi.fn>).mockResolvedValue(row({ id: 5, content: '输出 报告用中文', dedupHash: computeDedupHash('USER', '', '输出 报告用中文') }));
    const svc = new MemoryService(r, { listProjectKeyRows: async () => [] });
    const vo = await svc.create(7, { scope: 'USER', content: '  输出  报告用中文 ' });
    expect(vo.source).toBe('MANUAL');
    expect(vo.status).toBe('ACTIVE');
    const inserted = (r.insert as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(inserted.content).toBe('输出 报告用中文');
    expect(inserted.dedupHash).toBe(computeDedupHash('USER', '', '输出 报告用中文'));
  });
});

describe('MemoryService.update', () => {
  it('editRecomputesHashAndReportsConflict', async () => {
    const r = repo();
    (r.findById as ReturnType<typeof vi.fn>).mockResolvedValue(row({ content: '旧内容', dedupHash: 'old' }));
    (r.findByHash as ReturnType<typeof vi.fn>).mockResolvedValue(row({ id: 9, content: '新内容', dedupHash: 'new' }));
    const svc = new MemoryService(r, { listProjectKeyRows: async () => [] });
    expect(await codeOf(() => svc.update(7, 1, { content: '新内容' }))).toBe(ErrorCode.MEMORY_CONTENT_DUPLICATE.code);
    expect(r.updateContent).not.toHaveBeenCalled();
  });

  it('editDoesNotChangeStatusAndKeepsDismissedAsDismissed', async () => {
    const r = repo();
    (r.findById as ReturnType<typeof vi.fn>).mockResolvedValue(row({ status: 'DISMISSED', content: '旧内容', dedupHash: 'old' }));
    (r.findByHash as ReturnType<typeof vi.fn>).mockResolvedValue(null);
    (r.updateContent as ReturnType<typeof vi.fn>).mockImplementation(async () => undefined);
    const svc = new MemoryService(r, { listProjectKeyRows: async () => [] });
    const vo = await svc.update(7, 1, { content: '编辑后的内容' });
    expect(vo.status).toBe('DISMISSED');
    expect(r.updateStatus).not.toHaveBeenCalled();
    expect(r.updateContent).toHaveBeenCalledWith(1, '编辑后的内容', computeDedupHash('USER', '', '编辑后的内容'), expect.anything());
  });

  it('restoreDismissedRequiresExplicitStatusSwitch', async () => {
    const r = repo();
    (r.findById as ReturnType<typeof vi.fn>).mockResolvedValue(row({ status: 'DISMISSED' }));
    const svc = new MemoryService(r, { listProjectKeyRows: async () => [] });
    await svc.update(7, 1, { content: null, status: 'ACTIVE' });
    expect(r.updateStatus).toHaveBeenCalledWith(1, 'ACTIVE', expect.anything());
  });

  it('restoreDismissedRespectsActiveLimit', async () => {
    const r = repo();
    (r.findById as ReturnType<typeof vi.fn>).mockResolvedValue(row({ status: 'DISMISSED' }));
    (r.countActive as ReturnType<typeof vi.fn>).mockResolvedValue(200);
    const svc = new MemoryService(r, { listProjectKeyRows: async () => [] });
    expect(await codeOf(() => svc.update(7, 1, { content: null, status: 'ACTIVE' }))).toBe(ErrorCode.MEMORY_LIMIT_EXCEEDED.code);
    expect(r.updateStatus).not.toHaveBeenCalled();
  });

  it('createMapsConcurrentDuplicateKeyRaceToBusinessCode', async () => {
    const r = repo();
    (r.insert as ReturnType<typeof vi.fn>).mockRejectedValue(Object.assign(new Error('Duplicate entry'), { errno: 1062 }));
    const svc = new MemoryService(r, { listProjectKeyRows: async () => [] });
    expect(await codeOf(() => svc.create(7, { scope: 'USER', content: '输出报告用中文' }))).toBe(ErrorCode.MEMORY_CONTENT_DUPLICATE.code);
  });

  it('crossUserUpdateIsNotFound', async () => {
    const r = repo();
    (r.findById as ReturnType<typeof vi.fn>).mockResolvedValue(row({ userId: 8 }));
    const svc = new MemoryService(r, { listProjectKeyRows: async () => [] });
    expect(await codeOf(() => svc.update(7, 1, { content: 'x' }))).toBe(ErrorCode.MEMORY_ITEM_NOT_FOUND.code);
  });
});

describe('MemoryService.remove and settings', () => {
  it('crossUserRemoveIsNotFound', async () => {
    const r = repo();
    (r.findById as ReturnType<typeof vi.fn>).mockResolvedValue(row({ userId: 8 }));
    const svc = new MemoryService(r, { listProjectKeyRows: async () => [] });
    expect(await codeOf(() => svc.remove(7, 1))).toBe(ErrorCode.MEMORY_ITEM_NOT_FOUND.code);
    expect(r.deleteById).not.toHaveBeenCalled();
  });

  it('settingsDefaultOffWithoutPreferenceRow', async () => {
    const r = repo();
    (r.findPreference as ReturnType<typeof vi.fn>).mockResolvedValue(null);
    const svc = new MemoryService(r, { listProjectKeyRows: async () => [] });
    // 默认关闭：未开启的用户不做自动抽取，现有功能零影响
    expect(await svc.getAutoCaptureEnabled(7)).toBe(false);
    (r.findPreference as ReturnType<typeof vi.fn>).mockResolvedValue({ userId: 7, autoCaptureEnabled: 0 });
    expect(await svc.getAutoCaptureEnabled(7)).toBe(false);
    (r.findPreference as ReturnType<typeof vi.fn>).mockResolvedValue({ userId: 7, autoCaptureEnabled: 1 });
    expect(await svc.getAutoCaptureEnabled(7)).toBe(true);
  });

  it('settingsInsertOrUpdateByRowPresence', async () => {
    const r = repo();
    (r.findPreference as ReturnType<typeof vi.fn>).mockResolvedValueOnce(null).mockResolvedValueOnce({ userId: 7, autoCaptureEnabled: 1 });
    const svc = new MemoryService(r, { listProjectKeyRows: async () => [] });
    await svc.updateAutoCaptureEnabled(7, false);
    expect(r.insertPreference).toHaveBeenCalledWith(7, false);
    await svc.updateAutoCaptureEnabled(7, false);
    expect(r.updatePreference).toHaveBeenCalledWith(7, false);
  });

  // ── 并发首调开关的主键冲突回归（评审确认缺陷的修复回归：1062 必须回落更新分支而非冒泡 500） ──
  it('settingsToggleSurvivesConcurrentFirstCallDuplicateKey', async () => {
    // 两个端/标签页首次同时打开开关：findPreference 双方都拿到 null → 并发 insertPreference，
    // 后到者撞 user_id 主键冲突（errno 1062）。当前实现未像 create/update 那样把唯一键冲突
    // 转为兜底分支，原始 DB 错误直接冒泡到路由 → 用户侧看到 500 而非开关生效
    const r = repo();
    (r.findPreference as ReturnType<typeof vi.fn>).mockResolvedValue(null);
    (r.insertPreference as ReturnType<typeof vi.fn>).mockRejectedValue(
      Object.assign(new Error("Duplicate entry '7' for key 'user_memory_preference.PRIMARY'"), { errno: 1062 }),
    );
    const svc = new MemoryService(r, { listProjectKeyRows: async () => [] });
    await expect(svc.updateAutoCaptureEnabled(7, true)).resolves.toBe(true);
  });
});

describe('MemoryService.list', () => {
  // ── 关键词透传接缝回归（评审确认缺陷的修复回归：service 重建 filter 时丢弃 keyword，搜索全程无效） ──
  it('passesKeywordThroughToPageAndCount', async () => {
    const r = repo();
    (r.page as ReturnType<typeof vi.fn>).mockResolvedValue([row()]);
    const svc = new MemoryService(r, { listProjectKeyRows: async () => [] });
    const page = await svc.list(7, { keyword: 'vitest', page: 2, pageSize: 10 });
    expect(r.page).toHaveBeenCalledWith(expect.objectContaining({ keyword: 'vitest', page: 2, pageSize: 10 }));
    expect(r.count).toHaveBeenCalledWith(expect.objectContaining({ keyword: 'vitest' }));
    expect(page.total).toBe(0);
  });

  it('normalizesAbsentKeywordToNullForBothQueries', async () => {
    const r = repo();
    const svc = new MemoryService(r, { listProjectKeyRows: async () => [] });
    await svc.list(7, { page: 1, pageSize: 20 });
    expect(r.page).toHaveBeenLastCalledWith(expect.objectContaining({ keyword: null }));
    expect(r.count).toHaveBeenLastCalledWith(expect.objectContaining({ keyword: null }));
  });
});

describe('MemoryService.listProjectKeys', () => {
  it('dedupesAndExcludesRobotChannelKeys', async () => {
    const svc = new MemoryService(repo(), {
      listProjectKeyRows: async () => [
        { projectKey: 'web', workspace: '/x/web' },
        { projectKey: 'web', workspace: '/y/web' },
        { projectKey: WEIXIN_PROJECT_KEY, workspace: null },
        { projectKey: 'feishu-2-private-9', workspace: null },
        { projectKey: 'oc_abc', workspace: '/opt/mao-data/workspace/feishu-chat/3/oc_abc' },
        { projectKey: '', workspace: null },
        { projectKey: 'mao', workspace: null },
      ],
    });
    expect(await svc.listProjectKeys(7)).toEqual(['mao', 'web']);
  });
});

describe('MemoryService.listForInjection', () => {
  function userRows(n: number): MemoryItemRow[] {
    return Array.from({ length: n }, (_, i) => row({ id: i + 1, scope: 'USER', content: `user-${i}` }));
  }

  function projectRows(n: number): MemoryItemRow[] {
    return Array.from({ length: n }, (_, i) => row({ id: 100 + i, scope: 'PROJECT', projectKey: 'mao', content: `project-${i}` }));
  }

  it('truncatesTo8UserAnd12Project', async () => {
    const r = repo();
    (r.listActiveUser as ReturnType<typeof vi.fn>).mockResolvedValue(userRows(8));
    (r.listActiveProject as ReturnType<typeof vi.fn>).mockResolvedValue(projectRows(12));
    const svc = new MemoryService(r, { listProjectKeyRows: async () => [] });
    const hints = await svc.listForInjection(7, 'mao', '/ws/mao');
    expect(r.listActiveUser).toHaveBeenCalledWith(7, 8);
    expect(r.listActiveProject).toHaveBeenCalledWith(7, 'mao', 12);
    expect(hints.filter((h) => h.scope === 'USER')).toHaveLength(8);
    expect(hints.filter((h) => h.scope === 'PROJECT')).toHaveLength(12);
    expect(hints.every((h) => h.scope === 'PROJECT' ? h.projectKey === 'mao' : h.projectKey === null)).toBe(true);
  });

  it('nullOrRobotProjectKeyQueriesUserScopeOnly', async () => {
    const r = repo();
    (r.listActiveUser as ReturnType<typeof vi.fn>).mockResolvedValue(userRows(2));
    const svc = new MemoryService(r, { listProjectKeyRows: async () => [] });
    expect(await svc.listForInjection(7, null, null)).toHaveLength(2);
    expect(await svc.listForInjection(7, WEIXIN_PROJECT_KEY, null)).toHaveLength(2);
    expect(await svc.listForInjection(7, 'feishu-2-private-9', null)).toHaveLength(2);
    expect(await svc.listForInjection(7, 'oc_abc', '/opt/mao-data/workspace/feishu-chat/3/oc_abc')).toHaveLength(2);
    expect(r.listActiveProject).not.toHaveBeenCalled();
  });

  it('injectionOrderFollowsRepositoryIdAscendingNotRowArrivalOrder', async () => {
    // 仓储层已把输出稳定为 id ASC；service 必须按该顺序原样注入，
    // 这样「某条记忆被 touch 导致行序变化」不会改变注入顺序与整块文本。
    const r = repo();
    const touched = userRows(3).map((row) => ({ ...row, content: `${row.content} (touched)` }));
    (r.listActiveUser as ReturnType<typeof vi.fn>).mockResolvedValueOnce(touched);
    const svc = new MemoryService(r, { listProjectKeyRows: async () => [] });
    const hints = await svc.listForInjection(7, null, null);
    expect(hints.map((h) => h.id)).toEqual([1, 2, 3]);
    expect(hints.map((h) => h.content)).toEqual(touched.map((row) => row.content));
  });
});

describe('memory capture rules', () => {
  function ruleRow(overrides: Record<string, unknown> = {}) {
    return {
      id: 1,
      userId: 7,
      content: '别记分支名',
      enabled: 1,
      createdAt: '2026-12-23 10:00:00',
      updatedAt: '2026-12-23 10:00:00',
      ...overrides,
    };
  }

  it('listsRulesMapsTinyintEnabledToBooleanWithoutUserId', async () => {
    const r = repo();
    (r.listRules as ReturnType<typeof vi.fn>).mockResolvedValue([
      ruleRow({ id: 1, enabled: 1 }),
      ruleRow({ id: 2, content: '停用项', enabled: 0 }),
    ]);
    const svc = new MemoryService(r, { listProjectKeyRows: async () => [] });
    const rules = await svc.listRules(7);
    expect(rules).toEqual([
      { id: 1, content: '别记分支名', enabled: true, createdAt: '2026-12-23 10:00:00', updatedAt: '2026-12-23 10:00:00' },
      { id: 2, content: '停用项', enabled: false, createdAt: '2026-12-23 10:00:00', updatedAt: '2026-12-23 10:00:00' },
    ]);
    expect('userId' in rules[0]).toBe(false);
  });

  it('createRuleNormalizesWhitespaceAndReturnsRow', async () => {
    const r = repo();
    (r.insertRule as ReturnType<typeof vi.fn>).mockResolvedValue(5);
    (r.findRule as ReturnType<typeof vi.fn>).mockResolvedValue(ruleRow({ id: 5, content: '别记 分支名' }));
    const svc = new MemoryService(r, { listProjectKeyRows: async () => [] });
    const vo = await svc.createRule(7, '  别记\n分支名  ');
    expect(r.insertRule).toHaveBeenCalledWith(7, '别记 分支名');
    expect(vo.id).toBe(5);
  });

  it('createRuleRejectsEmptyAndOver500Chars', async () => {
    const r = repo();
    const svc = new MemoryService(r, { listProjectKeyRows: async () => [] });
    expect(await codeOf(() => svc.createRule(7, '   '))).toBe(ErrorCode.PARAM_INVALID.code);
    expect(await codeOf(() => svc.createRule(7, '长'.repeat(501)))).toBe(ErrorCode.PARAM_INVALID.code);
    expect(r.insertRule).not.toHaveBeenCalled();
    // 500 字边界接受
    (r.findRule as ReturnType<typeof vi.fn>).mockResolvedValue(ruleRow({ content: '长'.repeat(500) }));
    await expect(svc.createRule(7, '长'.repeat(500))).resolves.toMatchObject({ id: 1 });
  });

  it('updateRuleRequiresOwnershipBeforeWriting', async () => {
    const r = repo();
    const svc = new MemoryService(r, { listProjectKeyRows: async () => [] });
    expect(await codeOf(() => svc.updateRule(7, 9, { enabled: false }))).toBe(ErrorCode.MEMORY_RULE_NOT_FOUND.code);
    expect(await codeOf(() => svc.updateRule(7, 0, { enabled: false }))).toBe(ErrorCode.MEMORY_RULE_NOT_FOUND.code);
    expect(r.updateRule).not.toHaveBeenCalled();
  });

  it('updateRuleWithSameValuesStillSucceeds', async () => {
    const r = repo();
    (r.findRule as ReturnType<typeof vi.fn>).mockResolvedValue(ruleRow({ id: 3, enabled: 1 }));
    const svc = new MemoryService(r, { listProjectKeyRows: async () => [] });
    const vo = await svc.updateRule(7, 3, { content: '别记分支名', enabled: true });
    expect(vo.id).toBe(3);
    expect(r.updateRule).toHaveBeenCalledWith(7, 3, { content: '别记分支名', enabled: true });
  });

  it('updateRuleRejectsEmptyPatchAndNonBooleanEnabled', async () => {
    const r = repo();
    (r.findRule as ReturnType<typeof vi.fn>).mockResolvedValue(ruleRow({ id: 3 }));
    const svc = new MemoryService(r, { listProjectKeyRows: async () => [] });
    expect(await codeOf(() => svc.updateRule(7, 3, {}))).toBe(ErrorCode.PARAM_INVALID.code);
    expect(await codeOf(() => svc.updateRule(7, 3, { enabled: 'yes' }))).toBe(ErrorCode.PARAM_INVALID.code);
    expect(await codeOf(() => svc.updateRule(7, 3, { content: '' }))).toBe(ErrorCode.PARAM_INVALID.code);
    expect(r.updateRule).not.toHaveBeenCalled();
  });

  it('removeRuleChecksOwnershipThenDeletes', async () => {
    const r = repo();
    const svc = new MemoryService(r, { listProjectKeyRows: async () => [] });
    expect(await codeOf(() => svc.removeRule(7, 4))).toBe(ErrorCode.MEMORY_RULE_NOT_FOUND.code);
    expect(r.deleteRule).not.toHaveBeenCalled();
    (r.findRule as ReturnType<typeof vi.fn>).mockResolvedValue(ruleRow({ id: 4 }));
    await svc.removeRule(7, 4);
    expect(r.deleteRule).toHaveBeenCalledWith(7, 4);
  });
});
