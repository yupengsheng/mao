import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { ref, nextTick } from 'vue'
import { runIndicatorStatus, shouldShowRunIndicator } from '../components/chat/runIndicator'

const authState = vi.hoisted(() => ({ token: 'test-token' as string | null }))
const refreshMock = vi.hoisted(() => ({
  refreshAccessToken: vi.fn(async () => 'refreshed-token'),
}))

vi.mock('../utils/auth-storage', () => ({
  getToken: () => authState.token,
}))
// 换票：默认把新 token 写回 auth-storage（真实 setTokens 的行为），供重连带上新凭据
vi.mock('../utils/token-refresh', () => ({
  refreshAccessToken: refreshMock.refreshAccessToken,
}))
vi.mock('../api', () => ({
  api: {
    get: vi.fn().mockResolvedValue({ data: [] }),
    post: vi.fn(),
    put: vi.fn(),
    patch: vi.fn(),
    delete: vi.fn(),
  },
  // inbox store 通过命名导出调用；这里给稳定空实现，避免 onopen 未读数重拉抛 TypeError
  fetchInboxUnreadCount: vi.fn().mockResolvedValue({ unreadCount: 0 }),
  fetchInboxList: vi.fn().mockResolvedValue({ records: [], total: 0, page: 1, size: 20 }),
  markInboxItemRead: vi.fn(),
  markInboxAllRead: vi.fn(),
  removeInboxItem: vi.fn(),
  getInboxPreference: vi.fn().mockResolvedValue({
    taskCompletedEnabled: true,
    questionPendingEnabled: true,
    approvalPendingEnabled: true,
    subagentDoneEnabled: false,
    budgetWarnEnabled: true,
    openApiCallFailedEnabled: false,
    systemNotifyEnabled: true,
  }),
  saveInboxPreference: vi.fn(),
}))
vi.mock('../utils/localSkills', () => ({ collectLocalUnsyncedSkills: vi.fn(async () => []) }))
vi.mock('../utils/agentsMd', () => ({ collectAgentsMdContent: vi.fn(async () => undefined) }))

const sockets: FakeWebSocket[] = []

class FakeWebSocket {
  static readonly CONNECTING = 0
  static readonly OPEN = 1
  static readonly CLOSING = 2
  static readonly CLOSED = 3
  readyState = FakeWebSocket.CONNECTING
  onopen: (() => void) | null = null
  onmessage: ((e: { target: unknown; data: string }) => void) | null = null
  onclose: ((e: { target: unknown; code?: number; reason?: string }) => void) | null = null
  onerror: (() => void) | null = null
  readonly sent: Array<Record<string, unknown>> = []
  readonly url: string
  /** 收到服务端 connected 鉴权确认帧（测试默认自动回，模拟正常服务端） */
  autoAck = true

  constructor(url: string) {
    this.url = url
    sockets.push(this)
  }

  open() {
    this.readyState = FakeWebSocket.OPEN
    this.onopen?.()
    if (this.autoAck) this.message({ type: 'connected', data: { userId: 7 } })
  }

  message(payload: Record<string, unknown>) {
    this.onmessage?.({ target: this, data: JSON.stringify(payload) })
  }

  send(data: string) {
    this.sent.push(JSON.parse(data))
  }

  close(code?: number, reason?: string) {
    this.readyState = FakeWebSocket.CLOSED
    this.onclose?.({ target: this, code, reason })
  }
}

;(globalThis as any).WebSocket = FakeWebSocket

/** 造一个可被本地解析的 JWT（只关心载荷与时序，签名是占位）。 */
function makeJwt(claims: Record<string, unknown>): string {
  const encode = (value: Record<string, unknown>) =>
    btoa(JSON.stringify(value)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
  return `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode(claims)}.sig`
}

// useStreamWS 通过 window 广播 side_session_created / side_session_rejected；
// 测试跑在 node 环境，用一个最小 EventTarget 替身顶上。
class WindowEventTarget extends EventTarget {}
const windowStub = new WindowEventTarget()
Object.defineProperty(globalThis, 'window', {
  value: windowStub, writable: true, configurable: true,
})

const { useStreamWS } = await import('./useStreamWS')
const { useSessionStore } = await import('../stores/session')
const { useBrowserLiveStore } = await import('../stores/browserLive')
const { useChat } = await import('./useChat')
const { api } = await import('../api')

type ChatMessageLike = { id: string; role: 'user' | 'assistant' | 'system'; content: string; createdAt: string; images?: string[] }

beforeEach(() => {
  setActivePinia(createPinia())
  vi.useFakeTimers()
  useStreamWS().disconnect()
  sockets.length = 0
  // 默认凭据是非 JWT 的不透明 token（不可判过期），换票实现回写新 token —— 与真实 setTokens 同口径
  authState.token = 'test-token'
  refreshMock.refreshAccessToken.mockReset()
  refreshMock.refreshAccessToken.mockImplementation(async () => {
    authState.token = 'refreshed-token'
    return 'refreshed-token'
  })
})

afterEach(() => {
  useStreamWS().disconnect()
  sockets.length = 0
  vi.useRealTimers()
})

describe('useStreamWS round progress text', () => {
  it('连续工具轮重复播报同一句进度时只保留一段', async () => {
    const { connect, subscribe } = useStreamWS()
    const pending = connect()
    sockets[0].open()
    await pending
    await subscribe('9')

    const emit = (payload: Record<string, unknown>) => {
      sockets[0].message(payload)
    }
    const text = '推送成功了。验证远端分支并恢复配置。'
    emit({ type: 'round_start', sessionId: 9, data: { executionId: 'exec-1', round: 1 } })
    emit({ type: 'content_delta', sessionId: 9, data: { executionId: 'exec-1', delta: text } })
    emit({ type: 'tool_call_start', sessionId: 9, data: { executionId: 'exec-1', tool_call_id: 'call-1', tool_name: 'shell', arguments: '{}' } })
    emit({ type: 'round_end', sessionId: 9, data: { executionId: 'exec-1', round: 1 } })
    emit({ type: 'round_start', sessionId: 9, data: { executionId: 'exec-1', round: 2 } })
    emit({ type: 'content_delta', sessionId: 9, data: { executionId: 'exec-1', delta: text } })
    emit({ type: 'tool_call_start', sessionId: 9, data: { executionId: 'exec-1', tool_call_id: 'call-2', tool_name: 'shell', arguments: '{}' } })
    emit({ type: 'round_end', sessionId: 9, data: { executionId: 'exec-1', round: 2 } })
    // 第三轮开始时才知道第二轮与第一轮完全相同，此时回收第二段文本。
    emit({ type: 'round_start', sessionId: 9, data: { executionId: 'exec-1', round: 3 } })

    const assistant = useSessionStore().getMessages('9')?.find(message => message.role === 'assistant')
    expect(assistant?.content).toBe(text)
    expect(assistant?.segments?.filter(segment => segment.type === 'text')).toHaveLength(1)
  })
})

describe('useStreamWS browser-live 上行', () => {
  it('Web 端把协作输入和画质控制送入已认证 WS', async () => {
    const { connect } = useStreamWS()
    const pending = connect()
    sockets[0].open()
    await pending

    const browserLive = useBrowserLiveStore()
    browserLive.inputBrowser(42, {
      targetId: 'target-1',
      events: [{ type: 'insertText', text: 'hello' }],
    })
    browserLive.sendQuality({ quality: 3, fps: 12 }, 42)

    expect(sockets[0].sent.filter(message => message.type === 'browser_live_input')).toEqual([
      {
        type: 'browser_live_input',
        sessionId: 42,
        data: { targetId: 'target-1', events: [{ type: 'insertText', text: 'hello' }] },
      },
    ])
    expect(sockets[0].sent.filter(message => message.type === 'browser_live_quality')).toEqual([
      {
        type: 'browser_live_quality',
        sessionId: 42,
        data: { quality: 3, fps: 12 },
      },
    ])
  })
})

describe('useStreamWS reconnect', () => {
  it('token 已过期时先换票再建连，不拿过期凭据去握手（重连死循环回归）', async () => {
    authState.token = makeJwt({ exp: Math.floor(Date.now() / 1000) - 60 })
    const { connect, connected } = useStreamWS()
    const pending = connect()
    // 换票是异步的：socket 在若干次微任务之后才建出来
    for (let i = 0; i < 10 && sockets.length === 0; i++) await Promise.resolve()
    expect(refreshMock.refreshAccessToken).toHaveBeenCalledTimes(1)
    expect(sockets).toHaveLength(1)

    sockets[0].open()
    await pending
    expect(connected.value).toBe(true)
    expect(sockets[0].sent[0]).toMatchObject({ type: 'auth', token: 'refreshed-token' })
  })

  it('换票期间登出（disconnect）不再建连', async () => {
    authState.token = makeJwt({ exp: Math.floor(Date.now() / 1000) - 60 })
    let release: (token: string) => void = () => {}
    refreshMock.refreshAccessToken.mockImplementation(
      () => new Promise<string>((resolve) => { release = resolve })
    )
    const { connect } = useStreamWS()
    const pending = connect()
    useStreamWS().disconnect()
    release('refreshed-token')

    await expect(pending).rejects.toThrow(/cancelled/)
    expect(sockets).toHaveLength(0)
  })

  it('服务端 1003 拒绝鉴权时补一次换票，退避后的重连带新 token', async () => {
    const { connect, connected, reconnectFailed } = useStreamWS()
    const first = connect()
    sockets[0].open()
    await first
    refreshMock.refreshAccessToken.mockClear()

    sockets[0].close(1003, 'Missing or invalid token')
    expect(refreshMock.refreshAccessToken).toHaveBeenCalledTimes(1)
    expect(connected.value).toBe(false)
    expect(reconnectFailed.value).toBe(true)

    await vi.advanceTimersByTimeAsync(1000)
    expect(sockets).toHaveLength(2)
    sockets[1].open()
    await expect(connect()).resolves.toBeUndefined()
    expect(sockets[1].sent[0]).toMatchObject({ type: 'auth', token: 'refreshed-token' })
  })

  it('重连握手失败会结束在途 connect Promise，后续连通可重新发送', async () => {
    const { connect } = useStreamWS()
    const first = connect()
    sockets[0].open()
    await first

    sockets[0].close()
    await vi.advanceTimersByTimeAsync(1000)
    expect(sockets).toHaveLength(2)

    const pendingSend = connect()
    sockets[1].close()
    await expect(pendingSend).rejects.toThrow('WebSocket connection closed')

    await vi.advanceTimersByTimeAsync(2000)
    expect(sockets).toHaveLength(3)
    sockets[2].open()
    await expect(connect()).resolves.toBeUndefined()
  })

  it('服务端未回 connected 确认帧前不置已连接，也不发送 subscribe', async () => {
    const { connect, subscribe, connected } = useStreamWS()
    const pending = connect()
    sockets[0].autoAck = false
    sockets[0].open()

    expect(connected.value).toBe(false)
    expect(sockets[0].sent.map(m => m.type)).toEqual(['auth'])

    // 业务帧必须等鉴权确认：subscribe 在 ack 前不得落到 socket 上
    const sub = subscribe('501')
    expect(sockets[0].sent.map(m => m.type)).toEqual(['auth'])

    sockets[0].message({ type: 'connected', data: { userId: 7 } })
    await pending
    await sub

    expect(connected.value).toBe(true)
    expect(sockets[0].sent.map(m => m.type)).toContain('subscribe')
  })

  it('心跳判死后 onclose 迟迟不触发（半开连接）时，兜底定时器强制重连', async () => {
    const { connect, connected } = useStreamWS()
    const first = connect()
    sockets[0].open()
    await first
    expect(connected.value).toBe(true)

    // 模拟半开连接：close() 后 onclose 永远不触发
    sockets[0].close = () => {}
    // 心跳每 5s 一次，超过 30s 静默后判死并 close()
    await vi.advanceTimersByTimeAsync(35_000)
    expect(connected.value).toBe(true) // onclose 未触发，尚未走重连

    await vi.advanceTimersByTimeAsync(3_000) // 兜底：强制按断开处理
    expect(connected.value).toBe(false)
    await vi.advanceTimersByTimeAsync(1_000) // scheduleReconnect 首轮延迟
    expect(sockets).toHaveLength(2)

    sockets[1].open()
    await expect(connect()).resolves.toBeUndefined()
    expect(connected.value).toBe(true)
  })
})

describe('useStreamWS user_message_saved', () => {
  it('side_user_ 前缀的边路任务乐观消息只替换 ID，不追加重复回显', async () => {
    const { connect, subscribe } = useStreamWS()
    const pending = connect()
    sockets[0].open()
    await pending
    await subscribe('501')

    const sessionStore = useSessionStore()
    sessionStore.addUserMessage('501', {
      id: 'side_user_1786850982000',
      role: 'user',
      content: '/var/log/btmp1 看下这个文件是什么文件',
      createdAt: '2026-09-20 19:21:12',
    } satisfies ChatMessageLike)

    sockets[0].onmessage?.({
      target: sockets[0],
      data: JSON.stringify({
        type: 'user_message_saved',
        sessionId: 501,
        data: { content: '/var/log/btmp1 看下这个文件是什么文件', messageId: 77 },
      }),
    })

    const msgs = (sessionStore.getMessages('501') ?? []) as ChatMessageLike[]
    expect(msgs.filter(m => m.role === 'user')).toHaveLength(1)
    expect(msgs[0].id).toBe('77')
  })

  it('msg_ 前缀的主会话乐观消息同样只替换 ID，不追加重复回显', async () => {
    const { connect, subscribe } = useStreamWS()
    const pending = connect()
    sockets[0].open()
    await pending
    await subscribe('9')

    const sessionStore = useSessionStore()
    sessionStore.addUserMessage('9', {
      id: 'msg_1786850982000_user',
      role: 'user',
      content: '你好',
      createdAt: '2026-09-20 19:21:12',
    })

    sockets[0].onmessage?.({
      target: sockets[0],
      data: JSON.stringify({
        type: 'user_message_saved',
        sessionId: 9,
        data: { content: '你好', messageId: 88 },
      }),
    })

    const msgs = (sessionStore.getMessages('9') ?? []) as ChatMessageLike[]
    expect(msgs.filter(m => m.role === 'user')).toHaveLength(1)
    expect(msgs[0].id).toBe('88')
  })

  it('纯图片乐观消息不会把带文字的远端消息吞掉', async () => {
    const { connect, subscribe } = useStreamWS()
    const pending = connect()
    sockets[0].open()
    await pending
    await subscribe('9')

    const sessionStore = useSessionStore()
    sessionStore.addUserMessage('9', {
      id: 'msg_1786850982000_user',
      role: 'user',
      content: '',
      createdAt: '2026-09-20 19:21:12',
      images: ['blob:local'],
    })

    sockets[0].onmessage?.({
      target: sockets[0],
      data: JSON.stringify({
        type: 'user_message_saved',
        sessionId: 9,
        data: { content: '另一端发来的文字', messageId: 99 },
      }),
    })

    const msgs = (sessionStore.getMessages('9') ?? []) as ChatMessageLike[]
    const users = msgs.filter(m => m.role === 'user')
    expect(users).toHaveLength(2)
    expect(users[0].id).toBe('msg_1786850982000_user')
    expect(users[1].content).toBe('另一端发来的文字')
    expect(users[1].id).toBe('99')
  })

  it('边路任务的用户消息写回根主会话副标题，不另建主会话', async () => {
    const { connect, subscribe } = useStreamWS()
    const pending = connect()
    sockets[0].open()
    await pending
    await subscribe('1')

    const sessionStore = useSessionStore()
    sessionStore.updateSession('1', { id: '1', title: '大数据血缘系统', executionMode: 'CLOUD', lastUserText: '补齐 需要我提供什么信息吗？' })
    sessionStore.setSideTasks('1', [{ id: 501, title: '发布', phase: 'COMPLETED' }])

    sockets[0].onmessage?.({
      target: sockets[0],
      data: JSON.stringify({
        type: 'user_message_saved',
        sessionId: 501,
        data: { content: '发布', messageId: 77 },
      }),
    })

    expect(sessionStore.getSessionEntity('1')?.lastUserText).toBe('发布')
    expect(sessionStore.getSessionEntity('501')).toBeUndefined()

    sockets[0].onmessage?.({
      target: sockets[0],
      data: JSON.stringify({
        type: 'queue_message_consumed',
        sessionId: 501,
        data: { content: '接着发', messageId: 78 },
      }),
    })
    expect(sessionStore.getSessionEntity('1')?.lastUserText).toBe('接着发')
    expect(sessionStore.getSessionEntity('501')).toBeUndefined()
  })

  it('连续两组提问按到达顺序保留，后到的不清空先到的', async () => {
    const { connect, subscribe } = useStreamWS()
    const pending = connect()
    sockets[0].open()
    await pending
    await subscribe('9')

    const sessionStore = useSessionStore()
    const push = (requestId: string) => {
      sockets[0].onmessage?.({
        target: sockets[0],
        data: JSON.stringify({
          type: 'ask_user_questions',
          sessionId: 9,
          data: { requestId, questions: [{ id: requestId, prompt: requestId }] },
        }),
      })
    }
    push('first')
    push('second')

    const queued = sessionStore.sessionPendingQuestions.get('9') ?? []
    expect(queued.map(q => q.requestId)).toEqual(['first', 'second'])
  })
})

describe('useStreamWS recovered execution waits', () => {
  async function setupSession() {
    const { connect, subscribe } = useStreamWS()
    const pending = connect()
    sockets[0].open()
    await pending
    await subscribe('9')
    const sessionStore = useSessionStore()
    sessionStore.updateSession('9', { executionMode: 'CLOUD', phase: 'WAITING_APPROVAL', running: true })
    return sessionStore
  }

  function pushRecoveredWait() {
    sockets[0].message({
      type: 'execution_wait_recovered',
      sessionId: 9,
      data: {
        requestId: 'wait-1',
        requestType: 'APPROVAL',
        summary: JSON.stringify({ toolName: 'shell', target: 'npm test' }),
        expiresAt: '2026-11-05 12:15:00',
        recovered: true,
        actionable: false,
      },
    })
  }

  it('stores only the read-only projection and keeps it while waiting for approval', async () => {
    const sessionStore = await setupSession()
    pushRecoveredWait()

    expect(sessionStore.getSessionEntity('9')?.pendingWait).toEqual({
      kind: 'APPROVAL',
      requestId: 'wait-1',
      summary: JSON.stringify({ toolName: 'shell', target: 'npm test' }),
      expiresAt: '2026-11-05 12:15:00',
      recovered: true,
      actionable: false,
    })

    sockets[0].message({ type: 'session_status', sessionId: 9, data: { phase: 'WAITING_APPROVAL', executionId: 'run-1' } })
    expect(sessionStore.getSessionEntity('9')?.pendingWait?.requestId).toBe('wait-1')
  })

  it('drops the stale recovered notice when execution starts again', async () => {
    const sessionStore = await setupSession()
    pushRecoveredWait()

    sockets[0].message({ type: 'session_status', sessionId: 9, data: { phase: 'RUNNING', executionId: 'run-1' } })
    expect(sessionStore.getSessionEntity('9')?.pendingWait).toBeNull()
  })

  it('drops the stale recovered notice on a terminal phase', async () => {
    const sessionStore = await setupSession()
    pushRecoveredWait()

    sockets[0].message({ type: 'session_status', sessionId: 9, data: { phase: 'FAILED', executionId: 'run-1' } })
    expect(sessionStore.getSessionEntity('9')?.pendingWait).toBeNull()
  })
})

describe('useStreamWS side session creation', () => {
  it('createSideSession 带切点时才下发 forkFromMessageId', async () => {
    const { connect, createSideSession } = useStreamWS()
    const pending = connect()
    sockets[0].open()
    await pending

    await createSideSession('11', '继续深挖', 'fork', 3, undefined, undefined, [], 'READ_ONRITE' as string, 77)
    await createSideSession('11', '全量分叉', 'fork')

    const sideSends = sockets[0].sent.filter(m => m.type === 'create_side_session')
    expect(sideSends).toHaveLength(2)
    expect((sideSends[0].data as Record<string, unknown>).forkFromMessageId).toBe(77)
    expect((sideSends[1].data as Record<string, unknown>).forkFromMessageId).toBeUndefined()
  })

  it('创建被拒时抛 side_session_rejected 事件，且不把父会话标成 FAILED', async () => {
    const { connect, subscribe } = useStreamWS()
    const pending = connect()
    sockets[0].open()
    await pending
    await subscribe('11')

    const sessionStore = useSessionStore()
    sessionStore.updateSessionPhase('11', 'RUNNING')
    const events: CustomEvent[] = []
    const listener = (e: Event) => events.push(e as CustomEvent)
    window.addEventListener('side_session_rejected', listener)

    sockets[0].onmessage?.({
      target: sockets[0],
      data: JSON.stringify({
        type: 'error',
        sessionId: 11,
        data: { message: '分叉来源消息不存在或已被删除，请刷新后重试', code: 'side_session_rejected' },
      }),
    })
    window.removeEventListener('side_session_rejected', listener)

    expect(events).toHaveLength(1)
    expect(events[0].detail).toEqual({
      message: '分叉来源消息不存在或已被删除，请刷新后重试',
      parentSessionId: '11',
    })
    expect(sessionStore.getSessionPhase('11')).toBe('RUNNING')
  })

  it('普通 error 仍会走 FAILED 收敛路径', async () => {
    const { connect, subscribe } = useStreamWS()
    const pending = connect()
    sockets[0].open()
    await pending
    await subscribe('11')

    const sessionStore = useSessionStore()
    const events: Event[] = []
    const listener = (e: Event) => events.push(e)
    window.addEventListener('side_session_rejected', listener)

    sockets[0].onmessage?.({
      target: sockets[0],
      data: JSON.stringify({ type: 'error', sessionId: 11, data: { message: 'boom' } }),
    })
    window.removeEventListener('side_session_rejected', listener)

    expect(events).toHaveLength(0)
    expect(sessionStore.getSessionPhase('11')).toBe('FAILED')
  })
})

describe('useStreamWS budget blocked (0.0.355 P3)', () => {
  it('code=budget_exceeded 的 error 帧：派发 budget_blocked（带当前 sessionId），相位仍翻 FAILED', async () => {
    const { connect, subscribe } = useStreamWS()
    const pending = connect()
    sockets[0].open()
    await pending
    await subscribe('11')

    const sessionStore = useSessionStore()
    sessionStore.updateSessionPhase('11', 'RUNNING')
    sessionStore.setActiveSession('11')
    const events: CustomEvent[] = []
    const listener = (e: Event) => events.push(e as CustomEvent)
    window.addEventListener('budget_blocked', listener)

    sockets[0].onmessage?.({
      target: sockets[0],
      data: JSON.stringify({
        type: 'error',
        sessionId: 11,
        data: { message: '本月全局预算已超限：当期消耗 12 / 上限 10（成本 口径），新任务已被拒绝。请调整预算或联系管理员', code: 'budget_exceeded' },
      }),
    })
    window.removeEventListener('budget_blocked', listener)

    expect(events).toHaveLength(1)
    expect(events[0].detail).toEqual({ sessionId: '11' })
    // 错误态与相位语义不变：横幅照常展示（文案已含消耗/上限），只多一个跳转信号
    expect(sessionStore.activeExecutionError).toContain('本月全局预算已超限')
    expect(sessionStore.getSessionPhase('11')).toBe('FAILED')
  })

  it('普通 error 不派发 budget_blocked（回归：P3 不新增噪声事件）', async () => {
    const { connect, subscribe } = useStreamWS()
    const pending = connect()
    sockets[0].open()
    await pending
    await subscribe('11')

    const events: Event[] = []
    const listener = (e: Event) => events.push(e)
    window.addEventListener('budget_blocked', listener)

    sockets[0].onmessage?.({
      target: sockets[0],
      data: JSON.stringify({ type: 'error', sessionId: 11, data: { message: 'boom' } }),
    })
    window.removeEventListener('budget_blocked', listener)

    expect(events).toHaveLength(0)
  })
})

describe('useStreamWS inbox_updated', () => {
  it('权威未读数写入 inbox store，非 Electron 不触发系统通知', async () => {
    const { useStreamWS } = (await import('./useStreamWS')) as any
    const { connect } = useStreamWS()
    const pending = connect()
    sockets[0].open()
    await pending

    const { useInboxStore } = await import('../stores/inbox')
    const inboxStore = useInboxStore()
    inboxStore.setUnreadCount(99)

    sockets[0].onmessage?.({
      target: sockets[0],
      data: JSON.stringify({ type: 'inbox_updated', sessionId: null, data: { unreadCount: 3 } }),
    })

    expect(inboxStore.unreadCount).toBe(3)
  })

  it('onopen 重拉未读数（不进 focusLoaded 分支：未加载聚焦列表时也要更新）', async () => {
    const { useStreamWS } = (await import('./useStreamWS')) as any
    const { connect } = useStreamWS()
    const first = connect()
    sockets[0].open()
    await first

    const { useInboxStore } = await import('../stores/inbox')
    const inboxStore = useInboxStore()
    const spy = vi.spyOn(inboxStore, 'fetchUnreadCount')
    const { useSessionStore } = await import('../stores/session')
    // focusLoaded 保持 false：未读数重拉仍须发生
    expect(useSessionStore().focusLoaded).toBe(false)

    // 断线重连后第二次 onopen
    sockets[0].close()
    await vi.advanceTimersByTimeAsync(1000)
    const second = useStreamWS().connect()
    sockets[1].open()
    await second

    expect(spy).toHaveBeenCalled()
  })
})

describe('useStreamWS 跨端重试后错误横幅清除（executionError 不残留到刷新）', () => {
  it('error 帧设横幅后，其他端重试触发的 session_status RUNNING/COMPLETED 清除横幅', async () => {
    const { connect, subscribe } = useStreamWS()
    const pending = connect()
    sockets[0].open()
    await pending
    await subscribe('11')

    const sessionStore = useSessionStore()
    sessionStore.updateSessionPhase('11', 'RUNNING')
    sessionStore.setActiveSession('11')

    // 本地执行端未连接：落库前拒绝只回 error 帧（无终态相位帧），横幅落进 store
    sockets[0].onmessage?.({
      target: sockets[0],
      data: JSON.stringify({
        type: 'error',
        sessionId: 11,
        data: { message: '本地执行端未连接，请确保桌面客户端正在运行' },
      }),
    })
    expect(sessionStore.activeExecutionError).toBe('本地执行端未连接，请确保桌面客户端正在运行')

    // 手机端重试成功：桌面端只收到相位帧（本端发送入口的 clearExecutionError 不会跑），
    // 新一轮执行启动必须同步清掉上一轮横幅，成功终态后仍为空
    sockets[0].onmessage?.({
      target: sockets[0],
      data: JSON.stringify({
        type: 'session_status',
        sessionId: 11,
        data: { phase: 'RUNNING', executionId: 'exec-retry' },
      }),
    })
    expect(sessionStore.activeExecutionError).toBeNull()

    sockets[0].onmessage?.({
      target: sockets[0],
      data: JSON.stringify({
        type: 'session_status',
        sessionId: 11,
        data: { phase: 'COMPLETED', executionId: 'exec-retry' },
      }),
    })
    expect(sessionStore.activeExecutionError).toBeNull()
  })

  it('执行中失败的终态 FAILED 帧不清横幅（error 帧先行设置，终态帧不能抹掉错误）', async () => {
    const { connect, subscribe } = useStreamWS()
    const pending = connect()
    sockets[0].open()
    await pending
    await subscribe('11')

    const sessionStore = useSessionStore()
    sessionStore.updateSessionPhase('11', 'RUNNING')
    sessionStore.setActiveSession('11')

    sockets[0].onmessage?.({
      target: sockets[0],
      data: JSON.stringify({ type: 'error', sessionId: 11, data: { message: 'boom' } }),
    })
    expect(sessionStore.activeExecutionError).toBe('boom')

    // 与「error 帧置 FAILED 后的终态重拉」同序：finishFailedSession 随后补发终态帧
    sockets[0].onmessage?.({
      target: sockets[0],
      data: JSON.stringify({
        type: 'session_status',
        sessionId: 11,
        data: { phase: 'FAILED', executionId: 'e1' },
      }),
    })
    expect(sessionStore.activeExecutionError).toBe('boom')
  })

  it('断线补齐：session_snapshot 带回非 FAILED 相位时同样清除残留横幅', async () => {
    const { connect, subscribe } = useStreamWS()
    const pending = connect()
    sockets[0].open()
    await pending
    await subscribe('11')

    const sessionStore = useSessionStore()
    sessionStore.updateSessionPhase('11', 'RUNNING')
    sessionStore.setActiveSession('11')

    sockets[0].onmessage?.({
      target: sockets[0],
      data: JSON.stringify({ type: 'error', sessionId: 11, data: { message: 'boom' } }),
    })
    expect(sessionStore.activeExecutionError).toBe('boom')

    // 断线期间其他端已重试成功：重连订阅快照带回的唯一相位就是 COMPLETED
    sockets[0].onmessage?.({
      target: sockets[0],
      data: JSON.stringify({
        type: 'session_snapshot',
        sessionId: 11,
        data: { phase: 'COMPLETED', executionId: 'exec-retry' },
      }),
    })
    expect(sessionStore.activeExecutionError).toBeNull()
  })
})

describe('useStreamWS session_already_running（拒绝帧不得被 stale 过滤吞掉）', () => {
  it('占用方运行中本端发送被拒时，pendingCallbacks.reject 必须被调用', async () => {
    const { connect, subscribe, setActiveExecution, pendingCallbacks } = useStreamWS()
    const connecting = connect()
    sockets[0].open()
    await connecting
    await subscribe('42')
    // useChat.sendMessage 的真实时序：发送前登记本端新 eventId
    setActiveExecution('42', 'evt-new-1')
    const reject = vi.fn()
    pendingCallbacks.set('42', { resolve: vi.fn(), reject })

    // 后端 sendSessionAlreadyRunning：data.executionId 总是携带占用方的 executionId，
    // 永远不等于本端刚登记的 active id——若按 stale 过滤会把拒绝帧吞掉，发送假成功
    sockets[0].onmessage?.({
      target: sockets[0],
      data: JSON.stringify({
        type: 'session_already_running',
        sessionId: 42,
        data: {
          code: 'session_already_running',
          message: '该任务仍在运行，请先停止当前执行后再继续',
          executionId: 'exec-remote-1',
        },
      }),
    })

    expect(reject).toHaveBeenCalledTimes(1)
    expect(reject.mock.calls[0]?.[0]).toBeInstanceOf(Error)
  })
})

describe('useStreamWS 崩溃恢复 executionId 重绑（恢复帧不得被 stale 过滤吞掉）', () => {
  const frame = (type: string, data: Record<string, unknown>) =>
    sockets[0].onmessage?.({
      target: sockets[0],
      data: JSON.stringify({ type, sessionId: 42, data }),
    })

  it('session_snapshot 带恢复执行的新 executionId 后，流式帧正常进入 store', async () => {
    const { connect, setActiveExecution } = useStreamWS()
    const store = useSessionStore()
    const connecting = connect()
    sockets[0].open()
    await connecting
    // 后端重启前：前端登记的是旧执行的 executionId
    setActiveExecution('42', 'exec-before-restart')
    const shown = () => store.getMessages('42').map((m) => String(m.content)).join('')

    // 崩溃恢复换了新 executionId：重绑前到达的帧仍按陈旧帧丢弃
    frame('content_delta', { delta: '[恢复前帧]', executionId: 'exec-recovered' })
    expect(shown()).not.toContain('[恢复前帧]')

    // 重连 subscribe 的校准快照带上新 executionId → 重绑
    frame('session_snapshot', { phase: 'RUNNING', executionId: 'exec-recovered' })

    // 重绑后恢复执行的流式帧不再被丢弃
    frame('content_delta', { delta: '[恢复执行增量]', executionId: 'exec-recovered' })
    expect(shown()).toContain('[恢复执行增量]')

    // 旧执行的迟到帧仍按陈旧帧丢弃
    frame('content_delta', { delta: '[旧执行迟到帧]', executionId: 'exec-before-restart' })
    expect(shown()).not.toContain('[旧执行迟到帧]')
  })

  it('恢复启动晚于重连时，session_status RUNNING 带新 executionId 同样完成重绑', async () => {
    const { connect, setActiveExecution } = useStreamWS()
    const store = useSessionStore()
    const connecting = connect()
    sockets[0].open()
    await connecting
    setActiveExecution('42', 'exec-before-restart')

    frame('session_status', { phase: 'RUNNING', executionId: 'exec-recovered' })
    frame('content_delta', { delta: '[恢复执行增量2]', executionId: 'exec-recovered' })

    expect(store.getMessages('42').map((m) => String(m.content)).join('')).toContain('[恢复执行增量2]')
  })

  it('COMPLETED 终态在 message_end 丢失时收回流式注册，新执行不得复用旧气泡', async () => {
    const { connect } = useStreamWS()
    const store = useSessionStore()
    store.setMessages('42', [{
      id: 'u1', role: 'user', content: '上一轮', createdAt: '2026-12-01 10:00:00',
    }])
    const previous = store.ensureStreamingAssistantMessage('42')
    store.appendDelta('42', '上一轮内容')

    const connecting = connect()
    sockets[0].open()
    await connecting
    frame('session_status', { phase: 'RUNNING', executionId: 'exec-1' })
    // 模拟 message_end 丢失，只收到终态相位。
    frame('session_status', { phase: 'COMPLETED', executionId: 'exec-1' })

    expect(store.streamingAssistantMessageIds.has('42')).toBe(false)
    vi.advanceTimersByTime(2)
    const next = store.ensureStreamingAssistantMessage('42')
    expect(next.id).not.toBe(previous.id)
  })
})

describe('useStreamWS 订阅快照终态结算', () => {
  it.each(['COMPLETED', 'FAILED', 'CANCELLED', 'IDLE'] as const)('%s 快照唤醒真实 Promise 并且只结算一次', async (phase) => {
    const stream = useStreamWS()
    const connecting = stream.connect()
    sockets[0].open()
    await connecting
    const { awaitExecutionSettled } = await import('./chatSessionActions')
    const completed = vi.fn()
    const waiting = awaitExecutionSettled('42').then(completed)
    const otherResolve = vi.fn()
    stream.pendingCallbacks.set('43', { resolve: otherResolve, reject: vi.fn() })
    const store = useSessionStore()
    store.updateSessionPhase('42', 'RUNNING')
    store.setStreaming('42', true)
    store.setThinking('42', true)

    sockets[0].message({ type: 'session_snapshot', sessionId: 42, data: { phase } })
    await Promise.resolve()
    expect(completed).toHaveBeenCalledOnce()
    await waiting
    expect(stream.pendingCallbacks.has('42')).toBe(false)
    expect(store.getSessionPhase('42')).toBe(phase)
    expect(otherResolve).not.toHaveBeenCalled()
    expect(stream.pendingCallbacks.has('43')).toBe(true)

    sockets[0].message({ type: 'session_snapshot', sessionId: 42, data: { phase } })
    expect(completed).toHaveBeenCalledOnce()
  })

  it('活动快照不提前唤醒等待者', async () => {
    const stream = useStreamWS()
    const connecting = stream.connect()
    sockets[0].open()
    await connecting
    const resolve = vi.fn()
    stream.pendingCallbacks.set('42', { resolve, reject: vi.fn() })
    sockets[0].message({ type: 'session_snapshot', sessionId: 42, data: { phase: 'RUNNING' } })
    expect(resolve).not.toHaveBeenCalled()
    expect(stream.pendingCallbacks.has('42')).toBe(true)
  })

  it('恢复期间唯一终态来自快照时，即使 watcher 被抑制也能解开输入锁', async () => {
    const stream = useStreamWS()
    const store = useSessionStore()
    store.updateSession('42', { phase: 'RUNNING' })
    let finishHistory!: (value: unknown) => void
    const get = vi.mocked(api.get)
    const previousGet = get.getMockImplementation()!
    get.mockImplementation((url: string) => url === '/sessions/42/messages'
      ? new Promise(resolve => { finishHistory = resolve })
      : Promise.resolve({ data: [] }))
    const chat = useChat(ref('1'), ref('CLOUD'))
    try {
      const restoring = chat.restoreSession('42', 'CLOUD')
      expect(chat.sending.value).toBe(true)
      expect(chat.sendingSessionId.value).toBe('42')
      sockets[0].open()
      await stream.connect()
      await nextTick()
      // 历史加载尚未结束，phase watcher 在整个终态变化期间都被 switchingSession 抑制。
      expect(finishHistory).toBeTypeOf('function')
      expect(chat.switchingSession.value).toBe(true)
      sockets[0].message({ type: 'session_snapshot', sessionId: 42, data: { phase: 'COMPLETED' } })
      await nextTick()
      await Promise.resolve()
      expect(chat.sending.value).toBe(false)
      expect(chat.sendingSessionId.value).toBeNull()
      expect(stream.pendingCallbacks.has('42')).toBe(false)
      expect(chat.switchingSession.value).toBe(true)
      finishHistory({ data: { messages: [], hasMore: false } })
      await restoring
      expect(chat.switchingSession.value).toBe(false)
    } finally {
      get.mockImplementation(previousGet)
    }
  })
})

describe('useStreamWS 后台子代理完成通知（assistant_message_saved）', () => {
  const noticeFrame = (data: Record<string, unknown>) =>
    sockets[0].onmessage?.({
      target: sockets[0],
      data: JSON.stringify({ type: 'assistant_message_saved', sessionId: 9, data }),
    })

  const notice = {
    messageId: 901,
    content: '后台子代理（explorer）已完成：结论',
    metadata: JSON.stringify({
      backgroundSubagentCompletion: { childSessionId: 42, executionId: 7, status: 'COMPLETED', agentType: 'explorer' },
    }),
    childSessionId: 42,
    executionId: 7,
    status: 'COMPLETED',
    agentType: 'explorer',
  }

  it('完成通知实时插入消息列表（无需刷新即可看到卡片）', async () => {
    const { connect, subscribe } = useStreamWS()
    const pending = connect()
    sockets[0].open()
    await pending
    await subscribe('9')

    const store = useSessionStore()
    store.setMessages('9', [])
    noticeFrame(notice)

    const msgs = store.getMessages('9')
    expect(msgs).toHaveLength(1)
    expect(msgs[0].id).toBe('901')
    expect(msgs[0].content).toContain('后台子代理（explorer）已完成')
    // metadata 必须解析成对象，MessageBubble 的 backgroundSubagentCompletion 判定才成立
    expect(msgs[0].metadata?.backgroundSubagentCompletion).toMatchObject({
      childSessionId: 42,
      executionId: 7,
      status: 'COMPLETED',
    })
  })

  it('同一条通知重复到达不产生重复气泡（刷新后 REST 历史已在缓存时去重）', async () => {
    const { connect, subscribe } = useStreamWS()
    const pending = connect()
    sockets[0].open()
    await pending
    await subscribe('9')

    const store = useSessionStore()
    store.setMessages('9', [])
    noticeFrame(notice)
    noticeFrame(notice)

    expect(store.getMessages('9').filter(m => m.id === '901')).toHaveLength(1)
  })

  it('后台子代理唤醒主代理回复实时插入并保留 triggerSource 元数据与思考内容，带工具轮时触发刷新事件', async () => {
    const { connect, subscribe } = useStreamWS()
    const pending = connect()
    sockets[0].open()
    await pending
    await subscribe('9')

    const store = useSessionStore()
    store.setExecutionError('9', '旧错误')
    store.setMessages('9', [
      { id: 'u1', role: 'user', content: '不要发布', createdAt: '2026-12-18 14:39:00' } satisfies ChatMessageLike,
      { id: 'a1', role: 'assistant', content: '已收到。', createdAt: '2026-12-18 14:39:05' } satisfies ChatMessageLike,
    ])
    const events: CustomEvent[] = []
    const onSaved = (e: Event) => events.push(e as CustomEvent)
    window.addEventListener('mao:background-review-saved', onSaved)
    try {
      noticeFrame({
        messageId: 950,
        content: '发现一个需要确认的风险：是否允许进入下一阶段？',
        thinkingContent: '先比对了风险清单',
        hasToolRounds: true,
        metadata: {
          backgroundReviewRunId: 'run-wake-1',
          triggerSource: {
            type: 'subagent_result_wakeup',
            runId: 'run-wake-1',
            subagents: [
              { eventId: 12, executionId: 7, childSessionId: 42, name: '验收风险检查', outcome: 'COMPLETED' },
            ],
          },
        },
      })
      const msgs = store.getMessages('9')
      expect(msgs).toHaveLength(3)
      expect(msgs[2]).toMatchObject({
        id: '950',
        role: 'assistant',
        content: '发现一个需要确认的风险：是否允许进入下一阶段？',
        thinkingContent: '先比对了风险清单',
        metadata: {
          backgroundReviewRunId: 'run-wake-1',
          triggerSource: {
            type: 'subagent_result_wakeup',
            runId: 'run-wake-1',
            subagents: [{ eventId: 12, executionId: 7, childSessionId: 42, name: '验收风险检查', outcome: 'COMPLETED' }],
          },
        },
      })
      expect(store.sessionExecutionErrors.get('9')).toBeUndefined()
      expect(events).toHaveLength(1)
      expect(events[0].detail).toEqual({ sessionId: '9', messageId: '950', hasToolRounds: true })
    } finally {
      window.removeEventListener('mao:background-review-saved', onSaved)
    }
  })

  it('唤醒回复已有实时临时气泡时不重复插入，改为派发无 hasToolRounds 的接管事件并清错误', async () => {
    const { connect, subscribe } = useStreamWS()
    const pending = connect()
    sockets[0].open()
    await pending
    await subscribe('9')

    const store = useSessionStore()
    store.setExecutionError('9', '旧错误')
    store.setMessages('9', [
      { id: 'u1', role: 'user', content: '审查一下', createdAt: '2026-12-27 10:00:00' } satisfies ChatMessageLike,
    ])
    // 本端实时流已建出临时 assistant 气泡（streaming 登记命中），唤醒回复正显示在里面
    const live = store.ensureStreamingAssistantMessage('9')
    store.appendDelta('9', '发现一个风险，正在确认')

    const events: CustomEvent[] = []
    const onSaved = (e: Event) => events.push(e as CustomEvent)
    window.addEventListener('mao:background-review-saved', onSaved)
    try {
      noticeFrame({
        messageId: 951,
        content: '发现一个需要确认的风险：是否允许进入下一阶段？',
        // 故意不带 hasToolRounds：纯文本无工具轮的唤醒回复也必须走接管（旧门槛会早退）
        metadata: {
          backgroundReviewRunId: 'run-wake-live',
          triggerSource: {
            type: 'subagent_result_wakeup',
            runId: 'run-wake-live',
            subagents: [
              { eventId: 12, executionId: 7, childSessionId: 42, name: '验收风险检查', outcome: 'COMPLETED' },
            ],
          },
        },
      })

      // 不调 insertPersistedAssistantMessage：持久化消息不插入，避免与实时气泡并存重复
      expect(store.getMessages('9').some(m => String(m.id) === '951')).toBe(false)
      // 实时临时气泡仍是本地副本，等待面板 fetchMessages 用 REST 权威版本替换
      expect(store.getMessages('9').some(m => String(m.id) === live.id)).toBe(true)
      // 唤醒回复的执行错误横幅照常清除（无论是否走插入分支）
      expect(store.sessionExecutionErrors.get('9')).toBeUndefined()
      // 派发接管事件：detail 不带 hasToolRounds，ChatPanel/SideChatPanel 匹配会话后即 fetchMessages
      expect(events).toHaveLength(1)
      expect(events[0].detail).toEqual({ sessionId: '9', messageId: '951' })
      expect((events[0].detail as Record<string, unknown>).hasToolRounds).toBeUndefined()
    } finally {
      window.removeEventListener('mao:background-review-saved', onSaved)
    }
  })

  it('唤醒回复无实时气泡（IM/未订阅/断线补齐）时仍走原插入；无 hasToolRounds 不派发接管事件', async () => {
    const { connect, subscribe } = useStreamWS()
    const pending = connect()
    sockets[0].open()
    await pending
    await subscribe('9')

    const store = useSessionStore()
    // a1 是已持久化形态（非 msg_ 临时前缀、无 streaming/finished 登记）：无未接管实时气泡
    store.setMessages('9', [
      { id: 'u1', role: 'user', content: '审查一下', createdAt: '2026-12-27 10:00:00' } satisfies ChatMessageLike,
      { id: 'a1', role: 'assistant', content: '已收到。', createdAt: '2026-12-27 10:00:05' } satisfies ChatMessageLike,
    ])

    const events: CustomEvent[] = []
    const onSaved = (e: Event) => events.push(e as CustomEvent)
    window.addEventListener('mao:background-review-saved', onSaved)
    try {
      noticeFrame({
        messageId: 952,
        content: '唤醒回复（本端无实时气泡，直接插入持久化消息）',
        metadata: {
          backgroundReviewRunId: 'run-wake-no-live',
          triggerSource: {
            type: 'subagent_result_wakeup',
            runId: 'run-wake-no-live',
            subagents: [],
          },
        },
      })

      const msgs = store.getMessages('9')
      expect(msgs.some(m => String(m.id) === '952')).toBe(true)
      expect(msgs.find(m => String(m.id) === '952')?.content).toContain('直接插入')
      // 无实时气泡且无 hasToolRounds：插入即唯一副本，不派发接管拉取事件（保持原事件门槛）
      expect(events).toHaveLength(0)
    } finally {
      window.removeEventListener('mao:background-review-saved', onSaved)
    }
  })

  // 回归（用户截图反馈）：4 张后台子代理完成卡片出现在时间线最前面，提问被挤到回复下面。
  // 触发路径：用户先发出提问（会话跑起来），再打开/刷新这个会话的标签页（边路任务 Tab 最常见），
  // 本地缓存是空的，fetchMessages 还没回来；后端又把流式事件广播给该用户所有连接（不按
  // subscribe 过滤），delta 先建出本轮流式气泡，提问始终没进本地列表。此时按「插在流式气泡
  // 之前」的旧规则插入，list.length - 1 === 0，卡片全部落到提问之前；随后迟到的
  // user_message_saved 又按追加把提问排到回复下面，两头都错位。
  it('列表里只有流式气泡（提问未落地）时通知不落到最前面，提问回显后补插到提问之后', async () => {
    const { connect, subscribe } = useStreamWS()
    const pending = connect()
    sockets[0].open()
    await pending
    await subscribe('9')

    const store = useSessionStore()
    // 广播 delta 先建出本轮流式气泡，提问还没落地（useChat.runRestoreSession 明确记录了
    // 这个前提：不能跳过 fetchMessages，否则丢历史进度）
    const streaming = store.ensureStreamingAssistantMessage('9')
    store.appendDelta('9', '主线输出')

    noticeFrame({ ...notice, messageId: 901 })
    noticeFrame({ ...notice, messageId: 902 })
    noticeFrame({ ...notice, messageId: 903 })
    noticeFrame({ ...notice, messageId: 904 })

    // 没有锚点：暂存，卡片一条都没落到时间线最前面
    expect(store.getMessages('9').map(m => m.id)).toEqual([streaming.id])

    // 远端回显的提问随后落地（user_message_saved 的无乐观消息分支）
    sockets[0].onmessage?.({
      target: sockets[0],
      data: JSON.stringify({
        type: 'user_message_saved',
        sessionId: 9,
        data: { content: '审查一下当前 mao 项目未提交的代码。', messageId: 77 },
      }),
    })
    store.appendDelta('9', '，后续')

    const msgs = store.getMessages('9')
    // 提问在最前，卡片紧随其后，回复气泡仍在同一轮里继续追加
    expect(msgs.map(m => m.id)).toEqual(['77', '901', '902', '903', '904', streaming.id])
    expect(msgs.find(m => m.id === streaming.id)?.content).toBe('主线输出，后续')
  })

  it('缺少 messageId 或无后台子代理标记的事件不插入', async () => {
    const { connect, subscribe } = useStreamWS()
    const pending = connect()
    sockets[0].open()
    await pending
    await subscribe('9')

    const store = useSessionStore()
    store.setMessages('9', [])
    noticeFrame({ content: '无 id 的通知' })
    noticeFrame({ messageId: 902, content: '普通助手消息', metadata: JSON.stringify({ other: true }) })

    expect(store.getMessages('9')).toHaveLength(0)
  })

  it('metadata 损坏（非法 JSON）时安全跳过，不抛异常', async () => {
    const { connect, subscribe } = useStreamWS()
    const pending = connect()
    sockets[0].open()
    await pending
    await subscribe('9')

    const store = useSessionStore()
    store.setMessages('9', [])
    expect(() => noticeFrame({ ...notice, metadata: '{not-json' })).not.toThrow()
    expect(store.getMessages('9')).toHaveLength(0)
  })
})

describe('useStreamWS 唤醒 live trigger 归属切换（session_status / session_snapshot）', () => {
  const wakeupTrigger = {
    type: 'subagent_result_wakeup',
    runId: 'run-wake-1',
    subagents: [
      { eventId: 12, executionId: 7, childSessionId: 42, name: '验收风险检查', outcome: 'COMPLETED' },
    ],
  }
  const wakeupTrigger2 = {
    type: 'subagent_result_wakeup',
    runId: 'run-wake-2',
    subagents: [
      { eventId: 13, executionId: 8, childSessionId: 43, name: '资料整理', outcome: 'COMPLETED' },
    ],
  }

  const deliver = (msg: Record<string, unknown>) =>
    sockets[0].onmessage?.({ target: sockets[0], data: JSON.stringify(msg) })
  const status = (data: Record<string, unknown>) =>
    deliver({ type: 'session_status', sessionId: 9, data })
  const snapshot = (data: Record<string, unknown>) =>
    deliver({ type: 'session_snapshot', sessionId: 9, data })

  async function connectWs() {
    const { connect } = useStreamWS()
    const pending = connect()
    sockets[0].open()
    await pending
  }

  it('带合法 wakeupTrigger 的 RUNNING 写入 live trigger 并记归属 executionId', async () => {
    await connectWs()
    const store = useSessionStore()
    status({ phase: 'RUNNING', executionId: 'exec-wake-1', wakeupTrigger })
    const record = store.getWakeupTriggerRecord('9')
    expect(record?.executionId).toBe('exec-wake-1')
    expect(record?.trigger.runId).toBe('run-wake-1')
    expect(store.getWakeupTrigger('9')?.subagents[0]?.name).toBe('验收风险检查')
  })

  it('同一 executionId 的非终态帧（RESUMING/重复 RUNNING/恢复）缺 trigger 时保留不清空', async () => {
    await connectWs()
    const store = useSessionStore()
    status({ phase: 'RUNNING', executionId: 'e1', wakeupTrigger })
    // 同一唤醒 run 的后续相位帧不带 trigger 字段
    status({ phase: 'RESUMING', executionId: 'e1' })
    expect(store.getWakeupTriggerRecord('9')?.executionId).toBe('e1')
    expect(store.getWakeupTrigger('9')?.runId).toBe('run-wake-1')
    // 重复 RUNNING（他端对同 run 的相位广播）同样保留
    status({ phase: 'RUNNING', executionId: 'e1' })
    expect(store.getWakeupTrigger('9')?.runId).toBe('run-wake-1')
  })

  it('仅当帧 executionId 与归属 id 不同（新执行）且无/非法 trigger 时才清空', async () => {
    await connectWs()
    const store = useSessionStore()
    status({ phase: 'RUNNING', executionId: 'e1', wakeupTrigger })
    // 新执行 e2 的普通 RUNNING 不带 trigger：归属切换＝新 run 绑定，清空旧唤醒 trigger
    status({ phase: 'RUNNING', executionId: 'e2' })
    expect(store.getWakeupTrigger('9')).toBeNull()
    expect(store.getWakeupTriggerRecord('9')).toBeNull()

    // 非法 trigger 字段（parse 返回 null）+ 又一个新 executionId e3：同样按新执行清空
    status({ phase: 'RUNNING', executionId: 'e3', wakeupTrigger: { type: 'not-a-wakeup' } })
    // e3 无本地 record（e2 已清空），先造 e3 归属再用 e4 异 id 非法帧验证清空
    status({ phase: 'RUNNING', executionId: 'e3', wakeupTrigger })
    expect(store.getWakeupTrigger('9')?.runId).toBe('run-wake-1')
    status({ phase: 'RUNNING', executionId: 'e4', wakeupTrigger: { type: 'bad' } })
    expect(store.getWakeupTrigger('9')).toBeNull()
  })

  it('不带 executionId 的审批 WAITING_APPROVAL / 审批后恢复 RUNNING 一律不动 live trigger', async () => {
    await connectWs()
    const store = useSessionStore()
    status({ phase: 'RUNNING', executionId: 'e1', wakeupTrigger })
    // ApprovalRegistry 审批帧只发 {phase, sessionType}，无 executionId
    status({ phase: 'WAITING_APPROVAL', sessionType: 'MAIN' })
    expect(store.getWakeupTrigger('9')?.runId).toBe('run-wake-1')
    // 审批后恢复 RUNNING 同样无 executionId
    status({ phase: 'RUNNING' })
    expect(store.getWakeupTrigger('9')?.runId).toBe('run-wake-1')
  })

  it('终态清空 live trigger；COMPLETED 且曾有 trigger 时派发无 messageId 的接管事件', async () => {
    await connectWs()
    const store = useSessionStore()
    const events: CustomEvent[] = []
    const onEvt = (e: Event) => events.push(e as CustomEvent)
    window.addEventListener('mao:background-review-saved', onEvt)
    try {
      status({ phase: 'RUNNING', executionId: 'e1', wakeupTrigger })
      events.length = 0
      status({ phase: 'COMPLETED', executionId: 'e1' })
      expect(store.getWakeupTrigger('9')).toBeNull()
      expect(store.getWakeupTriggerRecord('9')).toBeNull()
      expect(events).toHaveLength(1)
      // 终态补偿事件不带 messageId / hasToolRounds，由面板匹配会话后 fetchMessages
      expect(events[0].detail).toEqual({ sessionId: '9' })
    } finally {
      window.removeEventListener('mao:background-review-saved', onEvt)
    }
  })

  it('FAILED/CANCELLED 终态清空 trigger 但不派发 COMPLETED 接管事件', async () => {
    await connectWs()
    const store = useSessionStore()
    const events: CustomEvent[] = []
    const onEvt = (e: Event) => events.push(e as CustomEvent)
    window.addEventListener('mao:background-review-saved', onEvt)
    try {
      status({ phase: 'RUNNING', executionId: 'e1', wakeupTrigger })
      status({ phase: 'FAILED', executionId: 'e1' })
      expect(store.getWakeupTrigger('9')).toBeNull()
      expect(events).toHaveLength(0)

      // 重新起唤醒 run 后用户取消：CANCELLED 同样清空但不派发成功接管
      status({ phase: 'RUNNING', executionId: 'e2', wakeupTrigger })
      expect(store.getWakeupTrigger('9')?.runId).toBe('run-wake-1')
      status({ phase: 'CANCELLED', executionId: 'e2' })
      expect(store.getWakeupTrigger('9')).toBeNull()
      expect(events).toHaveLength(0)
    } finally {
      window.removeEventListener('mao:background-review-saved', onEvt)
    }
  })

  it('错过 RUNNING trigger 的共享成员收到带 backgroundReview 标记的唤醒 COMPLETED fanout 帧时仍派发接管', async () => {
    await connectWs()
    const store = useSessionStore()
    // 晚加入/错过 RUNNING：本地无 wakeupTrigger 记录（RUNNING e1 不带 trigger 或重连后未回放），
    // 但唤醒 run 的 delta 经共享工作区 fanout 到达，本端仍建了实时流式气泡。
    status({ phase: 'RUNNING', executionId: 'e1' })
    store.setMessages('9', [
      { id: 'u1', role: 'user', content: '子代理结果回传', createdAt: '2026-12-27 10:00:00' },
    ])
    const live = store.ensureStreamingAssistantMessage('9')
    store.appendDelta('9', '唤醒回复正文')
    expect(store.getWakeupTrigger('9')).toBeNull()

    const events: CustomEvent[] = []
    const onEvt = (e: Event) => events.push(e as CustomEvent)
    window.addEventListener('mao:background-review-saved', onEvt)
    try {
      // 唤醒终态 fanout 帧：后端 broadcastBackgroundReviewStatus 仅唤醒 run 下发，带 backgroundReview:true。
      // 靠帧标记（而非「有气泡」猜测）覆盖 hadTrigger=false 的晚加入共享成员。
      status({ phase: 'COMPLETED', executionId: 'e1', backgroundReview: true })
      expect(store.streamingAssistantMessageIds.has('9')).toBe(false)
      expect(events).toHaveLength(1)
      expect(events[0].detail).toEqual({ sessionId: '9' })
      expect(live.id).toMatch(/^msg_/)
    } finally {
      window.removeEventListener('mao:background-review-saved', onEvt)
    }
  })

  it('普通（非唤醒）执行 COMPLETED 即使有实时流式气泡也不派发唤醒接管事件', async () => {
    await connectWs()
    const store = useSessionStore()
    // 普通用户发送的执行：RUNNING/COMPLETED 均无 wakeupTrigger、无 backgroundReview 标记。
    status({ phase: 'RUNNING', executionId: 'e-normal' })
    store.setMessages('9', [
      { id: 'u1', role: 'user', content: '写个快排', createdAt: '2026-12-27 10:00:00' },
    ])
    store.ensureStreamingAssistantMessage('9')
    store.appendDelta('9', '普通回复正文')
    expect(store.getWakeupTrigger('9')).toBeNull()

    const events: CustomEvent[] = []
    const onEvt = (e: Event) => events.push(e as CustomEvent)
    window.addEventListener('mao:background-review-saved', onEvt)
    try {
      status({ phase: 'COMPLETED', executionId: 'e-normal' })
      // 普通完成也有 finished 流式气泡；旧宽 OR「hadTrigger || 有气泡」会误判为唤醒并多一次
      // REST 拉取。收窄后仅唤醒 trigger/唤醒帧标记才补偿，普通完成零事件。
      expect(events).toHaveLength(0)
    } finally {
      window.removeEventListener('mao:background-review-saved', onEvt)
    }
  })

  it('session_snapshot 终态清空 trigger；活动相位同 id 保留/校正、异 id 覆盖、无 id 保留', async () => {
    await connectWs()
    const store = useSessionStore()

    // 终态快照清空
    status({ phase: 'RUNNING', executionId: 'e1', wakeupTrigger })
    snapshot({ phase: 'COMPLETED', executionId: 'e1' })
    expect(store.getWakeupTrigger('9')).toBeNull()

    // 活动快照同 executionId 但不带 trigger（审批/恢复时序）：保留本地现值
    status({ phase: 'RUNNING', executionId: 'e1', wakeupTrigger })
    snapshot({ phase: 'RUNNING', executionId: 'e1' })
    expect(store.getWakeupTrigger('9')?.runId).toBe('run-wake-1')

    // 同 id 快照带回合法 trigger：校正写入
    snapshot({ phase: 'WAITING_APPROVAL', executionId: 'e1', wakeupTrigger: wakeupTrigger2 })
    expect(store.getWakeupTriggerRecord('9')?.executionId).toBe('e1')
    expect(store.getWakeupTrigger('9')?.runId).toBe('run-wake-2')

    // 活动快照不带 executionId（审批/恢复）：保留现值
    snapshot({ phase: 'WAITING_APPROVAL' })
    expect(store.getWakeupTrigger('9')?.runId).toBe('run-wake-2')

    // 重连到新执行 e2 的活动快照不带 trigger：异 id 覆盖清空
    snapshot({ phase: 'RUNNING', executionId: 'e2' })
    expect(store.getWakeupTrigger('9')).toBeNull()

    // 异 id 快照带回合法 trigger：覆盖为新归属
    snapshot({ phase: 'RUNNING', executionId: 'e3', wakeupTrigger })
    expect(store.getWakeupTriggerRecord('9')?.executionId).toBe('e3')
    expect(store.getWakeupTrigger('9')?.runId).toBe('run-wake-1')
  })
})

// round 1 BUG-2：error 帧由客户端自行翻 FAILED，phase watcher 立即触发不带
// preserveLiveStream 的终态重拉；error 分支若不先标记中断，已流出的部分回复
// （服务端不落库失败轮次，唯一副本）会被当「REST 覆盖范围的尾部残留」删掉，
// 而迟到的终态 session_status FAILED 帧再标记已空转。这是确定性顺序
// （后端先发 error 帧再走 finishFailedSession），不是竞态。
describe('useStreamWS error 帧（执行中失败）保留部分回复', () => {
  const deliver = (msg: Record<string, unknown>) =>
    sockets[0].onmessage?.({ target: sockets[0], data: JSON.stringify(msg) })

  // 本组用例用真实定时器等 useChat 的 phase watcher 落库（外层 beforeEach 装了假定时器）
  beforeEach(() => {
    vi.useRealTimers()
  })

  /** 失败轮次服务端不落库：REST 历史只有用户消息，没有那条部分回复。 */
  const restWithoutReply = () => {
    vi.mocked(api.get).mockImplementation((url: string) => {
      if (url === '/sessions/9/messages') {
        return Promise.resolve({
          data: { messages: [{ id: 100, role: 'user', content: '写个快排' }], hasMore: false },
        } as never)
      }
      if (url === '/sessions/9/queue') return Promise.resolve({ data: [] } as never)
      return Promise.resolve({ data: null } as never)
    })
  }

  const flushRest = async () => {
    for (let i = 0; i < 8; i++) await Promise.resolve()
    await new Promise(resolve => setTimeout(resolve, 0))
  }

  const seedStreaming = (store: ReturnType<typeof useSessionStore>) => {
    store.setMessages('9', [{
      id: '100', role: 'user', content: '写个快排', createdAt: '2026-10-13 10:00:00',
    }])
    store.ensureStreamingAssistantMessage('9')
    store.appendDelta('9', '好的，这是快速排序实现：')
    store.setActiveSession('9')
  }

  it('error 帧置 FAILED 后的终态重拉必须保留部分回复（与 CANCELLED 帧路径对称）', async () => {
    restWithoutReply()
    const store = useSessionStore()
    seedStreaming(store)

    const chat = useChat(ref('1'), ref('CLOUD'))
    chat.sessionId.value = '9'

    const { connect } = useStreamWS()
    const connected = connect()
    sockets[0].open()
    await connected

    // 执行开始：RUNNING 帧登记 executionId
    deliver({ type: 'session_status', sessionId: 9, data: { phase: 'RUNNING', executionId: 'e1' } })
    await flushRest()

    // 执行中后端抛错：先发 error 帧，随后 finishFailedSession 发终态 session_status FAILED
    deliver({ type: 'error', sessionId: 9, data: { message: 'Agent 执行异常', executionId: 'e1' } })
    await flushRest()
    deliver({ type: 'session_status', sessionId: 9, data: { phase: 'FAILED', executionId: 'e1' } })
    await flushRest()

    const msgs = store.getMessages('9')
    expect(msgs.map(m => m.role)).toEqual(['user', 'assistant'])
    expect(msgs[1].content).toContain('快速排序')
  })

  it('对照组：正常完成路径 REST 已含完整回复，重拉后不重复', async () => {
    vi.mocked(api.get).mockImplementation((url: string) => {
      if (url === '/sessions/9/messages') {
        return Promise.resolve({
          data: {
            messages: [
              { id: 100, role: 'user', content: '写个快排' },
              { id: 201, role: 'assistant', content: '好的，这是快速排序实现：' },
            ],
            hasMore: false,
          },
        } as never)
      }
      if (url === '/sessions/9/queue') return Promise.resolve({ data: [] } as never)
      return Promise.resolve({ data: null } as never)
    })
    const store = useSessionStore()
    seedStreaming(store)

    const chat = useChat(ref('1'), ref('CLOUD'))
    chat.sessionId.value = '9'

    const { connect } = useStreamWS()
    const connected = connect()
    sockets[0].open()
    await connected

    deliver({ type: 'session_status', sessionId: 9, data: { phase: 'RUNNING', executionId: 'e1' } })
    await flushRest()

    // 正常完成：message_end 清注册，服务端已落库完整回复
    deliver({ type: 'message_end', sessionId: 9, data: {} })
    deliver({ type: 'session_status', sessionId: 9, data: { phase: 'COMPLETED', executionId: 'e1' } })
    await flushRest()

    const msgs = store.getMessages('9')
    expect(msgs.map(m => m.role)).toEqual(['user', 'assistant'])
    expect(msgs[1].id).toBe('201')
    expect(msgs.filter(m => m.role === 'assistant')).toHaveLength(1)
  })
})

describe('useStreamWS 多端审批', () => {
  it('connected 帧按连接记录 approvalRelay 能力位（旧后端为 false）', async () => {
    const approvalQueue = await import('./approvalQueue')
    approvalQueue.resetApprovalQueueForTest()

    sockets.length = 0
    const pending = useStreamWS().connect()
    sockets[0].autoAck = false
    sockets[0].open()
    sockets[0].message({ type: 'connected', data: { userId: 7, approvalRelay: true } })
    await pending
    expect(approvalQueue.isApprovalRelaySupported()).toBe(true)
  })

  it('广播卡入场 / resolved 撤卡并按回声解锁主进程', async () => {
    const approvalQueue = await import('./approvalQueue')
    approvalQueue.resetApprovalQueueForTest()

    const pending = useStreamWS().connect()
    sockets[0].open()
    await pending
    // 旧后端：connected 帧不带 approvalRelay
    expect(approvalQueue.isApprovalRelaySupported()).toBe(false)

    const respondToolApprovalRemote = vi.fn(async () => true)
    ;(window as any).electronAPI = { respondToolApprovalRemote }
    try {
      sockets[0].message({
        type: 'tool_approval_request',
        sessionId: 11,
        data: {
          requestId: 'req-a',
          toolName: 'shell',
          arguments: '{"command":"ls -la"}',
          workspace: '/w',
          deviceName: 'MacBook',
        },
      })
      const items = approvalQueue.getPendingApprovals()
      expect(items.map((item: any) => item.requestId)).toEqual(['req-a'])
      expect(items[0].description).toContain('ls -la')
      expect(items[0].deviceName).toBe('MacBook')

      sockets[0].message({
        type: 'tool_approval_resolved',
        sessionId: 11,
        data: { requestId: 'req-a', approved: true },
      })
      expect(approvalQueue.getPendingApprovals()).toHaveLength(0)
      expect(respondToolApprovalRemote).toHaveBeenCalledWith('req-a', true, false)
    } finally {
      delete (window as any).electronAPI
    }
  })

  it('参数被截断时展示截断原文并注明已截断', async () => {
    const approvalQueue = await import('./approvalQueue')
    approvalQueue.resetApprovalQueueForTest()

    const pending = useStreamWS().connect()
    sockets[0].open()
    await pending

    sockets[0].message({
      type: 'tool_approval_request',
      sessionId: 12,
      data: {
        requestId: 'req-trunc',
        toolName: 'write_file',
        arguments: '{"path":"a.txt","content":"xxx',
        argumentsTruncated: true,
        workspace: '/w',
      },
    })
    const [item] = approvalQueue.getPendingApprovals()
    expect(item.description).toContain('xxx')
    expect(item.description).toContain('已截断')
  })
})

// LOCAL 执行端上下线实时化（技术方案 2026-11-05 §4.1-7）：targetDeviceOnline 原本只是
// 会话详情的请求时快照，桌面端退出后其他端横幅停在绿色在线态直到刷新；现在由服务端
// device_status 广播驱动，前端按 deviceId 刷新绑定会话快照并派发 window 事件。
describe('useStreamWS device_status（执行端上下线实时化）', () => {
  /** 造一条绑定 dev-1 的 LOCAL 会话实体（在线快照 true），另造无关会话各一 */
  const seedSessions = () => {
    const store = useSessionStore()
    store.updateSession('11', {
      executionMode: 'LOCAL', targetDeviceId: 'dev-1', targetDeviceName: 'MyMac', targetDeviceOnline: true,
    } as never)
    store.updateSession('12', {
      executionMode: 'LOCAL', targetDeviceId: 'dev-2', targetDeviceName: 'Other', targetDeviceOnline: true,
    } as never)
    store.updateSession('13', { executionMode: 'CLOUD' } as never)
    return store
  }

  it('offline 帧把绑定设备的 LOCAL 会话翻为不在线，并派发 window 事件', async () => {
    const { connect } = useStreamWS()
    const pending = connect()
    sockets[0].open()
    await pending
    const store = seedSessions()
    const events: CustomEvent[] = []
    const listener = (e: Event) => events.push(e as CustomEvent)
    window.addEventListener('device_status', listener)

    sockets[0].message({
      type: 'device_status', sessionId: null,
      data: { deviceId: 'dev-1', deviceName: 'MyMac', online: false },
    })
    window.removeEventListener('device_status', listener)

    expect(store.getSessionEntity('11')?.targetDeviceOnline).toBe(false)
    // 无关设备 / CLOUD 会话不受影响
    expect(store.getSessionEntity('12')?.targetDeviceOnline).toBe(true)
    expect(store.getSessionEntity('13')?.targetDeviceOnline).toBeUndefined()
    expect(events).toHaveLength(1)
    expect(events[0].detail).toEqual({ deviceId: 'dev-1', deviceName: 'MyMac', online: false })
  })

  it('online 帧把绑定设备的 LOCAL 会话翻回在线', async () => {
    const { connect } = useStreamWS()
    const pending = connect()
    sockets[0].open()
    await pending
    const store = seedSessions()

    sockets[0].message({
      type: 'device_status', sessionId: null,
      data: { deviceId: 'dev-1', deviceName: 'MyMac', online: true },
    })

    expect(store.getSessionEntity('11')?.targetDeviceOnline).toBe(true)
  })

  it('只改 clientType 时仍写入会话，并带进 window 事件', async () => {
    const { connect } = useStreamWS()
    const pending = connect()
    sockets[0].open()
    await pending
    const store = seedSessions()
    const events: CustomEvent[] = []
    const listener = (e: Event) => events.push(e as CustomEvent)
    window.addEventListener('device_status', listener)
    sockets[0].message({
      type: 'device_status', sessionId: null,
      data: { deviceId: 'dev-1', deviceName: 'MyMac', online: true, clientType: 'cli' },
    })
    window.removeEventListener('device_status', listener)
    expect(store.getSessionEntity('11')?.targetDeviceOnline).toBe(true)
    expect(store.getSessionEntity('11')?.executorClientType).toBe('cli')
    expect(store.getSessionEntity('12')?.executorClientType).toBeUndefined()
    expect(events[0].detail).toEqual({ deviceId: 'dev-1', deviceName: 'MyMac', online: true, clientType: 'cli' })
  })

  it('未知 deviceId / 非布尔 online 的帧被忽略', async () => {
    const { connect } = useStreamWS()
    const pending = connect()
    sockets[0].open()
    await pending
    const store = seedSessions()

    sockets[0].message({ type: 'device_status', sessionId: null, data: { deviceId: 'dev-9', online: false } })
    sockets[0].message({ type: 'device_status', sessionId: null, data: { deviceId: 'dev-1', online: 'no' } })

    expect(store.getSessionEntity('11')?.targetDeviceOnline).toBe(true)
  })
})

// 落库前拒绝（本地执行端未连接 / 会话被占用 / 预算 BLOCK）只回 error 帧、不发
// user_message_saved：等待保存确认的发送必须立即失败，而不是卡「正在保存…」60s。
describe('useStreamWS error / 拒绝帧结算保存等待', () => {
  const openSocket = async () => {
    const { connect } = useStreamWS()
    const pending = connect()
    sockets[0].open()
    await pending
  }

  it('本地执行端未连接的 error 帧以 saved=false 结算本会话保存等待', async () => {
    await openSocket()
    const { onMessageSaved } = useStreamWS()
    const seen: Array<{ sid: string; messageId: string | null; saved: boolean }> = []
    onMessageSaved((sid, messageId, saved) => seen.push({ sid, messageId, saved }))

    sockets[0].message({
      type: 'error', sessionId: 11,
      data: { message: '本地执行端未连接，请确保桌面客户端正在运行' },
    })

    expect(seen).toEqual([{ sid: '11', messageId: null, saved: false }])
  })

  it('error 帧调用全部已注册回调并带上出错会话 id（匹配由回调自行判定）', async () => {
    await openSocket()
    const { onMessageSaved } = useStreamWS()
    const calls: Array<{ sid: string; saved: boolean }> = []
    onMessageSaved((sid, _mid, saved) => calls.push({ sid, saved }))

    sockets[0].message({ type: 'error', sessionId: 99, data: { message: 'boom' } })

    expect(calls).toEqual([{ sid: '99', saved: false }])
  })

  it('side_session_rejected 不结算保存等待（父会话 id 会被边路面板自行中止）', async () => {
    await openSocket()
    const { onMessageSaved } = useStreamWS()
    const seen: Array<{ sid: string; saved: boolean }> = []
    onMessageSaved((sid, _mid, saved) => seen.push({ sid, saved }))

    sockets[0].message({
      type: 'error', sessionId: 11,
      data: { message: '本地执行端未连接', code: 'side_session_rejected' },
    })

    expect(seen).toEqual([])
  })

  it('session_already_running 同样以 saved=false 结算保存等待', async () => {
    await openSocket()
    const { onMessageSaved } = useStreamWS()
    const seen: Array<{ sid: string; saved: boolean }> = []
    onMessageSaved((sid, _mid, saved) => seen.push({ sid, saved }))

    sockets[0].message({
      type: 'session_already_running', sessionId: 11,
      data: { message: '该任务仍在运行', executionId: 'other-exec' },
    })

    expect(seen).toEqual([{ sid: '11', saved: false }])
  })
})

// 直播 Tab「连接异常」提示：只认 pong——浏览器直播帧是画面变化才出，静态页无帧不能
// 作为异常依据；pong 超过 12s 未到才判连接异常。
describe('useStreamWS 直播连接健康', () => {
  it('pong 刷新 pong 时刻；超过 12s 未 pong 才判异常', async () => {
    vi.setSystemTime(1_000_000)
    const { connect } = useStreamWS()
    const store = useBrowserLiveStore()
    const pending = connect()
    sockets[0].open()
    await pending

    // 连接起点 startHeartbeat 记一次，首个 pong 前不误报
    expect(store.isTransportStale(1_000_000)).toBe(false)
    expect(store.isTransportStale(1_012_000)).toBe(false)
    expect(store.isTransportStale(1_012_001)).toBe(true)

    // pong 到达即续命
    vi.setSystemTime(1_020_000)
    sockets[0].message({ type: 'pong' })
    expect(store.isTransportStale(1_020_000)).toBe(false)
    expect(store.isTransportStale(1_032_001)).toBe(true)
  })
})

// 子会话（子代理 / 边路任务）只登记相位水位，不落主会话实体：托盘菜单与未读角标
// 会把凭空补写的实体当普通任务统计（无标题、无 sessionType）。
describe('useStreamWS 子会话不污染主会话实体', () => {
  it('session_list_update 带 SUBAGENT 类型时只记相位，不建实体', async () => {
    const { connect } = useStreamWS()
    const store = useSessionStore()
    const pending = connect()
    sockets[0].open()
    await pending
    store.setSubagents('1', [{ id: 902, title: '子代理', phase: 'RUNNING' }])

    sockets[0].message({ type: 'session_list_update', sessionId: 902, data: { phase: 'COMPLETED', sessionType: 'SUBAGENT' } })

    expect(store.getSessionEntity('902')).toBeUndefined()
    expect(store.getSessionPhase('902')).toBe('COMPLETED')
    expect(store.getSubagents('1')[0].phase).toBe('COMPLETED')
  })

  it('边路任务 session_status 的未读不写主会话实体', async () => {
    const { connect } = useStreamWS()
    const store = useSessionStore()
    const pending = connect()
    sockets[0].open()
    await pending
    store.setSideTasks('1', [{ id: 903, title: '边路任务', phase: 'RUNNING' } as any])

    sockets[0].message({
      type: 'session_status', sessionId: 903,
      data: { phase: 'COMPLETED', unread: true, sessionType: 'SIDE_TASK' },
    })

    expect(store.getSessionEntity('903')).toBeUndefined()
    expect(store.getSessionPhase('903')).toBe('COMPLETED')
  })
})

describe('useStreamWS 调度快照与入队回执', () => {
  it('重连补订后只接受本会话更新版本，迟到详情及旧订阅不覆盖', async () => {
    const ws = useStreamWS()
    const store = useSessionStore()
    const connecting = ws.connect()
    sockets[0].open()
    await connecting
    await ws.subscribe('9')
    const dispatch = {
      sessionId: 9, revision: 2, mainState: 'IDLE', activeChildren: 2, unhandledResults: 0,
      queuePausedReason: 'CHILDREN_ACTIVE', queuedCount: 1, canSendNow: true, canStopTask: true,
    } as const
    store.updateSessionFromSnapshot('9', { phase: 'COMPLETED', dispatch })
    expect(store.getSessionDispatch('9')).toEqual(dispatch)
    sockets[0].message({ type: 'session_dispatch_updated', sessionId: 9, data: { ...dispatch, revision: 3, mainState: 'WAITING_SUBAGENTS', canSendNow: false } })
    sockets[0].message({ type: 'session_dispatch_updated', sessionId: 9, data: dispatch })
    const input = { running: false, dispatch: store.getSessionDispatch('9') }
    expect(shouldShowRunIndicator(input)).toBe(true)
    expect(runIndicatorStatus(input).text).toBe('正在等待 2 个子代理完成')
    expect(input.dispatch?.canSendNow).toBe(false)
    const current = { ...dispatch, revision: 4, activeChildren: 0, unhandledResults: 1, queuePausedReason: 'RESULTS_PENDING' }
    sockets[0].message({ type: 'session_dispatch_updated', sessionId: 9, data: current })
    sockets[0].message({ type: 'session_dispatch_updated', sessionId: 9, data: dispatch })
    sockets[0].message({ type: 'session_dispatch_updated', sessionId: 8, data: current })
    store.updateSessionFromSnapshot('9', { dispatch: { ...dispatch, revision: 3 } })
    expect(store.getSessionDispatch('9')).toEqual(current)
    expect(store.getSessionDispatch('8')).toBeUndefined()
    expect(store.getSessionEntity('9')?.phase).toBe('COMPLETED')
    await ws.cancel('9', true)
    await ws.cancel('8')
    expect(sockets[0].sent.filter(m => m.type === 'cancel')).toEqual([
      { type: 'cancel', sessionId: 9, stopTask: true }, { type: 'cancel', sessionId: 8 },
    ])
    store.reset()
    expect(store.getSessionDispatch('9')).toBeUndefined()
  })

  it('直发改为入队：只确认匹配的临时消息，不留下重复气泡或拒绝其他运行', async () => {
    const ws = useStreamWS()
    const store = useSessionStore()
    const connecting = ws.connect()
    sockets[0].open()
    await connecting
    const saved = vi.fn()
    ws.onMessageSaved(saved)
    store.addUserMessage('9', { id: 'msg_local_user', role: 'user', content: 'C', createdAt: '' })
    store.ensureStreamingAssistantMessage('9')
    ws.setActiveExecution('9', 'local')
    const ack = (tempEventId: string) => sockets[0].message({
      type: 'session_already_running', sessionId: 9, data: { queued: true, tempEventId },
    })
    ack('other')
    expect(saved).not.toHaveBeenCalled()
    ack('local')
    ack('local')
    expect(saved).toHaveBeenCalledTimes(1)
    expect(store.getMessages('9')).toEqual([])
  })
})

describe('useStreamWS tool_execute 接手表态（ack）', () => {
  async function connectedInstance() {
    const ws = useStreamWS()
    const pending = ws.connect()
    sockets[0].open()
    await pending
    return ws
  }

  it('无审批 tool_execute 先回空 tool_approval ack，再等 IPC 结果回 tool_result', async () => {
    await connectedInstance()
    const toolExecute = vi.fn(async () => ({ requestId: 'req-ack', result: '{"ok":true}', error: null }))
    ;(window as any).electronAPI = { toolExecute }
    try {
      sockets[0].message({
        type: 'tool_execute',
        sessionId: 13,
        data: { requestId: 'req-ack', toolName: 'shell', arguments: '{}', workspace: '/w', needApproval: false },
      })
      const acks = sockets[0].sent.filter(m => m.type === 'tool_approval' && m.requestId === 'req-ack')
      expect(acks).toHaveLength(1)
      expect('approved' in acks[0]).toBe(false)
      expect(toolExecute).toHaveBeenCalledTimes(1)
      await vi.advanceTimersByTimeAsync(0)
      expect(sockets[0].sent.some(m => m.type === 'tool_result' && m.requestId === 'req-ack')).toBe(true)
    } finally {
      delete (window as any).electronAPI
    }
  })

  it('需审批 tool_execute 不发空表态（空表态会被服务端当作无人决策摘卡）', async () => {
    await connectedInstance()
    const toolExecute = vi.fn(async () => ({ requestId: 'req-ap', result: '{}', error: null }))
    ;(window as any).electronAPI = { toolExecute }
    try {
      sockets[0].message({
        type: 'tool_execute',
        sessionId: 13,
        data: { requestId: 'req-ap', toolName: 'shell', arguments: '{}', workspace: '/w', needApproval: true },
      })
      expect(sockets[0].sent.some(m => m.type === 'tool_approval' && m.requestId === 'req-ap')).toBe(false)
      await vi.advanceTimersByTimeAsync(0)
    } finally {
      delete (window as any).electronAPI
    }
  })
})
