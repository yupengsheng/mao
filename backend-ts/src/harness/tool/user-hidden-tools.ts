/**
 * 工具执行进展卡片不展示的内部工具。
 *
 * 该集合独立于工具注册表：当前项目可能没有注册这些内部工具，但不同入口的
 * 事件监听器仍需共享同一隐藏口径，避免把内部诊断动作暴露到用户渠道卡片。
 */
export const USER_HIDDEN_TOOL_NAMES = new Set<string>(['report_issue']);

/** report_issue 工具名（两级开关过滤与提示注入共用同一字面量）。 */
export const REPORT_ISSUE_TOOL_NAME = 'report_issue';