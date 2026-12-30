import { existsSync, readdirSync, statSync } from 'node:fs';
import type { SessionDispatchSnapshot } from '@mao/contracts';
import { splitFocusBuckets, type FocusBucketRow } from './util/focus-bucket.js';
import { join, resolve, sep } from 'node:path';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { TaskWaitVO } from '@mao/contracts';
import { BusinessException } from '../common/business-exception.js';
import { ErrorCode } from '../common/error-code.js';
import { isSafeAskRequestId } from '../common/ask-request-id.js';
import { requireUserId, sendOk } from '../common/http-error.js';
import {
  bodyOf, collectEntityIds, idMapGet, parseEntityId, pathId, pathParam, queryOptBool, queryOptFloat, queryOptInt, queryOptStr,
} from '../common/request.js';
import { isClientDeclarableSessionSource, isSessionMarkSource, isSessionSource, type SessionSource } from './session.repository.js';
import { javaLocalDateTimeString } from '../common/datetime.js';
import type { PathSandbox } from '../harness/safety/path-sandbox.js';
import { parseChannelWorkspace } from '../harness/container/channel-workspace.js';
import type { SessionService } from './session.service.js';
import type { ActivityService } from './activity.service.js';
import type { MessageQueueService } from './message-queue.service.js';
import type { SessionCompactionEventService } from './session-compaction-event.service.js';
import type { SessionCompactionService } from './session-compaction.service.js';
import type { RunTraceService } from './run-trace.service.js';
import type { RunTraceRecordService } from './run-trace-record.service.js';
import {
  DEFAULT_EXPENSIVE_COST, EXPENSIVE_COST_MAX, EXPENSIVE_COST_MIN, expensiveCostToMicros,
} from './run-trace.service.js';
import type { SessionTodoRepository, SubagentExecutionRepository } from './activity.repository.js';
import type { ExecutionWaitQueryStore, ExecutionWaitRecord } from '../task/execution-wait.repository.js';
import type {
  AgentLookup,
  AgentRef,
  ApprovalRegistry,
  AskUserQuestionsRegistry,
  LlmModelLookup,
  Session,
  SessionTreeSignalPublisher,
  LocalWorkspaceSummaryRow,
} from './types.js';
import { emptyApprovalRegistry, emptyQuestionRegistry, noopTreePublisher } from './types.js';
import {
  applySessionListSignals,
  applyPendingAskUserQuestionsToMessageVOs,
  indexSubagentExecutions,
  toActivityVO,
  toCompactionEventVO,
  toProgressNoteVO,
  toFileChangeVO,
  toMessageVO,
  toMessageVOList,
  toQueueMessageVO,
  toSessionVO,
  toTodoVO,
  type SessionVO,
} from './session-vo.js';
import { filterUserHiddenToolMessages } from './util/hidden-tool-filter.js';
import { compactUserMessagesForOwner } from './user-message-compact.js';

export interface SessionRouteDeps {
  sessionService: SessionService;
  /**
   * 调度协调器（只读批量快照）：列表 / 详情首屏回填 dispatch，刷新后不订阅也能恢复
   * 「后台执行中」等状态。缺省（旧装配 / 路由单测）时 VO 不带 dispatch，行为保持原样。
   */
  dispatch?: Pick<import('./session-dispatch-coordinator.js').SessionDispatchCoordinator, 'snapshotsFor'> | null;
  agentLookup: AgentLookup;
  modelLookup: LlmModelLookup;
  activityService: ActivityService;
  todoRepo: SessionTodoRepository;
  messageQueueService: MessageQueueService;
  pathSandbox: PathSandbox;
  subagentExecutionRepo: SubagentExecutionRepository;
  sessionCompactionEventService: SessionCompactionEventService;
  sessionCompactionService: SessionCompactionService;
  runTraceService: RunTraceService;
  runTraceRecordService: RunTraceRecordService;
  approvalRegistry?: ApprovalRegistry;
  askUserQuestionsRegistry?: AskUserQuestionsRegistry;
  treeSignalPublisher?: SessionTreeSignalPublisher;
  /**
   * 群聊通道工作区参与性判定（建会话守卫，技术方案 2026-11-02）：
   * 用户自建会话允许落在参与过的飞书/钉钉群工作区；缺省时群工作区一律拒绝（fail-closed）。
   */
  existsSessionUnderWorkspace?: (userId: number, path: string) => Promise<boolean>;
  /**
   * LOCAL 会话目标设备在线判定：用于会话 VO 的 targetDeviceOnline 快照。
   * 注入回调而非 WS registry，HTTP 层不依赖 WS 细节；缺省视为未知（不展示在线态）。
   */
  hasDeviceConnection?: (userId: number, deviceId: string) => boolean;
  /**
   * 当前执行连接的 clientType（electron / cli）。与 hasDeviceConnection 一样用回调注入，
   * 不把 WS registry 塞进 HTTP 层；缺省为 null。
   */
  getExecutorClientType?: (userId: number, deviceId: string) => string | null;
  getTerminalHost?: (userId: number, deviceId: string) => string | null;
  /** 任务域二期的等待查询；缺失或数据库异常时只回退内存 Registry 计数。 */
  executionWaitRepository?: ExecutionWaitQueryStore | null;
  /** REST 发送消息：不依赖 WS 连接；缺省时新路由返回未装配错误。 */
  sendSessionMessage?: (input: {
    userId: number;
    sessionId: number;
    data: Record<string, unknown>;
    clearTodos?: boolean;
  }) => Promise<
    | { ok: true; sessionId: number; eventId: string | null; messageId: number | null; executionId: string | null; queued: boolean; queueId?: number }
    | { ok: false; code: string; message: string; details?: Record<string, unknown> }
  >;
  /** REST 提交提问回答：内部与 WS 共用完成路径；缺省时新路由返回未装配错误。 */
  answerSessionQuestion?: (userId: number, sessionId: number, requestId: string, answers: unknown[]) => Promise<'answered' | 'not_pending'>;
}

interface CreateSessionRequest {
  agentId?: number | null;
  title?: string | null;
  executionMode?: string | null;
  workspace?: string | null;
  cloudProjectKey?: string | null;
  workspaceMode?: string | null;
  gitCloneUrl?: string | null;
  gitBranch?: string | null;
  permissionLevel?: string | null;
  modelId?: number | null;
  isGit?: boolean | null;
  platform?: string | null;
  shell?: string | null;
  osVersion?: string | null;
  source?: string | null;
  /** LOCAL 执行端绑定（创建即定）：deviceId 长度 ≤64 且仅字母数字 / 下划线 / 连字符；deviceName ≤128 去首尾空白。 */
  targetDeviceId?: string | null;
  targetDeviceName?: string | null;
}

interface UpdateSessionRequest {
  title?: string | null;
  summary?: string | null;
  projectKey?: string | null;
  permissionLevel?: string | null;
  memoryInjectionDisabled?: boolean | null;
  modelId?: number | null;
  agentId?: number | null;
  /** 收藏标记（V256）：仅主会话可收藏。 */
  favorite?: boolean | null;
}

/** targetDeviceId 校验：长度 ≤64、字符集白名单（不锁 UUID 形状，防脏值即可）；空值归 null。 */
function normalizeTargetDeviceId(value: unknown): string | null {
  if (value == null || value === '') return null;
  if (typeof value !== 'string' || value.length > 64 || !/^[A-Za-z0-9_-]+$/.test(value)) {
    throw new BusinessException(ErrorCode.PARAM_INVALID, 'targetDeviceId 非法（长度 ≤64，仅允许字母 / 数字 / 下划线 / 连字符）');
  }
  return value;
}

/** targetDeviceName 校验：去首尾空白，≤128；空串归 null（视为未提供）。 */
function normalizeTargetDeviceName(value: unknown): string | null {
  if (value == null) return null;
  if (typeof value !== 'string') {
    throw new BusinessException(ErrorCode.PARAM_INVALID, 'targetDeviceName 非法');
  }
  const trimmed = value.trim();
  if (trimmed === '') return null;
  if (trimmed.length > 128) {
    throw new BusinessException(ErrorCode.PARAM_INVALID, 'targetDeviceName 超长（≤128）');
  }
  return trimmed;
}

export interface LocalWorkspaceSummaryVO {
  workspace: string;
  name: string;
  sessionCount: number;
  activeSessions: number;
  archivedSessions: number;
  lastActiveAt: string | null;
  targetDeviceId: string | null;
  targetDeviceName: string | null;
  targetDeviceOnline: boolean | null;
  executorClientType: 'electron' | 'cli' | null;
  platform: string | null;
  shell: string | null;
  osVersion: string | null;
  isGit: boolean | null;
}

function workspaceTailName(workspace: string): string {
  const parts = workspace.replace(/\\/g, '/').split('/').filter(Boolean);
  return parts[parts.length - 1] || workspace;
}

/** 历史消息文件变更模式（2026-12-23 慢查询优化）：缺省 full 兼容旧客户端；summary 只发元数据 + contentOmitted。 */
type FileChangeMode = 'full' | 'summary';

function fileChangeModeOf(request: FastifyRequest): FileChangeMode {
  const raw = queryOptStr(request, 'fileChangeMode');
  if (raw == null) return 'full';
  // ?fileChangeMode=summary&fileChangeMode=full 会让 queryOptStr 返回数组：按非法参数处理
  if (typeof raw !== 'string') {
    throw new BusinessException(ErrorCode.PARAM_INVALID, 'fileChangeMode 仅支持 summary | full');
  }
  if (raw === 'full' || raw === 'summary') return raw;
  throw new BusinessException(ErrorCode.PARAM_INVALID, 'fileChangeMode 仅支持 summary | full');
}

const FILE_CHANGE_DETAIL_MAX_IDS = 50;

/** 文件变更详情接口 ids 参数：英文逗号分隔的正整数，去重保序，去重后 1~50 个。 */
function parseFileChangeIds(request: FastifyRequest): number[] {
  const raw = queryOptStr(request, 'ids');
  // ?ids=1&ids=2 会让 queryOptStr 返回数组：统一按非法参数处理，避免 raw.split 抛 TypeError 落成 500
  if (typeof raw !== 'string') {
    throw new BusinessException(ErrorCode.PARAM_INVALID, 'ids 必须为逗号分隔的正整数');
  }
  const seen = new Set<number>();
  for (const token of raw.split(',')) {
    const trimmed = token.trim();
    const id = Number(trimmed);
    if (!/^\d+$/.test(trimmed) || !Number.isSafeInteger(id) || id <= 0) {
      throw new BusinessException(ErrorCode.PARAM_INVALID, 'ids 必须为逗号分隔的正整数');
    }
    seen.add(id);
  }
  if (seen.size > FILE_CHANGE_DETAIL_MAX_IDS) {
    throw new BusinessException(ErrorCode.PARAM_INVALID, `ids 最多 ${FILE_CHANGE_DETAIL_MAX_IDS} 个`);
  }
  return [...seen];
}

export function registerSessionRoutes(app: FastifyInstance, deps: SessionRouteDeps): void {
  const approvalRegistry = deps.approvalRegistry ?? emptyApprovalRegistry();
  const questionRegistry = deps.askUserQuestionsRegistry ?? emptyQuestionRegistry();
  const treeSignalPublisher = deps.treeSignalPublisher ?? noopTreePublisher();
  const { sessionService, agentLookup, modelLookup } = deps;

  async function requireSessionOwner(userId: number, sessionId: number): Promise<Session> {
    const session = await sessionService.getSession(sessionId);
    if (session.userId !== userId) {
      throw new BusinessException(ErrorCode.FORBIDDEN, '无权操作该会话');
    }
    return session;
  }

  async function batchLoadAgents(sessions: Session[]): Promise<Map<number, AgentRef>> {
    const ids = collectEntityIds(sessions.map((s) => s.agentId));
    if (ids.length === 0) return new Map();
    const agents = await agentLookup.findByIds(ids);
    return new Map(agents.map((a) => [parseEntityId(a.id) ?? a.id, a]));
  }

  async function batchLoadModels(sessions: Session[], agentMap: Map<number, AgentRef>): Promise<Map<number, Awaited<ReturnType<LlmModelLookup['findById']>> & object>> {
    const map = new Map<number, NonNullable<Awaited<ReturnType<LlmModelLookup['findById']>>>>();
    // 会话显式模型 + Agent 默认模型一并加载（VO 展示回退链需要）
    const agentModelIds = [...agentMap.values()]
      .map((a) => a.defaultModelId)
      .filter((id): id is number => id != null);
    const ids = collectEntityIds([...sessions.map((s) => s.modelId), ...agentModelIds]);
    if (ids.length > 0) {
      const models = await modelLookup.findByIds(ids);
      for (const m of models) map.set(parseEntityId(m.id) ?? m.id, m);
    }
    const defaultModel = await modelLookup.findDefault();
    if (defaultModel != null) {
      map.set(0, defaultModel);
    }
    return map;
  }

  async function enrichSessions(
    sessions: Session[],
    options: {
      includePendingWait?: boolean;
      includeLastUserText?: boolean;
      /** 调用方已为整页候选算过调度快照时可复用，避免重复批量查询（聚焦首包）。 */
      dispatchById?: ReadonlyMap<number, SessionDispatchSnapshot>;
    } = {},
  ): Promise<SessionVO[]> {
    const agentMap = await batchLoadAgents(sessions);
    const modelMap = await batchLoadModels(sessions, agentMap);
    const vos = sessions.map((s) => toSessionVO(s, agentMap, modelMap));
    // 调度快照随列表 / 详情首屏下发（只读批量）：刷新后无需订阅即可恢复「后台执行中」等状态。
    // 调用方已为整页候选算过时可复用同一份 map（聚焦首包）。
    const dispatchMap = options.dispatchById
      ?? (deps.dispatch ? await deps.dispatch.snapshotsFor(sessions) : undefined);
    if (dispatchMap) {
      vos.forEach((vo) => {
        const snapshot = vo.id != null ? dispatchMap.get(Number(vo.id)) : undefined;
        if (snapshot) vo.dispatch = snapshot;
      });
    }
    // LOCAL 设备在线态：请求时快照，权威判定在服务端发送校验；
    // 未绑定 / 未注入判定函数时为 null（前端不展示在线态）。
    const hasDeviceConnection = deps.hasDeviceConnection;
    vos.forEach((vo, i) => {
      const session = sessions[i];
      const deviceId = session?.targetDeviceId;
      const ownerId = session?.userId;
      if (hasDeviceConnection == null || deviceId == null || deviceId === '' || ownerId == null) {
        vo.targetDeviceOnline = null;
      } else {
        vo.targetDeviceOnline = hasDeviceConnection(ownerId, deviceId);
      }
      const readExecutor = deps.getExecutorClientType;
      if (readExecutor == null || deviceId == null || deviceId === '' || ownerId == null) {
        vo.executorClientType = null;
      } else {
        const type = readExecutor(ownerId, deviceId);
        vo.executorClientType = type === 'electron' || type === 'cli' ? type : null;
      }
      const readHost = deps.getTerminalHost;
      if (readHost == null || deviceId == null || deviceId === '' || ownerId == null || vo.targetDeviceOnline !== true) {
        vo.terminalHost = null;
      } else {
        vo.terminalHost = readHost(ownerId, deviceId);
      }
    });
    const mainIds = sessions.map((s) => s.id!).filter((id) => id != null);
    // tree* 首刷口径与 WS 信号 / recursive 列表一致：聚合并发树下的全部后代边路任务。
    // 列表 / dashboard 查询本就排除 SIDE_TASK / SUBAGENT，这里的主会话集合全部是树根。
    const descendantsByRoot = await sessionService.listDescendantSideTaskSessionsByRoots(mainIds);
    const sidesByParent = new Map<number, Session[]>();
    const allIds = new Set(mainIds);
    for (const [rootId, list] of descendantsByRoot) {
      if (list.length > 0) {
        sidesByParent.set(rootId, list);
        for (const side of list) {
          if (side.id != null) allIds.add(side.id);
        }
      }
    }
    let persistedCounts: Map<number, { approval: number; question: number }> | null = null;
    if (deps.executionWaitRepository != null) {
      try {
        persistedCounts = await deps.executionWaitRepository.countPendingBySessionIds([...allIds]);
      } catch (error) {
        console.warn('[session] failed to load persisted pending wait counts; falling back to registry', error);
      }
    }
    applySessionListSignals(
      sessions, vos, sidesByParent, approvalRegistry, questionRegistry, persistedCounts);
    if (options.includePendingWait === true) {
      await attachPendingWait(sessions, vos);
    }
    if (options.includeLastUserText === true) {
      const previews = mainIds.length > 0
        ? await sessionService.listLastUserMessagePreviews(mainIds, sidesByParent)
        : new Map<number, string>();
      for (const vo of vos) {
        const text = vo.id != null ? previews.get(vo.id) : undefined;
        if (text) vo.lastUserText = text;
      }
    }
    return vos;
  }

  /** 详情页兜底：用户离线错过恢复推送时，打开会话仍能看到同一条只读等待。 */
  async function attachPendingWait(sessions: Session[], vos: SessionVO[]): Promise<void> {
    await Promise.all(sessions.map(async (session, index) => {
      const vo = vos[index];
      if (vo == null) return;
      if (session.id == null || deps.executionWaitRepository == null) {
        vo.pendingWait = null;
        return;
      }
      try {
        const wait = await deps.executionWaitRepository.findEarliestPending(session.id);
        vo.pendingWait = wait == null ? null : toPendingWaitVO(wait);
      } catch (error) {
        console.warn(`[session] failed to load pending wait: sessionId=${session.id}`, error);
        vo.pendingWait = null;
      }
    }));
  }

  app.post('/v1/sessions', async (request, reply) => {
    const userId = requireUserId(request);
    const body = bodyOf<CreateSessionRequest>(request);
    // 客户端可自报的来源：web/embed/desktop/cli/android（显式白名单，不跟 SESSION_SOURCE_VALUES
    // 联动——'signal' 等系统来源只能由哨兵触发经 openRun 产生，防伪造分组归属，技术方案 §3.3.1）。
    if (body.source != null && !isClientDeclarableSessionSource(body.source)) {
      throw new BusinessException(ErrorCode.PARAM_INVALID, "source 仅允许 'web' / 'embed' / 'desktop' / 'cli' / 'android'");
    }
    const targetDeviceId = normalizeTargetDeviceId(body.targetDeviceId);
    const targetDeviceName = normalizeTargetDeviceName(body.targetDeviceName);
    await assertOwnedSessionWorkspace(deps.pathSandbox, userId, body.executionMode, body.workspace, deps.existsSessionUnderWorkspace);
    const session = await sessionService.createSession(
      userId, parseEntityId(body.agentId), body.title, body.executionMode, body.workspace,
      body.permissionLevel, body.isGit, body.platform, body.shell, body.osVersion,
      parseEntityId(body.modelId), body.cloudProjectKey, body.workspaceMode, body.gitCloneUrl, body.gitBranch,
      body.source as SessionSource | null, targetDeviceId, targetDeviceName,
      // 客户端入口加固：模型可选性 + Agent 角色可见性只在 HTTP 路由开启；内部通道不受限。
      { enforceClientModel: true, enforceClientAgent: true },
    );
    const vos = await enrichSessions([session]);
    return sendOk(reply, vos[0]);
  });

  app.get('/v1/sessions/cloud-projects', async (request, reply) => {
    const userId = requireUserId(request);
    const userRoot = resolve(deps.pathSandbox.getWorkspaceRoot(), String(userId));
    const projectsDir = join(userRoot, 'projects');
    const projects: Array<{ name: string; path: string; isGit: boolean }> = [];
    if (existsSync(projectsDir)) {
      try {
        for (const name of readdirSync(projectsDir)) {
          const dir = join(projectsDir, name);
          if (!statSync(dir).isDirectory()) continue;
          projects.push({
            name,
            path: dir,
            isGit: existsSync(join(dir, '.git')),
          });
        }
        projects.sort((a, b) => a.name.localeCompare(b.name));
      } catch (e) {
        console.warn(`Failed to list cloud projects for user ${userId}: ${(e as Error).message}`);
      }
    }
    return sendOk(reply, projects);
  });

  app.get('/v1/sessions/local-workspaces', async (request, reply) => {
    const userId = requireUserId(request);
    const rows = await sessionService.listLocalWorkspaceSummaries(userId);
    const hasDeviceConnection = deps.hasDeviceConnection;
    const readExecutor = deps.getExecutorClientType;
    const vos: LocalWorkspaceSummaryVO[] = rows.map((row: LocalWorkspaceSummaryRow) => {
      const deviceId = row.targetDeviceId != null && row.targetDeviceId !== '' ? row.targetDeviceId : null;
      const online = hasDeviceConnection != null && deviceId != null
        ? hasDeviceConnection(userId, deviceId)
        : null;
      const type = readExecutor != null && deviceId != null ? readExecutor(userId, deviceId) : null;
      return {
        workspace: row.workspace,
        name: workspaceTailName(row.workspace),
        sessionCount: Number(row.sessionCount),
        activeSessions: Number(row.activeSessions),
        archivedSessions: Number(row.archivedSessions),
        lastActiveAt: row.lastActiveAt,
        targetDeviceId: deviceId,
        targetDeviceName: row.targetDeviceName,
        targetDeviceOnline: online,
        executorClientType: type === 'electron' || type === 'cli' ? type : null,
        platform: row.platform,
        shell: row.shellPath,
        osVersion: row.osVersion,
        isGit: row.isGit == null ? null : Number(row.isGit) === 1,
      };
    });
    return sendOk(reply, vos);
  });

  app.get('/v1/sessions/groups', async (request, reply) => {
    const userId = requireUserId(request);
    const keyword = queryOptStr(request, 'keyword');
    const status = queryOptStr(request, 'status');
    const previewLimit = queryOptInt(request, 'previewLimit') ?? 5;
    const buckets = await sessionService.listSessionGroups(userId, keyword, status, previewLimit);
    const previewSessions = buckets.flatMap((b) => b.sessions);
    const previewVos = await enrichSessions(previewSessions);
    const voById = new Map<number, SessionVO>();
    for (let i = 0; i < previewSessions.length; i++) {
      voById.set(previewSessions[i].id!, previewVos[i]);
    }
    return sendOk(reply, {
      groups: buckets.map((b) => ({
        key: b.key,
        label: b.label,
        total: b.total,
        hasMore: b.hasMore,
        sessions: b.sessions.map((s) => voById.get(s.id!)),
      })),
    });
  });

  app.get('/v1/sessions/search', async (request, reply) => {
    const userId = requireUserId(request);
    const keyword = queryOptStr(request, 'keyword') ?? '';
    const agentId = queryOptInt(request, 'agentId');
    const dateFrom = queryOptStr(request, 'dateFrom');
    const dateTo = queryOptStr(request, 'dateTo');
    const sessionType = queryOptStr(request, 'sessionType');
    const result = await sessionService.searchMessages(userId, keyword, { agentId, dateFrom, dateTo, sessionType });
    return sendOk(reply, result);
  });

  /**
   * 会话搜索阈值（技术方案 2026-12-20 §5.4）：只透出客户端做校验与文案需要的两项，
   * 不暴露超时与并发。仅要求登录——桌面端普通用户也要按它限制日期范围；
   * 放在 /v1/sessions 下而非 /v1/system-settings 下，避免每次读取都留一条审计记录。
   */
  app.get('/v1/sessions/search-limits', async (request, reply) => {
    requireUserId(request);
    const limits = await sessionService.getSearchLimits();
    return sendOk(reply, { maxDays: limits.maxDays, scanSessions: limits.scanSessions });
  });

  /**
   * 左侧任务栏列表内过滤（技术方案 2026-12-20 §5.3）：返回命中的完整会话行（与列表接口同一套富化）
   * 加逐会话的匹配信息。groupKey 有值 = 只搜该工作区，没有 = 全部工作区。
   */
  app.get('/v1/sessions/filter', async (request, reply) => {
    const userId = requireUserId(request);
    const keyword = queryOptStr(request, 'keyword');
    const groupKey = queryOptStr(request, 'groupKey');
    const status = queryOptStr(request, 'status');
    const result = status != null
      ? await sessionService.filterSessions(userId, keyword, groupKey, status)
      : await sessionService.filterSessions(userId, keyword, groupKey);
    if (result.ids.length === 0) {
      return sendOk(reply, { items: [], matches: {}, partial: result.partial, scannedSessions: result.scannedSessions });
    }
    const sessions = await sessionService.listSessionsByIds(result.ids);
    const byId = new Map(sessions.map((session) => [session.id, session]));
    const ordered = result.ids
      .map((id) => byId.get(id))
      .filter((session): session is Session => session != null);
    const vos = await enrichSessions(ordered);
    const matches: Record<string, { titleHit: boolean; snippet: string | null }> = {};
    for (const vo of vos) {
      const match = result.matches.get(Number(vo.id));
      if (match != null) matches[String(vo.id)] = { titleHit: match.titleHit, snippet: match.snippet };
    }
    return sendOk(reply, {
      items: vos,
      matches,
      partial: result.partial,
      scannedSessions: result.scannedSessions,
    });
  });

  app.get('/v1/sessions/dashboard', async (request, reply) => {
    const userId = requireUserId(request);
    const grouped = await sessionService.listSessionsForDashboard(userId);
    const runningSessions = grouped.running ?? [];
    const recentSessions = grouped.recent ?? [];
    const runningVos = await enrichSessions(runningSessions);
    const recentVos = await enrichSessions(recentSessions);
    return sendOk(reply, { running: runningVos, recent: recentVos });
  });

  /**
   * 聚焦模式首包 + 「已完成任务」分页（技术方案 2026-12-05）。
   * 服务端按与桌面端一致的口径分桶：需要你处理 / 执行中 / 待查看一次全量返回（通常很少），
   * 已完成区只返回一页（默认 20、最多 50）。历史任务攒到几百条时，首屏不再为它们付
   * VO 富化与整包传输成本；滚动到底再按 doneOffset 取下一页。
   */
  app.get('/v1/sessions/focus', async (request, reply) => {
    const userId = requireUserId(request);
    const doneOffset = Math.max(0, queryOptInt(request, 'doneOffset') ?? 0);
    const doneLimit = Math.min(Math.max(1, queryOptInt(request, 'doneLimit') ?? 20), 50);

    const candidates = await sessionService.listFocusCandidates(userId);
    const rootIds = candidates.map((row) => row.id);
    const descendantsByRoot = await sessionService.listDescendantSideTaskSessionsByRoots(rootIds);
    const sidesByRoot = new Map<number, FocusBucketRow[]>();
    const signalIds = [...rootIds];
    for (const [rootId, list] of descendantsByRoot) {
      const rows: FocusBucketRow[] = [];
      for (const side of list) {
        if (side.id == null) continue;
        signalIds.push(side.id);
        rows.push({
          id: side.id,
          phase: side.phase,
          unread: side.unread,
          lastActivityAt: side.lastActivityAt,
          updatedAt: side.updatedAt,
          createdAt: side.createdAt,
        });
      }
      sidesByRoot.set(rootId, rows);
    }
    const approvalCounts = approvalRegistry.countForSessionIds(signalIds);
    const questionCounts = questionRegistry.countPendingBySessionIds(signalIds);
    // 分桶前先算候选的调度快照：主轮次已完成但后台子代理仍在跑 / 结果待处理 / 唤醒占位的会话
    // 必须进非已完成区，不能落进已完成分页首屏看不到「后台执行中」。
    const dispatchById = deps.dispatch ? await deps.dispatch.snapshotsFor(candidates) : undefined;
    const buckets = splitFocusBuckets(candidates, sidesByRoot, approvalCounts, questionCounts, dispatchById);

    const donePage = buckets.done.slice(doneOffset, doneOffset + doneLimit);
    const pageIds = [...buckets.activeIds, ...donePage.map((entry) => entry.id)];
    const sessions = await sessionService.listSessionsByIds(pageIds);
    const byId = new Map(sessions.map((session) => [session.id, session]));
    const ordered = pageIds
      .map((id) => byId.get(id))
      .filter((session): session is Session => session != null);
    const vos = await enrichSessions(ordered, { dispatchById });
    const voById = new Map(vos.map((vo) => [Number(vo.id), vo]));
    const pick = (id: number): SessionVO | null => voById.get(id) ?? null;

    return sendOk(reply, {
      active: buckets.activeIds.map(pick).filter((vo): vo is SessionVO => vo != null),
      done: {
        items: donePage.map((entry) => pick(entry.id)).filter((vo): vo is SessionVO => vo != null),
        total: buckets.done.length,
        offset: doneOffset,
        limit: doneLimit,
        hasMore: doneOffset + donePage.length < buckets.done.length,
      },
    });
  });

  /**
   * 收藏视图（技术方案 2026-12-23）：当前用户全部已收藏 ACTIVE 主会话，跨工作区平铺，
   * 按 updated_at 倒序。必须在 /v1/sessions/:id 之前注册，避免被动态段吞掉。
   */
  app.get('/v1/sessions/favorites', async (request, reply) => {
    const userId = requireUserId(request);
    const sessions = await sessionService.listFavoriteSessions(userId);
    return sendOk(reply, { items: await enrichSessions(sessions) });
  });

  app.get('/v1/sessions', async (request, reply) => {
    const userId = requireUserId(request);
    const groupKey = queryOptStr(request, 'groupKey');
    const keyword = queryOptStr(request, 'keyword');
    const status = queryOptStr(request, 'status');
    const source = queryOptStr(request, 'source');
    const rawAgentId = queryOptStr(request, 'agentId');
    if (source != null || rawAgentId != null) {
      // Embed SDK 历史列表分支：仅 source / agentId 过滤 + 独立分页，不参与 groupKey/keyword/status
      if (source == null || !isSessionSource(source)) {
        throw new BusinessException(ErrorCode.PARAM_INVALID, '过滤查询需提供合法的 source（web 或 embed）');
      }
      let agentId: number | null = null;
      if (rawAgentId != null) {
        const n = Number(rawAgentId);
        if (!Number.isInteger(n) || n <= 0) {
          throw new BusinessException(ErrorCode.PARAM_INVALID, 'agentId 必须为正整数');
        }
        agentId = n;
      }
      const offset = queryOptInt(request, 'offset') ?? 0;
      const limit = queryOptInt(request, 'limit') ?? 20;
      const page = await sessionService.listSessionsByFilter(userId, agentId, source, offset, limit);
      const items = await enrichSessions(page.items, { includeLastUserText: true });
      return sendOk(reply, {
        items,
        total: page.total,
        offset: page.offset,
        limit: page.limit,
        hasMore: page.hasMore,
      });
    }
    if (groupKey != null && groupKey.trim().length > 0) {
      const offset = queryOptInt(request, 'offset') ?? 0;
      const limit = queryOptInt(request, 'limit') ?? 20;
      const page = await sessionService.listSessionsByGroup(userId, groupKey, keyword, status, offset, limit);
      const items = await enrichSessions(page.items, { includeLastUserText: true });
      return sendOk(reply, {
        items,
        total: page.total,
        offset: page.offset,
        limit: page.limit,
        hasMore: page.hasMore,
      });
    }
    const sessions = await sessionService.listSessions(userId, keyword, status);
    return sendOk(reply, await enrichSessions(sessions, { includeLastUserText: true }));
  });

  app.get('/v1/sessions/:id', async (request, reply) => {
    const userId = requireUserId(request);
    const session = await requireSessionOwner(userId, pathId(request));
    const vos = await enrichSessions([session], { includePendingWait: true });
    if (vos[0]) {
      vos[0].pendingQuestions = questionRegistry.getPendingForSession(session.id ?? null);
    }
    return sendOk(reply, vos[0]);
  });

  app.post('/v1/sessions/:id/messages', async (request, reply) => {
    const userId = requireUserId(request);
    const sessionId = pathId(request);
    await requireSessionOwner(userId, sessionId);
    const body = bodyOf<Record<string, unknown>>(request);
    const content = body.content;
    const imagesRaw = body.images;
    const images = Array.isArray(imagesRaw) ? imagesRaw.map(String) : [];
    if (imagesRaw != null && !Array.isArray(imagesRaw)) {
      throw new BusinessException(ErrorCode.PARAM_INVALID, 'images 必须为字符串数组');
    }
    if (typeof content !== 'string' || (content.trim() === '' && images.length === 0)) {
      throw new BusinessException(ErrorCode.PARAM_INVALID, '消息内容不能为空');
    }
    if (body.eventId != null && typeof body.eventId !== 'string') {
      throw new BusinessException(ErrorCode.PARAM_INVALID, 'eventId 必须为字符串');
    }
    let modelId: number | undefined;
    if (body.modelId != null) {
      const raw = body.modelId;
      const parsed = typeof raw === 'number' || typeof raw === 'string' ? Number(raw) : Number.NaN;
      if (!Number.isSafeInteger(parsed) || parsed <= 0) {
        throw new BusinessException(ErrorCode.PARAM_INVALID, 'modelId 必须为正整数');
      }
      modelId = parsed;
    }
    if (deps.sendSessionMessage == null) {
      throw new BusinessException(ErrorCode.INTERNAL_ERROR, '会话发送能力未装配');
    }
    if (Object.prototype.hasOwnProperty.call(body, 'agentsMdContent')
      && body.agentsMdContent !== null
      && typeof body.agentsMdContent !== 'string') {
      throw new BusinessException(ErrorCode.PARAM_INVALID, 'agentsMdContent 必须为字符串或 null');
    }
    const data: Record<string, unknown> = {
      content,
      ...(images.length > 0 ? { images } : {}),
      ...(typeof body.eventId === 'string' ? { eventId: body.eventId } : {}),
      ...(modelId != null ? { modelId } : {}),
      ...(body.localSkills !== undefined ? { localSkills: body.localSkills } : {}),
      ...(Object.prototype.hasOwnProperty.call(body, 'agentsMdContent')
        ? { agentsMdContent: body.agentsMdContent }
        : {}),
    };
    const result = await deps.sendSessionMessage({ userId, sessionId, data, clearTodos: true });
    if (!result.ok) {
      const code = result.code === 'SESSION_ALREADY_RUNNING'
        ? ErrorCode.SESSION_ALREADY_RUNNING
        : result.code === 'SESSION_BUSY'
          ? ErrorCode.SESSION_SEND_BUSY
          : result.code === 'BUDGET_EXCEEDED'
            ? ErrorCode.BUDGET_EXCEEDED
            : result.code === 'FORBIDDEN'
              ? ErrorCode.FORBIDDEN
              : ErrorCode.PARAM_INVALID;
      throw new BusinessException(code, result.message);
    }
    return sendOk(reply, {
      sessionId: result.sessionId,
      eventId: result.eventId,
      messageId: result.messageId,
      executionId: result.executionId,
      queued: result.queued,
      ...(result.queueId !== undefined ? { queueId: result.queueId } : {}),
    });
  });

  app.delete('/v1/sessions/:id', async (request, reply) => {
    const userId = requireUserId(request);
    const target = await requireSessionOwner(userId, pathId(request));
    await sessionService.deleteSession(target.id!);
    // 删除中间层边路任务会让后代成为孤儿（从树上不可达，其后续终态信号也会断链）：
    // 沿删除前的父链向根补发一次树信号，驱动前端刷新列表、按递归口径重算聚合（孤儿天然剔除）
    treeSignalPublisher.publishAtRoot(target.parentSessionId ?? target.id!);
    return sendOk(reply);
  });

  app.post('/v1/sessions/:id/promote-side-task', async (request, reply) => {
    const userId = requireUserId(request);
    const source = await requireSessionOwner(userId, pathId(request));
    const promoted = await sessionService.promoteSideTaskToMainSession(source.id!, userId);
    const vos = await enrichSessions([promoted]);
    if (source.parentSessionId != null) {
      // 提升后旧树（可能隔着多层边路）失去该子树：信号沿旧父链上溯到旧根，重算聚合口径
      treeSignalPublisher.publishAtRoot(source.parentSessionId);
    }
    return sendOk(reply, vos[0]);
  });

  app.put('/v1/sessions/:id/source', async (request, reply) => {
    const userId = requireUserId(request);
    await requireSessionOwner(userId, pathId(request));
    const body = bodyOf<{ source?: string | null }>(request);
    // PUT 仅用于 Embed SDK 惰性接管（source=embed 单向标记）：桌面/CLI/安卓没有
    // 「把会话改判成某形态建的」合法流程，系统来源更不可设置。文案与 markSessionSource 一致。
    if (body.source == null || !isSessionMarkSource(body.source)) {
      throw new BusinessException(ErrorCode.PARAM_INVALID, "source 仅允许 'embed'");
    }
    const session = await sessionService.markSessionSource(pathId(request), userId, body.source);
    const vos = await enrichSessions([session]);
    return sendOk(reply, vos[0]);
  });

  app.put('/v1/sessions/:id/archive', async (request, reply) => {
    const userId = requireUserId(request);
    await requireSessionOwner(userId, pathId(request));
    await sessionService.archiveSession(pathId(request));
    return sendOk(reply);
  });

  app.put('/v1/sessions/:id/unarchive', async (request, reply) => {
    const userId = requireUserId(request);
    await requireSessionOwner(userId, pathId(request));
    await sessionService.unarchiveSession(pathId(request));
    return sendOk(reply);
  });

  app.put('/v1/sessions/:id/read', async (request, reply) => {
    const userId = requireUserId(request);
    const id = pathId(request);
    await requireSessionOwner(userId, id);
    await sessionService.markAsRead(id);
    const s = await sessionService.getSession(id);
    if (s.sessionType === 'SIDE_TASK' && s.parentSessionId != null) {
      // 深层边路已读也要刷新树信号：沿父链上溯到根，唯一信号键与消费方口径一致
      treeSignalPublisher.publishAtRoot(id);
    } else {
      treeSignalPublisher.publish(id);
    }
    return sendOk(reply);
  });

  app.patch('/v1/sessions/:id', async (request, reply) => {
    const userId = requireUserId(request);
    const id = pathId(request);
    await requireSessionOwner(userId, id);
    const body = bodyOf<UpdateSessionRequest>(request);
    if (body.title != null) await sessionService.updateTitle(id, body.title);
    if (body.summary != null) await sessionService.updateSummary(id, body.summary);
    if (body.favorite != null) {
      if (typeof body.favorite !== 'boolean') {
        throw new BusinessException(ErrorCode.PARAM_INVALID, 'favorite 必须为布尔值');
      }
      await sessionService.updateFavoriteForUser(id, userId, body.favorite);
    }
    if (body.projectKey != null) await sessionService.updateProjectKey(id, body.projectKey);
    if (body.permissionLevel != null) await sessionService.updatePermissionLevel(id, body.permissionLevel);
    if (body.memoryInjectionDisabled != null) await sessionService.updateMemoryInjectionDisabled(id, body.memoryInjectionDisabled);
    const agentId = parseEntityId(body.agentId);
    if (agentId != null) await sessionService.updateSessionAgent(id, agentId);
    const modelId = parseEntityId(body.modelId);
    if (modelId != null) await sessionService.updateModelId(id, modelId);
    const updated = await sessionService.getSession(id);
    const vos = await enrichSessions([updated]);
    return sendOk(reply, vos[0]);
  });

  app.get('/v1/sessions/:id/side-tasks', async (request, reply) => {
    const userId = requireUserId(request);
    const id = pathId(request);
    await requireSessionOwner(userId, id);
    // recursive=1：平铺根主会话树下的全部后代边路任务（updated_at 降序）；缺省保持直接子级口径
    const sideTasks = queryOptBool(request, 'recursive') === true
      ? await sessionService.listDescendantSideTaskSessions(id, userId)
      : await sessionService.listSideTaskSessions(id, userId);
    const sideIds = sideTasks.map((s) => s.id!);
    const approvalCounts = approvalRegistry.countForSessionIds(sideIds);
    const questionCounts = questionRegistry.countPendingBySessionIds(sideIds);
    return sendOk(reply, sideTasks.map((s) => ({
      id: s.id,
      title: s.title,
      agentId: s.agentId ?? null,
      modelId: s.modelId,
      parentSessionId: s.parentSessionId,
      permissionLevel: s.permissionLevel,
      phase: s.phase != null ? s.phase : 'IDLE',
      createdAt: javaLocalDateTimeString(s.createdAt),
      updatedAt: javaLocalDateTimeString(s.updatedAt),
      startedAt: javaLocalDateTimeString(s.startedAt),
      unread: s.unread === 1,
      pendingApprovalCount: approvalCounts.get(s.id!) ?? 0,
      pendingQuestionCount: questionCounts.get(s.id!) ?? 0,
    })));
  });

  app.get('/v1/sessions/:id/subagents', async (request, reply) => {
    const userId = requireUserId(request);
    const id = pathId(request);
    await requireSessionOwner(userId, id);
    const subagents = await sessionService.listSubagentSessionsWithSideTasks(id, userId);
    const executions = await deps.subagentExecutionRepo.findByChildSessionIds(subagents.map((s) => s.id!));
    const executionByChild = indexSubagentExecutions(executions);
    return sendOk(reply, subagents.map((s) => {
      const exec = executionByChild.get(s.id!);
      let phase = s.phase != null ? s.phase : 'IDLE';
      if (exec?.status != null && (s.phase == null || s.phase.length === 0 || s.phase === 'IDLE')) {
        phase = exec.status;
      }
      return {
        id: s.id,
        title: s.title,
        phase,
        createdAt: javaLocalDateTimeString(s.createdAt),
        agentType: exec?.agentType,
        taskDescription: exec?.taskDescription,
      };
    }));
  });

  app.get('/v1/sessions/:id/messages', async (request, reply) => {
    const userId = requireUserId(request);
    const id = pathId(request);
    await requireSessionOwner(userId, id);
    const roundLimit = queryOptInt(request, 'roundLimit') ?? 5;
    const beforeMessageId = queryOptInt(request, 'beforeMessageId') ?? null;
    const aroundMessageId = queryOptInt(request, 'aroundMessageId') ?? null;
    const afterMessageId = queryOptInt(request, 'afterMessageId') ?? null;
    if (afterMessageId != null && (beforeMessageId != null || aroundMessageId != null)) {
      throw new BusinessException(ErrorCode.PARAM_INVALID, 'afterMessageId 不能与 beforeMessageId / aroundMessageId 同时使用');
    }
    const fileChangeMode = fileChangeModeOf(request);
    const page = await sessionService.getMessagesByRounds(id, roundLimit, beforeMessageId, {
      aroundMessageId,
      afterMessageId,
      // 与管理端 compact 同口径：SQL 投影先剥离前 5 个附件 data_uri，避免截图 base64 把首屏历史撑到十余 MB。
      compactMedia: true,
    });
    // JS 兜底剥离第 6+ 个附件 data_uri，并为每个附件注入属主按需下载地址（不截断工具文本 / diff / 思考）。
    const compactedMessages = compactUserMessagesForOwner(page.messages, id);
    // 用户隐藏工具（report_issue，2026-11-27 §6.3 #5）：剥掉 toolCalls 条目与 TOOL 行后再出 VO
    const visibleMessages = filterUserHiddenToolMessages(compactedMessages);
    // 摘要模式只查元数据（不读三个 MEDIUMTEXT），内容由前端点击时按 id 调详情接口懒加载
    const messageIds = visibleMessages.map((m) => m.id!);
    const changesByMsg = fileChangeMode === 'summary'
      ? await sessionService.getFileChangeVoSummariesByMessageIds(id, messageIds)
      : await sessionService.getFileChangesByMessageIds(id, messageIds);
    const messageVos = toMessageVOList(visibleMessages, changesByMsg, { contentOmitted: fileChangeMode === 'summary' });
    if (beforeMessageId == null && aroundMessageId == null && afterMessageId == null) {
      applyPendingAskUserQuestionsToMessageVOs(messageVos, questionRegistry.getPendingForSession(id));
    }
    const vo: {
      messages: ReturnType<typeof toMessageVOList>;
      hasMore: boolean;
      nextBeforeMessageId: number | null;
      hasNewer?: boolean;
      nextAfterMessageId?: number | null;
      compactionEvents?: ReturnType<typeof toCompactionEventVO>[];
      progressNotes?: ReturnType<typeof toProgressNoteVO>[];
    } = {
      messages: messageVos,
      hasMore: page.hasMore,
      nextBeforeMessageId: page.nextBeforeMessageId,
    };
    if (aroundMessageId != null || afterMessageId != null) {
      vo.hasNewer = page.hasNewer === true;
      vo.nextAfterMessageId = page.nextAfterMessageId ?? null;
    }
    if (beforeMessageId == null && aroundMessageId == null && afterMessageId == null) {
      vo.compactionEvents = (await deps.sessionCompactionEventService.listBySessionId(id)).map(toCompactionEventVO);
      vo.progressNotes = (await deps.activityService.listProgressNotes(id)).reverse().map(toProgressNoteVO);
    }
    return sendOk(reply, vo);
  });

  app.post('/v1/sessions/:id/questions/:requestId/answer', async (request, reply) => {
    const userId = requireUserId(request);
    const sessionId = pathId(request);
    await requireSessionOwner(userId, sessionId);
    const requestId = pathParam(request, 'requestId');
    if (!isSafeAskRequestId(requestId)) {
      throw new BusinessException(ErrorCode.QUESTION_NOT_PENDING);
    }
    const body = bodyOf<{ answers?: unknown }>(request);
    if (!Array.isArray(body.answers)) {
      throw new BusinessException(ErrorCode.PARAM_INVALID, 'answers 必须为数组');
    }
    for (const item of body.answers) {
      if (item == null || typeof item !== 'object' || Array.isArray(item)) {
        throw new BusinessException(ErrorCode.PARAM_INVALID, 'answers 元素必须为对象');
      }
      const record = item as Record<string, unknown>;
      if (record.question != null && typeof record.question !== 'string') {
        throw new BusinessException(ErrorCode.PARAM_INVALID, 'answers[].question 必须为字符串');
      }
      if (record.selectedLabels != null) {
        if (!Array.isArray(record.selectedLabels) || record.selectedLabels.some((label) => typeof label !== 'string')) {
          throw new BusinessException(ErrorCode.PARAM_INVALID, 'answers[].selectedLabels 必须为字符串数组');
        }
      }
      if (record.customInput != null && typeof record.customInput !== 'string') {
        throw new BusinessException(ErrorCode.PARAM_INVALID, 'answers[].customInput 必须为字符串或 null');
      }
    }
    if (deps.answerSessionQuestion == null) {
      throw new BusinessException(ErrorCode.INTERNAL_ERROR, '提问回答能力未装配');
    }
    const outcome = await deps.answerSessionQuestion(userId, sessionId, requestId, body.answers);
    if (outcome !== 'answered') {
      throw new BusinessException(ErrorCode.QUESTION_NOT_PENDING);
    }
    return sendOk(reply, { requestId, answered: true });
  });

  /**
   * 用户端工具附件按需下载：历史消息列表（compactMedia）不再内联图片 base64，
   * 桌面 / Web 展开工具卡片或渲染图片时才按附件下标请求这一张。属主校验与管理端同口径，
   * 字节仍取自 message.metadata.attachments[index].data_uri（列表剥离不删 DB）。
   * <img> 无法带 Authorization 头，走 query token（jwt-hook 已支持，与 /files/workspace-download 同通道）。
   */
  app.get('/v1/sessions/:id/messages/:messageId/attachments/:index', async (request, reply) => {
    const userId = requireUserId(request);
    const sessionId = pathId(request);
    await requireSessionOwner(userId, sessionId);
    const params = request.params as { messageId?: string; index?: string };
    const messageId = Number(params.messageId);
    const index = Number(params.index);
    if (!Number.isSafeInteger(messageId) || messageId <= 0 || !Number.isSafeInteger(index) || index < 0) {
      throw new BusinessException(ErrorCode.PARAM_INVALID);
    }
    const attachment = await sessionService.getMessageAttachment(sessionId, messageId, index);
    // 附件随消息写入后不再变化：允许浏览器私有缓存一天，翻页 / 切会话不重复下载。
    return reply
      .header('Content-Type', attachment.mime)
      .header('Content-Length', String(attachment.bytes.length))
      .header('Cache-Control', 'private, max-age=86400')
      .send(attachment.bytes);
  });

  // 压缩摘要读取端点（技术方案 5.5）：只读 session_compaction 现值，不回填、不触发校验删除。
  // 无压缩记录时 data 为 null（不算错）。摘要继承站内脱敏视角（含 $MAO_REDACTED 即原样返回，不二次脱敏）。
  app.get('/v1/sessions/:id/compaction', async (request, reply) => {
    const userId = requireUserId(request);
    const id = pathId(request);
    await requireSessionOwner(userId, id);
    const record = await deps.sessionCompactionService.findBySessionId(id);
    if (record == null) return sendOk(reply, null);
    return sendOk(reply, {
      summaryText: record.summaryText ?? null,
      lastCompactedMsgId: record.lastCompactedMsgId ?? null,
      compactCount: record.compactCount ?? null,
      compactModel: record.compactModel ?? null,
      updatedAt: javaLocalDateTimeString(record.updatedAt),
    });
  });

  // Fork 预览：边路任务发出前预演「这条边路会话会看到哪些历史消息」。
  // 轮次分页口径与 GET /messages 完全一致（roundLimit / hasMore / nextBeforeMessageId），
  // 只把上界换成切点（forkFromMessageId = 被点击那一轮的助手最终回复；不传 = 全量分叉）。
  // 只读，不落任何状态。
  app.get('/v1/sessions/:id/fork-preview', async (request, reply) => {
    const userId = requireUserId(request);
    const id = pathId(request);
    await requireSessionOwner(userId, id);
    const roundLimit = queryOptInt(request, 'roundLimit') ?? 5;
    const cutMessageId = queryOptInt(request, 'forkFromMessageId') ?? null;
    if (cutMessageId != null && cutMessageId <= 0) {
      throw new BusinessException(ErrorCode.PARAM_INVALID);
    }
    if (cutMessageId != null && (await sessionService.findOwnedMessage(id, cutMessageId)) == null) {
      throw new BusinessException(ErrorCode.MESSAGE_NOT_FOUND);
    }
    const fileChangeMode = fileChangeModeOf(request);
    const page = await sessionService.getForkPreview(id, cutMessageId, roundLimit, queryOptInt(request, 'beforeMessageId') ?? null);
    // 用户隐藏工具（report_issue，2026-11-27 §6.3 #5）：与 messages 端点同口径过滤
    const visibleMessages = filterUserHiddenToolMessages(page.messages);
    const messageIds = visibleMessages.map((m) => m.id!);
    const changesByMsg = fileChangeMode === 'summary'
      ? await sessionService.getFileChangeVoSummariesByMessageIds(id, messageIds)
      : await sessionService.getFileChangesByMessageIds(id, messageIds);
    return sendOk(reply, {
      messages: toMessageVOList(visibleMessages, changesByMsg, { contentOmitted: fileChangeMode === 'summary' }),
      hasMore: page.hasMore,
      nextBeforeMessageId: page.nextBeforeMessageId,
      compactionEvents: (await deps.sessionCompactionEventService.listBySessionId(id))
        .filter((ev) => cutMessageId == null || ev.boundaryMsgId == null || ev.boundaryMsgId <= cutMessageId)
        .map(toCompactionEventVO),
    });
  });

  app.patch('/v1/sessions/:sessionId/messages/:messageId', async (request, reply) => {
    const userId = requireUserId(request);
    const sessionId = pathId(request, 'sessionId');
    await requireSessionOwner(userId, sessionId);
    const body = bodyOf<{ content?: string | null; images?: string[] | null }>(request);
    const edited = await sessionService.editMessageAndTruncate(
      sessionId, pathId(request, 'messageId'), body.content ?? null, body.images ?? null,
    );
    return sendOk(reply, toMessageVO(edited));
  });

  /**
   * 文件变更按 id 按需详情（2026-12-23 message_file_change 慢查询优化）：
   * 历史消息摘要只下发元数据，点击某条变更时再按 id 拉完整 diff。
   * 只返回属于该会话的行，跨会话 / 不存在的 id 静默忽略（不泄露其他会话存在性）。
   */
  app.get('/v1/sessions/:sessionId/file-changes', async (request, reply) => {
    const userId = requireUserId(request);
    const sessionId = pathId(request, 'sessionId');
    await requireSessionOwner(userId, sessionId);
    const ids = parseFileChangeIds(request);
    const changes = await sessionService.getFileChangesByIds(sessionId, ids);
    return sendOk(reply, changes.map((fc) => toFileChangeVO(fc)));
  });

  app.get('/v1/sessions/:id/activities', async (request, reply) => {
    const userId = requireUserId(request);
    const id = pathId(request);
    await requireSessionOwner(userId, id);
    const limit = queryOptInt(request, 'limit') ?? 50;
    const activities = await deps.activityService.listBySession(id, limit);
    return sendOk(reply, activities.map(toActivityVO));
  });

  // run 轨迹（技术方案 2026-10-09-run-trace）：读时聚合，回答「这一轮到底发生了什么」。
  // run = 一条现存用户消息到下一条更新的用户消息；慢 / 贵阈值是展示参数，由 query 钳制后传入。
  app.get('/v1/sessions/:id/trace', async (request, reply) => {
    const userId = requireUserId(request);
    const id = pathId(request);
    await requireSessionOwner(userId, id);
    // limit 上下界都钳：0/负值会让 service 把「本页被裁空」误判成「会话没有用户消息」，
    // 整会话调用倒进未归属且 hasMore=false，分页语义断裂
    const limit = clamp(queryOptInt(request, 'limit') ?? 5, 1, 50);
    const slowMs = clamp(queryOptInt(request, 'slowMs') ?? 60_000, 1_000, 3_600_000);
    // 「贵」阈值是价格填写口径的金额（元），允许小数；clamp 用整数语义，这里单独保留小数。
    const expensiveCost = clampCost(
      queryOptFloat(request, 'expensiveCost') ?? DEFAULT_EXPENSIVE_COST,
      EXPENSIVE_COST_MIN, EXPENSIVE_COST_MAX,
    );
    return sendOk(reply, await deps.runTraceService.buildTrace(id, {
      beforeRunId: queryOptInt(request, 'beforeRunId') ?? null,
      limit,
      slowMs,
      expensiveCost,
      expensiveCostMicros: expensiveCostToMicros(expensiveCost),
    }));
  });

  // run 轨迹记录详情（技术方案 2026-10-22-run-trace-deep-dive §5.3 / §5.4）：按需拉取，
  // 轨迹主 VO 不带正文，防载荷膨胀。权限复用 requireSessionOwner（只读本会话轨迹）。
  // 路径参数非法（空串 / 超长 / 非正整数）返回空态 VO（200），不抛 404/500——
  // 前端据此提示「记录不存在或已删除」，静默忽略会让用户以为按钮坏了。
  app.get('/v1/sessions/:id/trace/records/tool/:toolCallId', async (request, reply) => {
    const userId = requireUserId(request);
    const id = pathId(request);
    await requireSessionOwner(userId, id);
    const toolCallId = pathParam(request, 'toolCallId');
    if (toolCallId === '' || toolCallId.length > TOOL_CALL_ID_MAX_LENGTH) {
      return sendOk(reply, await deps.runTraceRecordService.buildToolRecord(id, ''));
    }
    return sendOk(reply, await deps.runTraceRecordService.buildToolRecord(id, toolCallId));
  });

  app.get('/v1/sessions/:id/trace/records/call/:llmCallId', async (request, reply) => {
    const userId = requireUserId(request);
    const id = pathId(request);
    await requireSessionOwner(userId, id);
    const llmCallId = Number(pathParam(request, 'llmCallId'));
    // 非正整数（含 NaN / 小数 / 越界）走空态 VO；钳制与 service 侧校验同口径
    const safe = Number.isSafeInteger(llmCallId) && llmCallId > 0 ? llmCallId : 0;
    return sendOk(reply, await deps.runTraceRecordService.buildCallRecord(id, safe));
  });

  // run 轨迹单条消息详情（技术方案 2026-10-25-run-trace-content-and-prompt §5.4）：
  // 用户消息抽屉按 messageId（= run 锚点 id）主键直查，空态口径与上面两个端点一致。
  app.get('/v1/sessions/:id/trace/records/message/:messageId', async (request, reply) => {
    const userId = requireUserId(request);
    const id = pathId(request);
    await requireSessionOwner(userId, id);
    const messageId = Number(pathParam(request, 'messageId'));
    const safe = Number.isSafeInteger(messageId) && messageId > 0 ? messageId : 0;
    return sendOk(reply, await deps.runTraceRecordService.buildMessageRecord(id, safe));
  });

  app.get('/v1/sessions/:id/todos', async (request, reply) => {
    const userId = requireUserId(request);
    const id = pathId(request);
    await requireSessionOwner(userId, id);
    const todos = await deps.todoRepo.listBySession(id);
    return sendOk(reply, todos.map(toTodoVO));
  });

  app.patch('/v1/sessions/:sessionId/todos/:todoId', async (request, reply) => {
    const userId = requireUserId(request);
    const sessionId = pathId(request, 'sessionId');
    await requireSessionOwner(userId, sessionId);
    const todoId = pathId(request, 'todoId');
    const body = bodyOf<{ status?: string | null; content?: string | null }>(request);
    if (body.status === 'in_progress') {
      await deps.todoRepo.resetInProgressExcept(sessionId, todoId);
    }
    const fields: Record<string, unknown> = {};
    if (body.status != null) fields.status = body.status;
    if (body.content != null) fields.content = body.content;
    await deps.todoRepo.updateFields(todoId, sessionId, fields);
    return sendOk(reply);
  });

  app.delete('/v1/sessions/:sessionId/todos/:todoId', async (request, reply) => {
    const userId = requireUserId(request);
    const sessionId = pathId(request, 'sessionId');
    await requireSessionOwner(userId, sessionId);
    await deps.todoRepo.logicalDelete(pathId(request, 'todoId'), sessionId);
    return sendOk(reply);
  });

  app.get('/v1/sessions/:id/queue', async (request, reply) => {
    const userId = requireUserId(request);
    const id = pathId(request);
    await requireSessionOwner(userId, id);
    const queue = await deps.messageQueueService.listPending(id);
    return sendOk(reply, queue.map(toQueueMessageVO));
  });
}

function toPendingWaitVO(wait: ExecutionWaitRecord): TaskWaitVO {
  return {
    kind: wait.requestType,
    requestId: wait.requestId,
    summary: wait.payloadSummary,
    expiresAt: wait.expiresAt,
    recovered: wait.recovered,
    actionable: !wait.recovered,
  };
}

/** 轨迹阈值钳制：非法 query 回落默认区间，避免越界值把整个会话都标成慢 / 贵。 */
function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, Math.floor(value)));
}

/** 金额阈值钳制：保留小数，不做取整（0.5 这类值必须原样落进比较口径）。 */
function clampCost(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

/** tool_call_id 路径参数长度上限（各 provider 的 call id 都远小于此）：超长按空态 VO 处理。 */
const TOOL_CALL_ID_MAX_LENGTH = 128;

/**
 * 建会话时 CLOUD 工作区的归属校验（N-5）：用户自建会话的工作区必须位于本人每用户
 * 工作区根之下，或是受管机器人通道工作区（技术方案 2026-11-02）——本人私聊
 * （private-{userId} / p2p-{userId}），或本人有会话参与过的群工作区。
 * 飞书/钉钉入站通道会话仍由消息上下文在内部创建（可信调用方直接调 SessionService），
 * 本函数只管用户经 HTTP 自建的场景。docker 模式下会话工作区会以 rw 挂进该用户的
 * 运行时容器，缺少这道校验可把其他用户的通道工作区（如飞书私聊 private-{userId}）
 * 挂进本人容器，构成跨用户读写；群工作区按设计多用户共享，参与性由调用方判定
 * （与容器挂载侧 planSessionWorkspace 的私聊归属校验同口径）。LOCAL 模式的工作区
 * 是宿主机本机项目目录，与此无关。
 */
async function assertOwnedSessionWorkspace(
  pathSandbox: PathSandbox,
  userId: number,
  executionMode: string | null | undefined,
  workspace: string | null | undefined,
  existsSessionUnderWorkspace?: (userId: number, path: string) => Promise<boolean>,
): Promise<void> {
  if (workspace == null || workspace.length === 0) return;
  // createSession 对 executionMode 的默认值是 CLOUD：未显式传时按 CLOUD 口径校验
  if ((executionMode ?? 'CLOUD') !== 'CLOUD') return;
  const userRoot = resolve(pathSandbox.getWorkspaceRoot(), String(userId));
  const target = resolve(workspace);
  if (target === userRoot || target.startsWith(userRoot + sep)) return;
  const channel = parseChannelWorkspace(target, pathSandbox.getWorkspaceRoot());
  if (channel == null) {
    throw new BusinessException(ErrorCode.PARAM_INVALID, 'workspace 必须位于本人工作区根目录之下');
  }
  if (channel.chatType === 'private') {
    if (channel.ownerUserId !== userId) {
      throw new BusinessException(ErrorCode.PARAM_INVALID, 'workspace 必须位于本人工作区根目录之下');
    }
    return;
  }
  // 群工作区：按设计多人共享（容器挂载侧同款不按 userId 拒绝），但用户自建入口
  // 要求本人参与过；缺省判定函数时拒绝（fail-closed）
  const participated = existsSessionUnderWorkspace == null ? false : await existsSessionUnderWorkspace(userId, target);
  if (!participated) {
    throw new BusinessException(ErrorCode.PARAM_INVALID, 'workspace 必须位于本人工作区根目录或本人参与过的机器人通道工作区之下');
  }
}
