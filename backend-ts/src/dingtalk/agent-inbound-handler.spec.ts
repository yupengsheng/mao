import * as coordinator from '../session/session-dispatch-coordinator.js';
import { describe, expect, it, vi } from 'vitest';
import { AgentDingtalkInboundHandler, NEW_SESSION_CONFIRM_TEXT, contextFromQueue } from './agent-inbound-handler.js';
import type { DingtalkInboundContext } from './types.js';

function context(overrides: Partial<DingtalkInboundContext> = {}): DingtalkInboundContext {
  return {
    accountId: '3', chatType: 'p2p', conversationId: 'cid-1', messageId: 'm1', senderUserid: 'staff',
    senderUnionId: null, senderName: '张三', msgtype: 'text', text: '你好', downloadCodes: [], fileName: null,
    quotedText: null, isInAtList: true, maoUserId: 9, ...overrides,
  };
}

function handler(options: Partial<ConstructorParameters<typeof AgentDingtalkInboundHandler>[0]> = {}) {
  const execute = vi.fn(async () => undefined);
  const saveUserMessage = vi.fn(async (_sessionId: number, _content: unknown) => 11);
  const getOrCreateSession = vi.fn(async () => ({ id: 20, workspace: '/ws', executionUserId: 9 }));
  const createSession = vi.fn(async () => ({ id: 21 }));
  const findActiveSession = vi.fn(async () => ({ id: 20 }));
  const built = new AgentDingtalkInboundHandler({
    sessionService: {
      getOrCreateSession,
      saveUserMessage,
      getLatestAssistantReply: async () => '回复',
      updatePhase: async () => undefined,
      getPhase: async () => 'IDLE',
      getLastRuntimeUserId: async () => 67,
      ...(options.sessionService ?? {}),
    },
    harnessService: { prepareMessage: () => 'evt', execute, ...(options.harnessService ?? {}) },
    listenerFactory: async () => ({ } as never),
    p2pSessionControl: {
      findActiveSession,
      createSession,
      ...(options.p2pSessionControl ?? {}),
    },
    onReply: vi.fn(async () => undefined),
    createCancelFlag: () => ({ get: () => false, set: () => undefined }),
    ...options,
  });
  return { handler: built, execute, saveUserMessage, getOrCreateSession, createSession, findActiveSession };
}

describe('AgentDingtalkInboundHandler sessions', () => {
  it('先占位再按 ID 认领；旧项不获准不动，空领只释放，不把立即发送授权转给下一项', async () => {
    const dispatch = {
      tryStart: vi.fn(async (_id: number, kind: string) => kind === 'AUTO_DRAIN' ? null : 'run'),
      finish: vi.fn(), canAutoDrain: vi.fn(async () => false),
    };
    const spy = vi.spyOn(coordinator, 'sessionDispatch').mockReturnValue(dispatch as never);
    try {
      const queue = { peekNext: vi.fn(async () => ({ id: 3, rankNo: 1 })), claimNext: vi.fn(async () => null) };
      const relay = vi.fn();
      const { handler: inbound, execute } = handler({ queueService: queue as never, onQueuesDrained: relay });
      await inbound.onMessage(context());
      await vi.waitFor(() => expect(dispatch.tryStart).toHaveBeenCalledWith(20, 'AUTO_DRAIN'));
      expect(dispatch.tryStart).toHaveBeenCalledWith(20, 'FRESH_USER');
      expect(dispatch.finish).toHaveBeenCalledWith(20, 'run', 'COMPLETED');
      expect(execute).toHaveBeenCalledTimes(1);
      expect(queue.claimNext).not.toHaveBeenCalled();
      queue.peekNext.mockResolvedValueOnce({ id: 4, rankNo: -1 });
      await inbound.drainNextIfPending(20);
      expect(dispatch.tryStart).toHaveBeenCalledWith(20, 'MANUAL_PROMOTE');
      expect(dispatch.tryStart).toHaveBeenLastCalledWith(20, 'AUTO_DRAIN');
      expect(queue.claimNext).toHaveBeenCalledTimes(1);
      expect(queue.claimNext).toHaveBeenCalledWith(20, 4);
      expect(dispatch.finish).toHaveBeenLastCalledWith(20, 'run', 'RELEASED');
      expect(relay).not.toHaveBeenCalled();
    } finally { spy.mockRestore(); }
  });

  it('部署排空停循环时不改卡片、不收终态', async () => {
    let phase = 'IDLE';
    const execute = vi.fn(async () => { phase = 'RESUMING'; });
    const onExecutionFinished = vi.fn(async () => undefined);
    const afterDelivery = vi.fn(async () => undefined);
    const onReply = vi.fn(async () => undefined);
    const updates: string[] = [];
    const { handler: inbound } = handler({
      sessionService: {
        getOrCreateSession: async () => ({ id: 20, workspace: '/ws', executionUserId: 9 }),
        saveUserMessage: async () => 11,
        getLatestAssistantReply: async () => '回复',
        updatePhase: async () => undefined,
        getPhase: async () => phase,
      },
      harnessService: { prepareMessage: () => 'evt', execute },
      createCancelFlag: () => ({ get: () => phase === 'RESUMING', set: () => undefined }),
      createProgressCard: async () => ({
        update: async (status: string) => { updates.push(status); },
      }),
      onExecutionFinished,
      afterDelivery,
      onReply,
    });
    await inbound.onMessage(context());
    expect(execute).toHaveBeenCalled();
    expect(onExecutionFinished).not.toHaveBeenCalled();
    expect(afterDelivery).not.toHaveBeenCalled();
    expect(onReply).not.toHaveBeenCalled();
    expect(updates).not.toContain('CANCELLED');
  });
  it('switches the private pointer when --- arrives and the chat is idle', async () => {
    const settleCancel = vi.fn();
    const createSession = vi.fn(async () => ({ id: 30 }));
    const reply = vi.fn(async () => undefined);
    const { handler: inbound, execute } = handler({
      p2pSessionControl: { findActiveSession: async () => null, createSession },
      settleCancel,
      onReply: reply,
    });
    await inbound.onMessage(context({ text: '---' }));
    expect(createSession).toHaveBeenCalled();
    expect(settleCancel).not.toHaveBeenCalled();
    expect(execute).not.toHaveBeenCalled();
    expect(reply).toHaveBeenCalledWith(expect.anything(), NEW_SESSION_CONFIRM_TEXT, 30);
  });

  it('cancels the running private task before opening a new session', async () => {
    const order: string[] = [];
    const flag = { value: false, get: () => flag.value, set: (v: boolean) => { flag.value = v; } };
    let started!: () => void;
    const startedPromise = new Promise<void>((resolve) => { started = resolve; });
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const { handler: inbound } = handler({
      createCancelFlag: () => flag,
      harnessService: {
        prepareMessage: () => 'evt',
        execute: async () => { started(); await gate; },
      },
      settleCancel: async () => { order.push(`cancel:${flag.value}`); },
      p2pSessionControl: {
        findActiveSession: async () => ({ id: 20 }),
        createSession: async () => { order.push('create'); return { id: 31 }; },
      },
    });
    const running = inbound.onMessage(context({ text: '你好', messageId: 'run' }));
    await startedPromise;
    await inbound.onMessage(context({ text: '---', messageId: 'dash' }));
    expect(order).toEqual(['cancel:true', 'create']);
    release();
    await running;
  });

  it('treats --- in a group as ordinary text', async () => {
    const { handler: inbound, execute, getOrCreateSession, createSession } = handler();
    await inbound.onMessage(context({ chatType: 'group', text: '---', isInAtList: true }));
    expect(createSession).not.toHaveBeenCalled();
    expect(getOrCreateSession).toHaveBeenCalled();
    expect(execute).toHaveBeenCalled();
  });

  it('does not change the active session when the message quotes another one', async () => {
    const { handler: inbound, getOrCreateSession, createSession, execute, saveUserMessage } = handler();
    await inbound.onMessage(context({ text: '继续', quotedText: '更早的一句' }));
    expect(createSession).not.toHaveBeenCalled();
    expect(getOrCreateSession).toHaveBeenCalledTimes(1);
    const saved = saveUserMessage;
    expect(String(saved.mock.calls[0][1])).toContain('【引用的消息】');
    expect(String(saved.mock.calls[0][1])).toContain('更早的一句');
    expect(execute).toHaveBeenCalled();
  });

  it('stores a private file without executing, then runs the following text', async () => {
    const { handler: inbound, execute, saveUserMessage } = handler({
      downloadMedia: async () => ({ images: [], imagePaths: [], filePaths: ['/ws/a.pdf'], errors: [] }),
    });
    await inbound.onMessage(context({ msgtype: 'file', text: '', fileName: 'a.pdf', messageId: 'file-1' }));
    expect(execute).not.toHaveBeenCalled();
    expect(String(saveUserMessage.mock.calls[0][1])).toContain('@{/ws/a.pdf}@');
    await inbound.onMessage(context({ text: '看这个文件', messageId: 'text-2' }));
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it('appends saved-image path hint as workspace-relative path', async () => {
    const { handler: inbound, saveUserMessage } = handler({
      downloadMedia: async () => ({
        images: ['data:image/jpeg;base64,AAA'],
        imagePaths: ['/ws/chat-files/2026-10-13/dingtalk-image-msg_1.jpg'],
        filePaths: [],
        errors: [],
      }),
    });
    await inbound.onMessage(context({ msgtype: 'picture', text: '', messageId: 'img-1' }));
    const parts = saveUserMessage.mock.calls[0][1] as Array<{ type: string; text?: string }>;
    expect(parts[0].type).toBe('text');
    expect(parts[0].text).toBe('图片已保存到会话工作区：chat-files/2026-10-13/dingtalk-image-msg_1.jpg');
  });

  it('relays the platform queue after the dingtalk queue is empty and idle', async () => {
    const onQueuesDrained = vi.fn();
    const claimNext = vi.fn(async () => null);
    const { handler: inbound } = handler({
      queueService: { claimNext, complete: vi.fn(async () => undefined), hasPending: vi.fn(async () => false) } as never,
      onQueuesDrained,
    });

    await inbound.drainNextIfPending(20);

    await vi.waitFor(() => expect(onQueuesDrained).toHaveBeenCalledWith(20));
    expect(claimNext).toHaveBeenCalledWith(20);
  });

  it('does not claim or relay queues while the WS side holds the session', async () => {
    const onQueuesDrained = vi.fn();
    const claimNext = vi.fn(async () => null);
    const { handler: inbound } = handler({
      queueService: { claimNext, complete: vi.fn(async () => undefined), hasPending: vi.fn(async () => false) } as never,
      isSessionExecuting: () => true,
      onQueuesDrained,
    });

    await inbound.drainNextIfPending(20);

    expect(claimNext).not.toHaveBeenCalled();
    expect(onQueuesDrained).not.toHaveBeenCalled();
  });

  it('retries with the persisted runtime identity instead of the owner', async () => {
    const { handler: inbound, execute } = handler({
      sessionService: {
        getPhase: async () => 'FAILED',
        getLastRuntimeUserId: async () => 67,
        cleanupIncompleteTail: async () => 0,
        getMessages: async () => [],
        updatePhase: async () => undefined,
      },
    });
    const result = await inbound.retryExecution(20, async () => ({
      update: async () => undefined,
    }));
    expect(result).toEqual({ ok: true });
    await vi.waitFor(() => expect(execute).toHaveBeenCalledTimes(1));
    expect(execute).toHaveBeenCalledWith(
      20, null, expect.anything(), expect.anything(), 67);
  });
});

describe('AgentDingtalkInboundHandler 终态回复', () => {
  function progressSpy(updateFails: boolean) {
    const updates: Array<{ status: string }> = [];
    return {
      updates,
      createProgressCard: vi.fn(async () => ({
        update: async (status: string) => {
          updates.push({ status });
          // listener 的 safeUpdate 会吞掉这里的异常并把结果折算成 false，
          // 与生产里卡片更新失败（网络/模板）的路径一致。
          if (updateFails) throw new Error('卡片更新失败');
        },
      })),
    };
  }

  it('卡片终态更新成功时不再另发一条消息：结果由卡片呈现', async () => {
    const card = progressSpy(false);
    const reply = vi.fn(async () => undefined);
    const { handler: inbound } = handler({ createProgressCard: card.createProgressCard as never, onReply: reply });

    await inbound.onMessage(context({ text: '你好' }));

    expect(card.updates.map((item) => item.status)).toContain('COMPLETED');
    expect(reply).not.toHaveBeenCalled();
  });

  it('卡片终态更新失败时回落文本回复，避免用户两边都收不到', async () => {
    const card = progressSpy(true);
    const reply = vi.fn(async () => undefined);
    const { handler: inbound } = handler({ createProgressCard: card.createProgressCard as never, onReply: reply });

    await inbound.onMessage(context({ text: '你好' }));

    expect(reply).toHaveBeenCalledWith(expect.anything(), '回复', expect.anything());
  });

  it('没有进度卡时仍按原样发文本回复', async () => {
    const reply = vi.fn(async () => undefined);
    const { handler: inbound } = handler({ onReply: reply });

    await inbound.onMessage(context({ text: '你好' }));

    expect(reply).toHaveBeenCalledWith(expect.anything(), '回复', expect.anything());
  });
});

describe('AgentDingtalkInboundHandler 队列上下文透传（一卡到底，批次 29 提案 5 同族技术方案）', () => {
  it('contextFromQueue 把队列行 outTrackId 透传为 progressCardOutTrackId，maoUserId 取行值', async () => {
    const row = {
      id: 7, botId: 3, sessionId: 20, messageId: 'm1', outTrackId: 'card-out-1',
      senderUserid: 'staff', maoUserId: 42, rankNo: 1,
    } as never;
    const payload = { context: { accountId: '3', chatType: 'p2p', conversationId: 'cid-1', messageId: 'm1', senderUserid: 'staff', senderUnionId: null, senderName: '张三', msgtype: 'text', text: '你好', fileName: null, quotedText: null } } as never;
    const ctx = contextFromQueue(payload, row);

    expect(ctx.progressCardOutTrackId).toBe('card-out-1');
    expect(ctx.maoUserId).toBe(42);
    expect(ctx.text).toBe('你好');
  });

  it('队列行无 outTrackId 时透传 null（升级分支自然走新建路径）', async () => {
    const row = {
      id: 7, botId: 3, sessionId: 20, messageId: 'm1', outTrackId: null,
      senderUserid: 'staff', maoUserId: null, rankNo: 1,
    } as never;
    const payload = { context: { accountId: '3', chatType: 'p2p', conversationId: 'cid-1', messageId: 'm1', senderUserid: 'staff', senderUnionId: null, senderName: '张三', msgtype: 'text', text: '你好', fileName: null, quotedText: null } } as never;
    const ctx = contextFromQueue(payload, row);

    expect(ctx.progressCardOutTrackId).toBeNull();
  });
});

describe('AgentDingtalkInboundHandler 待绑定补投幂等标记', () => {
  it('补投的用户消息落库后登记幂等标记（state + messageId）', async () => {
    const markPendingBindingReplayed = vi.fn(async () => undefined);
    const { handler: inbound, saveUserMessage } = handler({ markPendingBindingReplayed });
    await inbound.onMessage(context({ pendingBindingState: 'st-1' }));
    expect(saveUserMessage).toHaveBeenCalled();
    expect(markPendingBindingReplayed).toHaveBeenCalledWith('st-1', 11);
  });

  it('普通消息（无 pendingBindingState）不登记补投幂等标记', async () => {
    const markPendingBindingReplayed = vi.fn(async () => undefined);
    const { handler: inbound } = handler({ markPendingBindingReplayed });
    await inbound.onMessage(context());
    expect(markPendingBindingReplayed).not.toHaveBeenCalled();
  });
});

describe('AgentDingtalkInboundHandler 用户模型偏好重放', () => {
  it('runExecution 执行前按实际发言者重放偏好配置', async () => {
    const applyBotConfig = vi.fn(async () => undefined);
    const { handler: inbound } = handler({
      applyBotConfig,
      resolveBotId: () => 3,
    });
    await inbound.onMessage(context({ text: '你好', maoUserId: 9 }));
    expect(applyBotConfig).toHaveBeenCalledWith(20, 3, 9);
  });
});
