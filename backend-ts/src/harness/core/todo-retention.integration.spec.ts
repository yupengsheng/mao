import { describe, expect, it, vi } from 'vitest';
import { AgentExecutionContext } from './agent-execution-context.js';
import { AgentLoop } from './agent-loop.js';
import { CompactionService } from './compaction-service.js';
import { CompactionConfig } from './compaction-config.js';
import { ContextManager } from './context-manager.js';
import { PromptEngine } from './prompt-engine.js';
import { SessionCompactionOrchestrator } from './session-compaction-orchestrator.js';
import { SessionHistoryLoader } from './session-history-loader.js';
import { TokenEstimator } from './token-estimator.js';
import { RuntimeDataResolver } from '../runtime/runtime-data-resolver.js';
import type { AgentEventListener } from './agent-event-listener.js';
import type { LlmAdapter, StreamCallback, StreamChunk } from '../llm/chat-request.js';
import type { ToolDispatcher } from '../tool/tool-dispatcher.js';
import type { BackgroundTaskManager } from './background-task-manager.js';
import type { ShellSessionManager } from '../shell/shell-session-manager.js';
import type { SessionService } from '../deps.js';
import type { McpClientManager } from '../mcp/mcp-client-manager.js';
import type { ActiveContextCalculator } from './active-context-calculator.js';
import { buildTodoStateNotice } from './todo-state-notice.js';

function contentChunk(content: string): StreamChunk {
  return { choices: [{ delta: { content } }] };
}

function toolChunk(): StreamChunk {
  return {
    choices: [{ delta: { toolCalls: [{ id: 'task-1', function: { name: 'task_update', arguments: '{}' } }] } }],
  };
}

function listener(): AgentEventListener {
  return {
    onContentDelta: vi.fn(),
    onToolCallStart: vi.fn(),
    onToolCallResult: vi.fn(),
    onToolCallArgsDelta: vi.fn(),
    onMessageEnd: vi.fn(),
    onError: vi.fn(),
    onThinkingDelta: vi.fn(),
    onThinkingStart: vi.fn(),
    onThinkingEnd: vi.fn(),
    onRoundStart: vi.fn(),
    onRoundEnd: vi.fn(),
    onContextWindow: vi.fn(),
  };
}

function namedTool(name: string) {
  return {
    getName: () => name,
    getDescription: () => name,
    getInputSchema: () => ({}),
    getOutputSchema: () => ({}),
    execute: () => '',
  };
}

describe('任务台账压缩重载集成链', () => {
  it('真实 SessionHistoryLoader/PromptEngine/Orchestrator 重载后首个请求使用新 notice，且不落库', async () => {
    const oldNotice = buildTodoStateNotice([
      { id: 1, sessionId: 11, content: '本轮旧任务', status: 'pending', sortOrder: 0 },
    ])!;
    const newNotice = buildTodoStateNotice([
      { id: 2, sessionId: 11, content: '压缩后数据库任务', status: 'pending', sortOrder: 0 },
    ])!;
    const sessionService = {
      getMessagesAfterId: vi.fn(async (_sessionId: number, boundary: number) => boundary === 0
        ? [{ id: 1, role: 'USER', content: '继续完成任务' }]
        : []),
      getLastUserMessage: vi.fn(async () => null),
      getPreviousUserStamp: vi.fn(async () => null),
      loadContextAnchor: vi.fn(async () => ({ lastPromptTokens: 0, contextAnchorMsgId: 0 })),
      getMaxMessageId: vi.fn(async () => 1),
      getSession: vi.fn(async () => ({ phase: 'RUNNING' })),
      updateContextAnchor: vi.fn(async () => undefined),
      updateContextTokens: vi.fn(async () => undefined),
      clearContextAnchor: vi.fn(async () => undefined),
    } as unknown as SessionService;
    const todoMapper = { listBySession: vi.fn(async () => [
      { id: 2, sessionId: 11, content: '压缩后数据库任务', status: 'pending', sortOrder: 0 },
    ]) };
    const archive = { buildArchiveHint: vi.fn(() => null), writeArchive: vi.fn() };
    const promptEngine = new PromptEngine(
      { hasSkill: () => false, getAllNames: () => [], getAllDocuments: () => [] } as never,
      { getWorkspaceRoot: () => '/tmp' } as never,
      RuntimeDataResolver.forTest('/tmp/runtime', '/tmp/home'),
      { getByUserIdAndName: async () => null } as never,
      { getUserSkillDocuments: () => [] } as never,
    );
    const activeContext = {
      activeFromMessageSuffix: vi.fn(() => 80),
      estimateRequestTokens: vi.fn(() => 10),
    } as unknown as ActiveContextCalculator;
    const compactionRecord = {
      loadValidated: vi.fn()
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ lastCompactedMessageId: 1, summaryText: '压缩后的摘要', compactCount: 0 }),
      boundaryOf: vi.fn((record: { lastCompactedMessageId?: number } | null) => record?.lastCompactedMessageId ?? 0),
      persist: vi.fn(async () => true),
    };
    const compactionEvents = { record: vi.fn(async () => ({ id: 1 })) };
    const compactionConfig = new CompactionConfig();
    compactionConfig.enabled = true;
    compactionConfig.loopMidwayCompact = true;
    compactionConfig.contextWindowTokens = 100;
    compactionConfig.triggerRatio = 0.5;

    const mainRequests: Array<{ messages?: Array<{ role?: string; content?: unknown }> }> = [];
    let mainCall = 0;
    const llmAdapter: LlmAdapter = {
      chat: vi.fn(),
      stream: vi.fn(async (request, _model, callback: StreamCallback) => {
        const last = request.messages?.[request.messages.length - 1]?.content;
        if (typeof last === 'string' && last.includes('现在只整理当前任务的会话压缩摘要')) {
          callback.onChunk(contentChunk('<handoff>压缩后的摘要</handoff>'));
          callback.onComplete({ promptTokens: 3, completionTokens: 2, totalTokens: 5 });
          return;
        }
        mainRequests.push(request);
        if (mainCall++ === 0) {
          callback.onChunk(toolChunk());
        } else {
          callback.onChunk(contentChunk('完成'));
        }
        callback.onComplete({ promptTokens: 3, completionTokens: 2, totalTokens: 5 });
      }),
    };
    const context = new AgentExecutionContext();
    context.sessionId = 11;
    context.userId = 7;
    context.executionMode = 'CLOUD';
    context.workspace = '/tmp';
    context.permissionLevel = 'READ_ONLY';
    context.modelConfig = { modelId: 'test-model', contextWindowTokens: 100 };
    context.compactionConfig = compactionConfig;
    context.messages = [{ role: 'user', content: '继续完成任务' }];
    context.tools = [namedTool('task_update')];
    context.todoStateNotice = oldNotice;

    const realCompactionService = new CompactionService(llmAdapter, new TokenEstimator());
    const realContextManager = new ContextManager(new TokenEstimator(), realCompactionService);
    const realHistoryLoader = new SessionHistoryLoader(
      sessionService,
      realContextManager,
      archive as never,
      todoMapper as never,
    );
    const orchestrator = new SessionCompactionOrchestrator(
      compactionRecord as never,
      compactionEvents as never,
      realHistoryLoader,
      realContextManager,
      sessionService,
      activeContext,
      promptEngine,
      archive as never,
    );
    const toolDispatcher = {
      dispatchInvocation: vi.fn(async () => ({
        callId: 'task-1',
        status: 'success' as const,
        content: JSON.stringify({ todos: [{ id: 1, sessionId: 11, content: '本轮旧任务', status: 'pending', sortOrder: 0 }] }),
      })),
    } as unknown as ToolDispatcher;
    const background = { consumeCompletedResults: vi.fn(() => ({})) } as unknown as BackgroundTaskManager;
    const shell = { closeByConversation: vi.fn() } as unknown as ShellSessionManager;
    const heartbeat = { start: vi.fn(), touch: vi.fn(), stop: vi.fn() };
    const mcp = { closeSession: vi.fn() } as unknown as McpClientManager;
    const loop = new AgentLoop(
      llmAdapter,
      promptEngine,
      realContextManager,
      toolDispatcher,
      background,
      shell,
      heartbeat,
      sessionService,
      orchestrator,
      activeContext,
      mcp,
    );
    const persisted = {
      onSaveAssistantMessage: vi.fn(),
      onSaveToolMessage: vi.fn(),
    };

    await loop.execute(context, listener(), persisted);

    const secondRequest = mainRequests[1];
    const secondTail = secondRequest.messages?.[secondRequest.messages.length - 1]?.content;
    expect(typeof secondTail).toBe('string');
    expect(secondTail).toContain(newNotice);
    expect(secondTail).not.toContain(oldNotice);
    expect(secondTail).toContain('<system-notice>');
    expect(context.todoStateNotice).toBe(newNotice);
    const escapedNotice = JSON.stringify(newNotice).slice(1, -1);
    // 探针：完整多行 notice 污染到 JSON 后必须以转义形式出现，下面的否定断言才能实际命中。
    expect(JSON.stringify([{ content: newNotice }])).toContain(escapedNotice);
    expect(JSON.stringify(context.messages)).not.toContain(escapedNotice);
    expect(JSON.stringify(persisted.onSaveAssistantMessage.mock.calls)).not.toContain(escapedNotice);
    expect(JSON.stringify(persisted.onSaveToolMessage.mock.calls)).not.toContain(escapedNotice);
    expect(todoMapper.listBySession).toHaveBeenCalled();
    expect(compactionRecord.persist).toHaveBeenCalled();
  });
});
