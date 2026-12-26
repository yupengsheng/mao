// @mao/contracts — 前后端共享的类型契约入口
//
// 约定：
// 1. 以纯类型为主（interface / type / enum）；少量两端展示必须同口径的纯函数/常量
//    （如 signal.ts 的值格式化）可导出，禁止放入有 IO 或框架依赖的运行时逻辑。
// 2. 数据实体（数据库行）、Repository/Service 接口、前端 UI 视图模型均不在此列。
// 3. 后端通过 `export type { X } from '@mao/contracts'` 从自身 types.ts re-export，保持原有 import 路径不变。
// 4. 前端通过 `import type { X } from '@mao/contracts'` 消费，避免重复定义。
//
// 注意：后端采用 Node16 moduleResolution 且本包未标记 "type": "module"，
// 内部 re-export 使用无扩展名相对路径即可（TypeScript 类型检查阶段可解析）。

export type { SsoExchangeVO } from './sso';
export type { Result } from './result';
export type { PageQuery, PageResult } from './pagination';
export type { NotificationChannel, TaskNotificationPreference } from './notification';
export type {
  InboxKind,
  InboxSource,
  InboxItem,
  InboxListResult,
  InboxPreference,
} from './inbox';
export type { QuickCommandItem, QuickCommandsVO } from './command';
export type { AgentReportCategory, AgentReportSeverity, AgentReportStatus } from './agent-report';
export type {
  LlmCallScene,
  UsageRange,
  UsageDateRange,
  UsageWindow,
  TrendGranularity,
  LlmCallSummaryRow,
  LlmCallModelAggRow,
  LlmCallSceneAggRow,
  LlmCallAgentAggRow,
  LlmCallTrendRow,
  MyUsageSummary,
  MyUsageTrends,
} from './usage';
export type { SignalCompareMode, SignalProbeType, SignalWatcherStatus, SignalTriggerMode, SignalBusyMode, SignalWatcherWarning, SignalWhenChangeInput, SignalCheckDetailInput } from './signal';
export { SIGNAL_SNIPPET_MAX_CHARS, truncateSignalSnippet, formatSignalChangeValue, formatSignalCheckDetail, SIGNAL_AUTO_PAUSE_THRESHOLD_MIN, SIGNAL_AUTO_PAUSE_THRESHOLD_MAX } from './signal';
export type { StrippedSnippet, DiffInlineSegment, DiffLine, CollapsedDiffEntry, SignalDiffResult } from './signal-diff';
export { stripSignalTruncation, tryPrettySignalJson, computeInlineDiffPair, collapseDiffLines, computeSignalDiff } from './signal-diff';
export type { PageReadToolName, PageWriteToolName } from './page';
export type { OnboardingState, ReadinessVO, OnboardingCompleteInput } from './readiness';
export type { StorageMode, UploadTicketVO } from './storage';
export type { MemoryScope, MemoryStatus, MemorySource, MemoryRule, CreateMemoryRuleRequest, UpdateMemoryRuleRequest } from './memory';
export type { ApprovalRuleType, ApprovalRuleScope, ApprovalHint } from './approval-rule';
export type { FeedbackReason, FeedbackSource, FeedbackStatus } from './feedback';
export type { ContainerEntrySummary, ContainerAdminRow, ContainerRecycleStatus, ContainerRecycleResult } from './container';
export type { ToolVO } from './tool';
export type { UserInfoVO, LoginVO } from './user';
export type { ModelVO, ModelPageResult, ModelListFilter, ClientImpersonation, ApiProtocol } from './model';
export type { UserAgentModelItemVO, UserAgentModelListVO } from './user-agent-model';
export type { ExperienceVO, SuggestedQuestionVO, AgentVO, AgentAvatarUploadVO } from './agent';
export type { WeixinPreferenceVO, TaskPanelPreferenceState } from './preference';
export type { BrowserReplayStorage, ReplayFrameMeta, ReplayManifest, ReplaySummary, ReplayTimeline, BrowserReplayListItem, BrowserReplayListResult } from './browser-replay';
export type { BudgetScope, BudgetLimitType, BudgetAction, BudgetStatus, MyBudgetItemVO, MyBudgetsVO } from './budget';
export type { AuditLog, AuditListFilter } from './audit';
export type {
  MessageSearchGroup,
  MessageSearchHit,
  MessageSearchResult,
  SessionSearchLimits,
  SessionFilterMatch,
  SessionSource,
  SessionDispatchSnapshot,
  MessageTriggerSourceType,
  SubagentResultTriggerItem,
  SubagentResultWakeupTrigger,
  MessageTriggerSource,
} from './session';
export type { OnlineDeviceConnection, OnlineDeviceDeviceInfo, OnlineDevicesVo, HostCpuSnapshot, HostMemorySnapshot, HostDiskSnapshot, HostDiskIoSnapshot, HostProcessSnapshot, HostDockerDiskSnapshot, HostContainerSnapshot, HostTrendSample, HostStatusVo } from './statistics';
export type { TaskStage, TaskSource, TaskWaitKind, TaskWaitStatus, TaskWaitReleaseReason, TaskWaitVO, AgentTaskVO, TaskExecutionVO, TaskTriggerVO, TaskListQuery, TaskPageVO, TaskDetailVO } from './task';
export type { WorkspaceKind, WorkspaceChannel, WorkspaceChatType } from './workspace';
export type { DeliveryWorkspaceRef, DeliverySendFileRef, DeliveryRef } from './delivery';
export type {
  WsClientType,
  WsAuthFrame,
  WsAuthRefreshFrame,
  WsAuthRefreshedFrame,
  WsPingFrame,
  WsSubscribeFrame,
  WsUnsubscribeFrame,
  WsSendMessageData,
  WsSendMessageFrame,
  WsCancelFrame,
  WsToolApprovalFrame,
  WsAskUserQuestionsResultFrame,
  PageToolName,
  PageToolErrorCode,
  WsPageToolRequestData,
  WsPageToolRequestFrame,
  WsPageToolResultData,
  WsPageToolError,
  WsPageToolResultFrame,
  WsPageToolCancelData,
  WsEmbedOutboundFrame,
  WsConnectedData,
  WsTaskPhase,
  WsSessionStatusData,
  WsSessionSnapshotData,
  WsSessionTitleUpdatedData,
  WsAskUserQuestionOption,
  WsAskUserQuestionItem,
  WsAskUserQuestionAnswer,
  WsAskUserQuestionsData,
  WsAskUserQuestionsCancelledData,
  WsLlmWaitingData,
  WsLlmRetryData,
  WsErrorData,
  WsServerEvent,
  WsSessionDispatchUpdatedEvent,
  EmbedSessionVO,
  EmbedCreateSessionRequest,
  EmbedSessionPage,
  EmbedMessageVO,
  WsRunnerConnectedData,
  BrowserLiveStopReason,
  BrowserLiveStartedData,
  BrowserFrameData,
  BrowserFrameMeta,
  BrowserFrameMetaEventData,
  BrowserLiveStoppedData,
  WsRunnerAuthFrame,
  WsRunnerEventFrame,
  WsRunnerStopFrame,
  WsBrowserLiveStopFrame,
  WsBrowserLiveInputFrame,
  WsRunnerInputFrame,
  WsBrowserLiveQualityFrame,
  WsRunnerQualityFrame,
  WsBrowserLiveWatchFrame,
  WsRunnerSuspendFrame,
  WsBrowserLiveAbsentFrame,
  BrowserLiveCapability,
  BrowserFrameBinary,
  BrowserInputEvent,
  BrowserTouchPoint,
  BrowserInputBatch,
  BrowserQualityLevel,
  BrowserFpsLevel,
  BrowserQualityControl,
} from './ws';
export { encodeBrowserFrameBinary, decodeBrowserFrameBinary } from './ws';
