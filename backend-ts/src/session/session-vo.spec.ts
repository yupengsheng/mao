import { describe, expect, it } from 'vitest';
import {
  applyPendingAskUserQuestionsToMessageVOs,
  parseContextManifest,
  parseFailureReason,
  toAdminSessionVO,
  toFileChangeVO,
  toPendingAskUserQuestionsMessageVOs,
  toSessionVO,
  userMessagePreview,
} from './session-vo.js';

describe('parseContextManifest', () => {
  it('parses a stored snapshot and drops broken json', () => {
    const raw = JSON.stringify({
      sections: [{ key: 'messages', label: '会话消息', tokens: 4000, count: 11 }],
      memoryIds: [3],
      estimatedWindowTokens: 256000,
    });
    expect(parseContextManifest(raw)?.sections[0]?.key).toBe('messages');
    const withBytes = parseContextManifest(JSON.stringify({
      sections: [{ key: 'messages', label: '会话消息', tokens: 1 }],
      memoryIds: [],
      estimatedWindowTokens: 100,
      requestBytes: 4096,
      payloadLimitBytes: 40 * 1024 * 1024,
    }));
    expect(withBytes?.requestBytes).toBe(4096);
    expect(withBytes?.payloadLimitBytes).toBe(40 * 1024 * 1024);
    expect(parseContextManifest(raw)?.requestBytes).toBeUndefined();
    expect(parseContextManifest('not-json')).toBeNull();
    expect(parseContextManifest(null)).toBeNull();
    expect(parseContextManifest('{"sections":"nope"}')).toBeNull();
  });

  it('toSessionVO exposes the snapshot and omits it when absent', () => {
    const withManifest = toSessionVO({
      userId: 1,
      contextTokens: 21000,
      contextManifestJson: JSON.stringify({
        sections: [{ key: 'system-prompt', label: '系统提示词', tokens: 3000 }],
        memoryIds: [],
        estimatedWindowTokens: 256000,
      }),
    }, new Map(), new Map());
    expect(withManifest.contextManifest?.sections).toHaveLength(1);

    const without = toSessionVO({ userId: 1, contextTokens: 21000 }, new Map(), new Map());
    expect(without.contextManifest).toBeNull();
  });
});

describe('toAdminSessionVO', () => {
  it('透出会话类型与父会话，主会话缺省为 NORMAL / null', () => {
    const normal = toAdminSessionVO({ userId: 1 }, new Map(), new Map(), new Map());
    expect(normal.sessionType).toBeNull();
    expect(normal.parentSessionId).toBeNull();

    const side = toAdminSessionVO(
      { userId: 1, sessionType: 'SIDE_TASK', parentSessionId: 12 },
      new Map(),
      new Map(),
      new Map(),
    );
    expect(side.sessionType).toBe('SIDE_TASK');
    expect(side.parentSessionId).toBe(12);

    const subagent = toAdminSessionVO(
      { userId: 1, sessionType: 'SUBAGENT', parentSessionId: 12 },
      new Map(),
      new Map(),
      new Map(),
    );
    expect(subagent.sessionType).toBe('SUBAGENT');
  });

  it('从上下文快照带出当前请求体，旧快照没有该字段时为 null', () => {
    const withBytes = toAdminSessionVO({
      userId: 1,
      contextManifestJson: JSON.stringify({
        sections: [{ key: 'messages', label: '会话消息', tokens: 1 }],
        memoryIds: [],
        estimatedWindowTokens: 100,
        requestBytes: 1_572_864,
      }),
    }, new Map(), new Map(), new Map());
    expect(withBytes.requestBytes).toBe(1_572_864);

    const legacy = toAdminSessionVO({
      userId: 1,
      contextManifestJson: JSON.stringify({
        sections: [{ key: 'messages', label: '会话消息', tokens: 1 }],
        memoryIds: [],
        estimatedWindowTokens: 100,
      }),
    }, new Map(), new Map(), new Map());
    expect(legacy.requestBytes).toBeNull();
    expect(toAdminSessionVO({ userId: 1 }, new Map(), new Map(), new Map()).requestBytes).toBeNull();
  });
  it('透出 Agent 头像，没有 Agent 时不带该字段', () => {
    const withAvatar = toAdminSessionVO(
      { userId: 1, agentId: 3 },
      new Map(),
      new Map([[3, { name: '梁子', avatarUrl: '/uploads/a.png' }]]),
      new Map(),
    );
    expect(withAvatar.agentName).toBe('梁子');
    expect(withAvatar.agentAvatarUrl).toBe('/uploads/a.png');

    const noPhoto = toAdminSessionVO(
      { userId: 1, agentId: 3 },
      new Map(),
      new Map([[3, { name: '梁子', avatarUrl: null }]]),
      new Map(),
    );
    expect(noPhoto.agentAvatarUrl).toBeNull();

    expect(toAdminSessionVO({ userId: 1 }, new Map(), new Map(), new Map()).agentAvatarUrl).toBeUndefined();
  });

  it('FAILED 会话透出失败原因，非失败态与坏快照均为 null', () => {
    const failed = toAdminSessionVO(
      {
        userId: 1,
        phase: 'FAILED',
        runtimeStatusJson: JSON.stringify({ executionError: 'LLM 请求超时' }),
      },
      new Map(),
      new Map(),
      new Map(),
    );
    expect(failed.failureReason).toBe('LLM 请求超时');

    // 非失败态：executionError 只应由 FAILED 终态写入，RUNNING/COMPLETED 一律不展示
    const running = toAdminSessionVO(
      {
        userId: 1,
        phase: 'RUNNING',
        runtimeStatusJson: JSON.stringify({ executionError: '上一次失败的原因' }),
      },
      new Map(),
      new Map(),
      new Map(),
    );
    expect(running.failureReason).toBeNull();
    expect(
      toAdminSessionVO(
        { userId: 1, phase: 'COMPLETED', runtimeStatusJson: JSON.stringify({ executionError: 'x' }) },
        new Map(),
        new Map(),
        new Map(),
      ).failureReason,
    ).toBeNull();

    // 缺字段 / 空串 / 坏 JSON 都不让整份 VO 失败
    expect(
      toAdminSessionVO({ userId: 1, phase: 'FAILED', runtimeStatusJson: '{"compacting":true}' }, new Map(), new Map(), new Map())
        .failureReason,
    ).toBeNull();
    expect(
      toAdminSessionVO({ userId: 1, phase: 'FAILED', runtimeStatusJson: '{"executionError":""}' }, new Map(), new Map(), new Map())
        .failureReason,
    ).toBeNull();
    expect(
      toAdminSessionVO({ userId: 1, phase: 'FAILED', runtimeStatusJson: 'not-json' }, new Map(), new Map(), new Map())
        .failureReason,
    ).toBeNull();
    expect(
      toAdminSessionVO({ userId: 1, phase: 'FAILED', runtimeStatusJson: null }, new Map(), new Map(), new Map())
        .failureReason,
    ).toBeNull();
  });
});

describe('parseFailureReason', () => {
  it('按相位取值：FAILED 才解析，RESUMING 归一到 RUNNING 后同样不解析', () => {
    const raw = JSON.stringify({ executionError: 'boom' });
    expect(parseFailureReason(raw, 'FAILED')).toBe('boom');
    expect(parseFailureReason(raw, 'CANCELLED')).toBeNull();
    expect(parseFailureReason(raw, 'RESUMING')).toBeNull();
    expect(parseFailureReason(raw, null)).toBeNull();
  });
});

describe('userMessagePreview', () => {
  it('普通文本压成一行；纯图片给「图片」；空内容返回 null', () => {
    expect(userMessagePreview('  第一行\n\n第二行  ')).toBe('第一行 第二行');
    expect(userMessagePreview('[图片 1] https://a/b.png')).toBe('图片');
    expect(userMessagePreview('   ')).toBeNull();
    expect(userMessagePreview(null)).toBeNull();
  });

  it('IM 入站包装只展示用户正文，并剥掉图片 URL 行', () => {
    const raw = '【群内最近消息】\n[11:19] 张三：旧话题\n\n【用户消息】\n李四：把这次改动核对一下\n\n[图片 1] https://a/b.png';
    expect(userMessagePreview(raw)).toBe('把这次改动核对一下');
  });

  it('超过 160 码点截断，emoji 不会被切成半个代理对', () => {
    const text = 'a'.repeat(159) + '😀' + 'b';
    const preview = userMessagePreview(text);
    expect(preview).not.toBeNull();
    expect(preview!.length).toBeLessThanOrEqual(160);
    expect(preview!.endsWith('\uFFFD')).toBe(false);
  });

  it('多模态段落 JSON 只取文本段落', () => {
    const raw = JSON.stringify([
      { type: 'text', text: '看这张图' },
      { type: 'image_url', image_url: { url: 'https://a/b.png' } },
    ]);
    expect(userMessagePreview(raw)).toBe('看这张图');
    expect(userMessagePreview(JSON.stringify([{ type: 'image_url', image_url: { url: 'https://a/b.png' } }]))).toBe('图片');
  });
});

describe('toFileChangeVO', () => {
  it('透传变更记录 id，空文件 SNAPSHOT 的空字符串内容不被丢掉', () => {
    const vo = toFileChangeVO({
      id: 9, messageId: 1, sessionId: 1, filePath: 'a.ts', changeType: 'MODIFIED',
      diffMode: 'SNAPSHOT', beforeContent: '', afterContent: '', patchTruncated: 0,
    } as never);
    expect(vo.id).toBe(9);
    expect(vo.beforeContent).toBe('');
    expect(vo.afterContent).toBe('');
    expect('contentOmitted' in vo).toBe(false);
  });

  it('摘要模式带 contentOmitted 标记，序列化时不含内容字段', () => {
    const vo = toFileChangeVO({
      id: 10, messageId: 1, sessionId: 1, filePath: 'a.ts', changeType: 'MODIFIED',
      diffMode: 'PATCH', patchTruncated: 1,
    } as never, { contentOmitted: true });
    expect(vo.contentOmitted).toBe(true);
    expect(vo.patchTruncated).toBe(true);
    const json = JSON.stringify(vo);
    expect(json).not.toContain('beforeContent');
    expect(json).not.toContain('afterContent');
    expect(json).not.toContain('patchContent');
    expect(json).toContain('"id":10');
    expect(json).toContain('"contentOmitted":true');
  });
});

describe('applyPendingAskUserQuestionsToMessageVOs', () => {
  it('命中库中 OpenAI function 形态 toolCalls 时只标注 running/summary，不追加合成消息', () => {
    const vos = [{
      id: 10,
      role: 'ASSISTANT',
      content: null,
      toolCalls: JSON.stringify([{
        id: 'call_1',
        function: { name: 'ask_user_questions', arguments: '{"questions":[{"id":"q1"}]}' },
      }]),
    }];
    const out = applyPendingAskUserQuestionsToMessageVOs(vos, [
      { requestId: 'call_1', questions: [{ id: 'q1' }], metadata: null },
    ]);
    expect(out).toHaveLength(1);
    expect(out[0].id).toBe(10);
    expect(typeof out[0].toolCalls).toBe('string');
    const calls = JSON.parse(out[0].toolCalls as string) as Array<Record<string, unknown>>;
    expect(calls[0].status).toBe('running');
    expect(calls[0].summary).toBe('向用户提问（等待回复，1 个问题）');
    expect((calls[0].function as { name: string }).name).toBe('ask_user_questions');
  });

  it('数组形态 toolCalls 保持数组形态；未命中 pending 才追加合成消息', () => {
    const vos = [{
      id: 12,
      role: 'ASSISTANT',
      content: null,
      toolCalls: [{ id: 'other', name: 'shell' }],
    }];
    const out = applyPendingAskUserQuestionsToMessageVOs(vos, [
      { requestId: 'missing-1', questions: [{ id: 'q1' }], metadata: { source: 'test' } },
      { requestId: 'missing-2', questions: [], metadata: null },
    ]);
    expect(out).toHaveLength(2);
    expect(Array.isArray(vos[0].toolCalls)).toBe(true);
    const synthetic = out[1];
    expect(synthetic.id).toBe('pending-ask-missing-1');
    expect(synthetic.role).toBe('ASSISTANT');
    const calls = JSON.parse(synthetic.toolCalls as string) as Array<Record<string, unknown>>;
    expect(calls).toHaveLength(2);
    expect(calls[0]).toMatchObject({ id: 'missing-1', name: 'ask_user_questions', status: 'running' });
    expect((calls[0].input as Record<string, unknown>).metadata).toEqual({ source: 'test' });
    expect(calls[1].id).toBe('missing-2');
  });

  it('同一页部分命中时已命中不重复，仅未命中子集生成一条合成消息', () => {
    const vos = [{
      id: 20,
      role: 'ASSISTANT',
      content: null,
      toolCalls: JSON.stringify([{ id: 'hit', name: 'ask_user_questions' }]),
    }];
    const out = applyPendingAskUserQuestionsToMessageVOs(vos, [
      { requestId: 'hit', questions: [{ q: 1 }], metadata: null },
      { requestId: 'miss', questions: [{ q: 2 }], metadata: null },
    ]);
    expect(out).toHaveLength(2);
    const marked = JSON.parse(vos[0].toolCalls as string) as Array<Record<string, unknown>>;
    expect(marked[0].status).toBe('running');
    expect(out[1].id).toBe('pending-ask-miss');
    const synthetic = JSON.parse(out[1].toolCalls as string) as Array<Record<string, unknown>>;
    expect(synthetic).toHaveLength(1);
    expect(synthetic[0].id).toBe('miss');
  });

  it('无 pending 不改动且 toPending 合成消息形状复用', () => {
    const vos = [{ id: 1, role: 'ASSISTANT', content: 'x' }];
    expect(applyPendingAskUserQuestionsToMessageVOs(vos, [])).toBe(vos);
    const synthetic = toPendingAskUserQuestionsMessageVOs([
      { requestId: 'req', questions: [], metadata: null },
    ]);
    expect(synthetic[0].id).toBe('pending-ask-req');
    const calls = JSON.parse(synthetic[0].toolCalls as string) as Array<Record<string, unknown>>;
    expect(calls[0].summary).toBe('向用户提问（等待回复）');
  });
});
