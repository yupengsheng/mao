import { describe, expect, it } from 'vitest'
import type { ChatMessage, ToolCall } from '../types/chat'
import { appendToolCallStart, discardAbortedStreamTail, mapApiMessagesToChat, extractCitationsFromMetadata, extractResultTruncatedFromMetadata, mapFileChange, mapMessagesWithFileChanges, normalizeApiToolCall, extractPendingQuestionsFromApiMessages } from './chatMessage'

function tool(id: string, status: ToolCall['status']): ToolCall {
  return { id, name: 'shell', status, isExpanded: false, argsStreaming: false }
}

function msg(overrides: Partial<ChatMessage>): ChatMessage {
  return {
    id: 'a1',
    role: 'assistant',
    content: '',
    createdAt: '2026-09-08 12:00:00',
    toolCalls: [],
    segments: [],
    ...overrides,
  }
}

describe('discardAbortedStreamTail', () => {
  it('没有已完成工具时清空整条气泡', () => {
    const m = msg({
      content: '部分输出',
      thinkingContent: '思考中',
      toolCalls: [tool('t1', 'running')],
      segments: [
        { type: 'thinking', content: '思考中' },
        { type: 'text', content: '部分输出' },
        { type: 'tool', callId: 't1' },
      ],
    })
    discardAbortedStreamTail(m)
    expect(m.content).toBe('')
    expect(m.thinkingContent).toBeUndefined()
    expect(m.toolCalls).toEqual([])
    expect(m.segments).toEqual([])
  })

  it('保留已完成工具及其之前的正文/思考，丢掉未完成尾巴', () => {
    const t1 = tool('t1', 'success')
    t1.summary = '执行 ls'
    const m = msg({
      content: '先检查接着安装部分输出',
      thinkingContent: '上一轮思考中途思考',
      toolCalls: [t1, tool('t2', 'running')],
      segments: [
        { type: 'thinking', content: '上一轮思考' },
        { type: 'text', content: '先检查' },
        { type: 'tool', callId: 't1' },
        { type: 'text', content: '接着安装' },
        { type: 'thinking', content: '中途思考' },
        { type: 'text', content: '部分输出' },
        { type: 'tool', callId: 't2' },
      ],
    })
    discardAbortedStreamTail(m)
    expect(m.toolCalls).toEqual([t1])
    expect(m.segments).toEqual([
      { type: 'thinking', content: '上一轮思考' },
      { type: 'text', content: '先检查' },
      { type: 'tool', callId: 't1' },
    ])
    expect(m.content).toBe('先检查')
    expect(m.thinkingContent).toBe('上一轮思考')
  })

  it('同一轮并行工具只留下已结束的，并从该组截断后续正文', () => {
    const t1 = tool('t1', 'success')
    const t2 = tool('t2', 'error')
    const m = msg({
      content: '查一下然后继续',
      toolCalls: [t1, t2, tool('t3', 'pending')],
      segments: [
        { type: 'text', content: '查一下' },
        { type: 'tool', callId: 't1' },
        { type: 'tool', callId: 't2' },
        { type: 'tool', callId: 't3' },
        { type: 'text', content: '然后继续' },
      ],
    })
    discardAbortedStreamTail(m)
    expect(m.toolCalls?.map(tc => tc.id)).toEqual(['t1', 't2'])
    expect(m.segments).toEqual([
      { type: 'text', content: '查一下' },
      { type: 'tool', callId: 't1' },
      { type: 'tool', callId: 't2' },
    ])
    expect(m.content).toBe('查一下')
  })
})

describe('backend truncation in history', () => {
  it('extractResultTruncatedFromMetadata reads top-level flag from string/object metadata', () => {
    expect(extractResultTruncatedFromMetadata('{"resultTruncated":true}')).toBe(true)
    expect(extractResultTruncatedFromMetadata({ resultTruncated: true })).toBe(true)
    expect(extractResultTruncatedFromMetadata('{"resultTruncated":false}')).toBe(false)
    expect(extractResultTruncatedFromMetadata('{"approvalMark":{"mode":"llm"}}')).toBe(false)
    expect(extractResultTruncatedFromMetadata('not json')).toBe(false)
    expect(extractResultTruncatedFromMetadata(null)).toBe(false)
  })

  it('mapApiMessagesToChat marks the matching tool call as truncated', () => {
    const chat = mapApiMessagesToChat([
      { role: 'assistant', content: '', toolCalls: [{ id: 'tc1', function: { name: 'read_file', arguments: '{}' } }] },
      { role: 'tool', toolCallId: 'tc1', content: 'big output…', metadata: '{"resultTruncated":true}' },
    ])
    const call = chat.find(c => c.role === 'assistant')?.toolCalls?.find(t => t.id === 'tc1')
    expect(call?.resultTruncated).toBe(true)
  })

  it('mapApiMessagesToChat leaves non-truncated tool calls unset', () => {
    const chat = mapApiMessagesToChat([
      { role: 'assistant', content: '', toolCalls: [{ id: 'tc2', function: { name: 'read_file', arguments: '{}' } }] },
      { role: 'tool', toolCallId: 'tc2', content: 'ok', metadata: '{"approvalMark":{"mode":"llm","approved":true,"reason":"x"}}' },
    ])
    const call = chat.find(c => c.role === 'assistant')?.toolCalls?.find(t => t.id === 'tc2')
    expect(call?.resultTruncated).toBeUndefined()
    expect(call?.approvalMark).toEqual({ mode: 'llm', approved: true, reason: 'x' })
  })
})

describe('mapApiMessagesToChat shell 运行中状态', () => {
  it('等待未结束的 shell（exit_code -1 且 completed=false）记为成功', () => {
    const chat = mapApiMessagesToChat([
      { role: 'assistant', content: '', toolCalls: [{ id: 'tc-yield', function: { name: 'shell', arguments: '{"command":"git pull"}' } }] },
      { role: 'tool', toolCallId: 'tc-yield', content: JSON.stringify({ exit_code: -1, completed: false, output: '' }) },
    ])
    const call = chat.find(c => c.role === 'assistant')?.toolCalls?.find(t => t.id === 'tc-yield')
    expect(call?.status).toBe('success')
  })

  it('命令已结束的非零退出码仍记为失败', () => {
    const chat = mapApiMessagesToChat([
      { role: 'assistant', content: '', toolCalls: [{ id: 'tc-fail', function: { name: 'shell', arguments: '{"command":"false"}' } }] },
      { role: 'tool', toolCallId: 'tc-fail', content: JSON.stringify({ exit_code: 1, completed: true, output: '' }) },
    ])
    const call = chat.find(c => c.role === 'assistant')?.toolCalls?.find(t => t.id === 'tc-fail')
    expect(call?.status).toBe('error')
  })

  it('mapApiMessagesToChat 把工具结果消息 id 记在所属助手上', () => {
    const chat = mapApiMessagesToChat([
      { id: 2, role: 'assistant', content: '', toolCalls: [
        { id: 'c1', function: { name: 'read_file', arguments: '{}' } },
        { id: 'c2', function: { name: 'read_file', arguments: '{}' } },
      ] },
      { id: 3, role: 'tool', toolCallId: 'c1', content: 'a' },
      { id: 4, role: 'tool', toolCallId: 'c2', content: 'b' },
    ])
    expect(chat).toHaveLength(1)
    expect(chat[0].absorbedToolMsgIds).toEqual(['3', '4'])
  })

  it('工具结果排在助手前面时，补挂后仍记下消息 id', () => {
    const chat = mapApiMessagesToChat([
      { id: 9, role: 'tool', toolCallId: 'tc1', content: 'ok' },
      { id: 8, role: 'assistant', content: '', toolCalls: [{ id: 'tc1', function: { name: 'read_file', arguments: '{}' } }] },
    ])
    expect(chat[0].id).toBe('8')
    expect(chat[0].absorbedToolMsgIds).toEqual(['9'])
  })

  it('没有消息 id 的工具结果不写入 absorbedToolMsgIds', () => {
    const chat = mapApiMessagesToChat([
      { id: 2, role: 'assistant', content: '', toolCalls: [{ id: 'tc1', function: { name: 'read_file', arguments: '{}' } }] },
      { role: 'tool', toolCallId: 'tc1', content: 'ok' },
    ])
    expect(chat[0].absorbedToolMsgIds).toBeUndefined()
  })

  it('mapApiMessagesToChat leaves non-truncated tool calls unset', () => {
    const chat = mapApiMessagesToChat([
      { role: 'assistant', content: '', toolCalls: [{ id: 'tc2', function: { name: 'read_file', arguments: '{}' } }] },
      { role: 'tool', toolCallId: 'tc2', content: 'ok', metadata: '{"approvalMark":{"mode":"llm","approved":true,"reason":"x"}}' },
    ])
    const call = chat.find(c => c.role === 'assistant')?.toolCalls?.find(t => t.id === 'tc2')
    expect(call?.resultTruncated).toBeUndefined()
    expect(call?.approvalMark).toEqual({ mode: 'llm', approved: true, reason: 'x' })
  })
})

describe('extractCitationsFromMetadata', () => {
  const meta = (citations: unknown) => JSON.stringify({ citations })

  it('解析 citations 数组并按 n 升序', () => {
    const out = extractCitationsFromMetadata(meta([
      { n: 3, url: 'https://c.example.com', title: 'C' },
      { n: 1, url: 'https://a.example.com', title: 'A' },
    ]))
    expect(out).toEqual([
      { n: 1, url: 'https://a.example.com', title: 'A' },
      { n: 3, url: 'https://c.example.com', title: 'C' },
    ])
  })

  it('去重（同 n 只留首条）', () => {
    const out = extractCitationsFromMetadata(meta([
      { n: 1, url: 'https://a.example.com', title: 'A' },
      { n: 1, url: 'https://dup.example.com', title: 'D' },
    ]))
    expect(out).toHaveLength(1)
    expect(out[0].url).toBe('https://a.example.com')
  })

  it('非法条目跳过：n 非正整数 / url 非 http(s) / 非对象', () => {
    const out = extractCitationsFromMetadata(meta([
      { n: 0, url: 'https://a.example.com' },
      { n: 1.5, url: 'https://a.example.com' },
      { n: 2, url: 'javascript:alert(1)' },
      { n: 3, url: 'https://ok.example.com', title: 42 },
      'not-an-object',
      null,
    ]))
    expect(out).toEqual([{ n: 3, url: 'https://ok.example.com', title: '' }])
  })

  it('metadata 为 null / 空串 / 非法 JSON / 无 citations 键时返回空数组', () => {
    expect(extractCitationsFromMetadata(null)).toEqual([])
    expect(extractCitationsFromMetadata('')).toEqual([])
    expect(extractCitationsFromMetadata('{bad')).toEqual([])
    expect(extractCitationsFromMetadata(JSON.stringify({ resultTruncated: true }))).toEqual([])
  })

  it('metadata 已是对象（非 string）时同样解析', () => {
    const out = extractCitationsFromMetadata({ citations: [{ n: 1, url: 'https://a.example.com', title: 'A' }] })
    expect(out).toEqual([{ n: 1, url: 'https://a.example.com', title: 'A' }])
  })
})

describe('appendToolCallStart 起表时刻', () => {
  it('缺 startedAtMs 的既有调用（如 REST 先建的在途调用）被重放事件补上', () => {
    const m = msg({ toolCalls: [tool('t1', 'running')], segments: [{ type: 'tool', callId: 't1' }] })
    appendToolCallStart(m, { ...tool('t1', 'running'), startedAtMs: 9_000 })
    expect(m.toolCalls?.[0].startedAtMs).toBe(9_000)
  })

  it('已有起表时刻的调用不被后来事件重置', () => {
    const existing = { ...tool('t1', 'running'), startedAtMs: 9_000 }
    const m = msg({ toolCalls: [existing], segments: [{ type: 'tool', callId: 't1' }] })
    appendToolCallStart(m, { ...tool('t1', 'running'), startedAtMs: 12_000 })
    expect(m.toolCalls?.[0].startedAtMs).toBe(9_000)
  })
})

describe('mapFileChange（历史摘要懒加载）', () => {
  it('保留变更 id 与 contentOmitted，内容字段缺失时保持 undefined', () => {
    const change = mapFileChange({
      id: 88, path: 'src/a.ts', type: 'MODIFIED', linesAdded: 2, linesDeleted: 1,
      diffMode: 'PATCH', patchTruncated: 1, contentOmitted: true,
    })
    expect(change.id).toBe(88)
    expect(change.contentOmitted).toBe(true)
    expect(change.beforeContent).toBeUndefined()
    expect(change.afterContent).toBeUndefined()
    expect(change.patchContent).toBeUndefined()
    expect(change.patchTruncated).toBe(true)
  })

  it('空字符串内容保留为空串，不当作缺失', () => {
    const change = mapFileChange({
      id: 9, path: 'empty.ts', type: 'CREATED', diffMode: 'SNAPSHOT', beforeContent: '', afterContent: '',
    })
    expect(change.beforeContent).toBe('')
    expect(change.afterContent).toBe('')
    expect(change.contentOmitted).toBeUndefined()
  })

  it('历史消息整体映射时把 id 透传给消息上的 fileChanges', () => {
    const { messages } = mapMessagesWithFileChanges([{
      id: 5, sessionId: 1, role: 'ASSISTANT', content: 'ok',
      fileChanges: [{ id: 12, path: 'b.ts', type: 'CREATED', diffMode: 'SNAPSHOT', contentOmitted: true }],
    }])
    expect(messages[0].fileChanges?.[0]).toMatchObject({ id: 12, contentOmitted: true })
  })
})

describe('待答问题（pendingQuestions）消费', () => {
  it('function 形态工具调用读取条目自身 status: running', () => {
    const call = normalizeApiToolCall({
      id: 'call_1',
      status: 'running',
      summary: '向用户提问（等待回复，1 个问题）',
      function: {
        name: 'ask_user_questions',
        arguments: '{"questions":[{"id":"q1"}],"metadata":{"source":"test"}}',
      },
    })
    expect(call.status).toBe('running')
    expect(call.summary).toContain('向用户提问')
    expect(call.input).toEqual({ questions: [{ id: 'q1' }], metadata: { source: 'test' } })
  })

  it('extractPendingQuestionsFromApiMessages 兼容库中标注行与合成行，并按 requestId 去重', () => {
    const stored = {
      id: 10,
      role: 'ASSISTANT',
      content: null,
      toolCalls: JSON.stringify([{
        id: 'call:1',
        status: 'running',
        function: { name: 'ask_user_questions', arguments: '{"questions":[{"id":"q1"}],"metadata":{"source":"test"}}' },
      }]),
    }
    const synthetic = {
      id: 'pending-ask-call:1',
      role: 'ASSISTANT',
      content: null,
      toolCalls: JSON.stringify([{
        id: 'call:1',
        name: 'ask_user_questions',
        input: { questions: [{ id: 'q1' }] },
        status: 'running',
      }]),
    }
    const done = {
      id: 11,
      role: 'ASSISTANT',
      content: null,
      toolCalls: JSON.stringify([{ id: 'call:done', name: 'ask_user_questions', input: { questions: [] }, status: 'success' }]),
    }
    const pending = extractPendingQuestionsFromApiMessages([stored, synthetic, done] as Array<Record<string, unknown>>)
    expect(pending).toHaveLength(1)
    expect(pending[0]).toMatchObject({
      requestId: 'call:1',
      questions: [{ id: 'q1' }],
      metadata: { source: 'test' },
    })
  })

  it('mapApiMessagesToChat 跳过 pending-ask-* 伪消息并隐藏等待态 ask 工具卡', () => {
    const chat = mapApiMessagesToChat([
      {
        id: 'pending-ask-q1',
        role: 'ASSISTANT',
        content: null,
        toolCalls: JSON.stringify([{ id: 'q1', name: 'ask_user_questions', input: { questions: [] }, status: 'running' }]),
      },
      {
        id: 12,
        role: 'ASSISTANT',
        content: '',
        toolCalls: JSON.stringify([
          { id: 'ask-1', name: 'ask_user_questions', input: { questions: [{ id: 'q1' }] }, status: 'running' },
          { id: 'sh-1', name: 'shell', input: { command: 'ls' }, status: 'running' },
        ]),
      },
    ])
    expect(chat).toHaveLength(1)
    expect(chat[0].id).not.toBe('pending-ask-q1')
    expect(chat[0].toolCalls?.map((c) => c.id)).toEqual(['sh-1'])
    expect(extractPendingQuestionsFromApiMessages([{
      id: 12,
      role: 'ASSISTANT',
      toolCalls: serializeToolCalls([{ id: 'ask-1', name: 'ask_user_questions', input: { questions: [{ id: 'q1' }] }, status: 'running' }]),
    }])).toHaveLength(1)
  })
})

function serializeToolCalls(list: unknown[]): string {
  return JSON.stringify(list)
}
