import { describe, expect, it } from 'vitest'
import { anySessionRunning, completedUnreadCount, recentTraySessions, trayMenuSessions } from './useTrayActivity'

describe('anySessionRunning', () => {
  const empty = {
    sessionEntities: [] as Array<[string, { phase?: 'IDLE' | 'RUNNING' | 'WAITING_APPROVAL' }]>,
    sideTaskCache: [] as Array<[string, Array<{ phase?: 'IDLE' | 'RUNNING' }>]>,
    subagentCache: [] as Array<[string, Array<{ phase?: 'COMPLETED' | 'RUNNING' }>]>,
  }

  it('没有任何会话时不动画', () => {
    expect(anySessionRunning(empty)).toBe(false)
  })

  it('主会话执行中、等审批、收尾中都算在跑', () => {
    expect(anySessionRunning({
      ...empty,
      sessionEntities: [['1', { phase: 'RUNNING' }]],
    })).toBe(true)
    expect(anySessionRunning({
      ...empty,
      sessionEntities: [['1', { phase: 'WAITING_APPROVAL' }]],
    })).toBe(true)
  })

  it('主会话已结束、边路任务还在跑时保持动画', () => {
    expect(anySessionRunning({
      ...empty,
      sessionEntities: [['1', { phase: 'IDLE' }]],
      sideTaskCache: [['1', [{ phase: 'RUNNING' }]]],
    })).toBe(true)
  })

  it('只剩已完成的子代理时停下来', () => {
    expect(anySessionRunning({
      ...empty,
      sessionEntities: [['1', { phase: 'IDLE' }]],
      subagentCache: [['1', [{ phase: 'COMPLETED' }]]],
    })).toBe(false)
  })
})

describe('completedUnreadCount', () => {
  it('只数已完成且未读的任务，正在看的和子代理不算', () => {
    expect(completedUnreadCount({
      sessionEntities: [
        ['1', { id: '1', phase: 'COMPLETED', unread: true }],
        ['2', { id: '2', phase: 'COMPLETED', unread: true }],
        ['3', { id: '3', phase: 'FAILED', unread: true }],
        ['4', { id: '4', phase: 'COMPLETED', unread: false }],
        ['5', { id: '5', phase: 'COMPLETED', unread: true, sessionType: 'SUBAGENT' }],
      ],
      sideTaskCache: [['1', [{ id: 9, phase: 'COMPLETED', unread: true }]]],
      activeSessionId: '2',
    })).toBe(2)
  })
})

describe('trayMenuSessions', () => {
  it('未读完成的主会话和边路排在最近会话前面，正在看的不算', () => {
    expect(trayMenuSessions({
      sessionEntities: [
        ['1', { id: '1', title: '已读', updatedAt: '2026-12-03T00:00:00Z', phase: 'COMPLETED', unread: false }],
        ['2', { id: '2', title: '未读主会话', updatedAt: '2026-12-02T00:00:00Z', phase: 'COMPLETED', unread: true }],
        ['3', { id: '3', title: '正在看', updatedAt: '2026-12-04T00:00:00Z', phase: 'COMPLETED', unread: true }],
      ],
      sideTaskCache: [[
        '1',
        [{ id: '9', title: '未读边路', updatedAt: '2026-12-01T00:00:00Z', phase: 'COMPLETED', unread: true }],
      ]],
      activeSessionId: '3',
    })).toEqual([
      { id: '2', title: '未读主会话', unread: true },
      { id: '9', title: '未读边路', unread: true, parentSessionId: '1' },
      { id: '3', title: '正在看', unread: false },
      { id: '1', title: '已读', unread: false },
    ])
  })

  it('标题压平空白，缺标题给占位名，不从已读列表里重复出现', () => {
    expect(trayMenuSessions({
      sessionEntities: [
        ['1', { id: '1', title: '  多行\n标题  ', updatedAt: '2026-12-03T00:00:00Z', phase: 'COMPLETED', unread: true }],
        ['2', { id: '2', updatedAt: '2026-12-02T00:00:00Z', phase: 'IDLE' }],
        ['3', { id: '3', title: '已归档', status: 'ARCHIVED', updatedAt: '2026-12-01T00:00:00Z' }],
      ],
      sideTaskCache: [],
      activeSessionId: null,
    })).toEqual([
      { id: '1', title: '多行 标题', unread: true },
      { id: '2', title: '未命名会话', unread: false },
    ])
  })

  it('会话列表里的未读边路任务也带父会话 id，不进最近会话列表', () => {
    expect(trayMenuSessions({
      sessionEntities: [
        ['11', {
          id: '11',
          title: '边路会话',
          sessionType: 'SIDE_TASK',
          parentSessionId: '5',
          phase: 'COMPLETED',
          unread: true,
          updatedAt: '2026-12-03T00:00:00Z',
        }],
      ],
      sideTaskCache: [],
      activeSessionId: null,
    })).toEqual([{ id: '11', title: '边路会话', unread: true, parentSessionId: '5' }])
  })
})

describe('recentTraySessions', () => {
  it('按更新时间取最近的主会话', () => {
    expect(recentTraySessions([
      ['1', { id: '1', title: '旧的', updatedAt: '2026-12-01T00:00:00Z' }],
      ['2', { id: '2', title: '新的', updatedAt: '2026-12-03T00:00:00Z', sessionType: 'NORMAL' }],
      ['3', { id: '3', title: '边路', updatedAt: '2026-12-04T00:00:00Z', sessionType: 'SIDE_TASK' }],
      ['4', { id: '4', title: '归档', updatedAt: '2026-12-05T00:00:00Z', status: 'ARCHIVED' }],
    ])).toEqual([
      { id: '2', title: '新的' },
      { id: '1', title: '旧的' },
    ])
  })
})