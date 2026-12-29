import { describe, expect, it } from 'vitest'
import {
  draftPreviewText,
  lastUserPreviewText,
  sessionPrimaryText,
  sessionSecondaryText,
  filterPrimaryText,
  filterSnippetText,
  localGroupDeviceName,
  sessionListRowId,
  applySessionListUserPreview,
  claimSessionListUserPreview,
} from './sidebarVisual'

describe('sidebarVisual 会话列表文案', () => {
  it('主标题优先摘要，其次标题，最后兜底「新任务」', () => {
    expect(sessionPrimaryText({ summary: '双层会话列表设计', title: '内部标题' })).toBe('双层会话列表设计')
    expect(sessionPrimaryText({ title: '内部标题' })).toBe('内部标题')
    expect(sessionPrimaryText({ title: '  ' })).toBe('新任务')
  })

  it('副标题始终展示最近一条用户消息，与主标题相同也不隐藏', () => {
    expect(sessionSecondaryText({ summary: '重新部署desktop', lastUserText: '把 desktop 重新部署一下' }))
      .toBe('把 desktop 重新部署一下')
    // 标题模型超时走兜底时 title 可能就是首条消息，仍要显示副标题
    expect(sessionSecondaryText({ title: '你好', summary: '你好', lastUserText: '你好' })).toBe('你好')
    expect(sessionSecondaryText({ title: '提交推送', lastUserText: '提交推送' })).toBe('提交推送')
  })

  it('没有最近用户消息时回退到摘要与标题互余', () => {
    expect(sessionSecondaryText({ summary: '摘要', title: '标题' })).toBe('标题')
    expect(sessionSecondaryText({ title: '同一个', summary: '同一个' })).toBe('')
  })

  it('边路任务的列表副标题写回根主会话', () => {
    expect(sessionListRowId(20, (id) => (id === 20 ? '1' : null))).toBe('1')
    expect(sessionListRowId(10, () => null)).toBe('10')
    expect(sessionListRowId('tab-1', () => '1')).toBe('tab-1')
    const updates: Array<{ id: string; text: string }> = []
    const deps = {
      findSideTaskRootKey: (id: number) => (id === 20 ? '1' : null),
      updateSession: (id: string, patch: { lastUserText: string }) => updates.push({ id, text: patch.lastUserText }),
    }
    applySessionListUserPreview(20, '发布', false, deps)
    applySessionListUserPreview(20, '   ', false, deps)
    expect(updates).toEqual([{ id: '1', text: '发布' }])
  })

  it('两条边路同时写副标题时，先失败的那条不会盖掉后写入的', () => {
    let text: string | null = '旧'
    const deps = {
      findSideTaskRootKey: () => '1' as string | null,
      readPreview: () => text,
      updateSession: (_id: string, patch: { lastUserText: string | null }) => { text = patch.lastUserText },
    }
    const first = claimSessionListUserPreview(20, '先发', false, deps)
    const second = claimSessionListUserPreview(21, '后发', false, deps)
    expect(text).toBe('后发')
    first.rollback()
    expect(text).toBe('后发')
    second.rollback()
    expect(text).toBe('旧')
  })

  it('副标题已被别的写入换掉时，失败回滚不再改它', () => {
    let text: string | null = '旧'
    const deps = {
      findSideTaskRootKey: () => '1' as string | null,
      readPreview: () => text,
      updateSession: (_id: string, patch: { lastUserText: string | null }) => { text = patch.lastUserText },
    }
    const claim = claimSessionListUserPreview(20, '边路', false, deps)
    text = '主会话刚发的'
    claim.rollback()
    expect(text).toBe('主会话刚发的')
  })

  it('发送成功后，更早一次失败不会把副标题退回到成功之前', () => {
    let text: string | null = '旧'
    const deps = {
      findSideTaskRootKey: () => '1' as string | null,
      readPreview: () => text,
      updateSession: (_id: string, patch: { lastUserText: string | null }) => { text = patch.lastUserText },
    }
    const first = claimSessionListUserPreview(20, '先发', false, deps)
    const second = claimSessionListUserPreview(21, '后发', false, deps)
    second.commit()
    first.rollback()
    expect(text).toBe('后发')
  })

  it('草稿预览：正文压成一行并截断，只有附件 / 引用时给占位文案', () => {
    expect(draftPreviewText({ text: '  还没发出去的\n想法  ' })).toBe('还没发出去的 想法')
    expect(draftPreviewText({ text: 'a'.repeat(80) })).toHaveLength(60)
    expect(draftPreviewText({ text: '', files: [{ previewUrl: 'blob:x', type: 'image/png' }] })).toBe('图片')
    expect(draftPreviewText({ text: '', files: [{ previewUrl: '', type: 'application/pdf' }] })).toBe('附件')
    expect(draftPreviewText({ text: '', quotes: [{ id: '1', text: 'x', truncated: false }] })).toBe('引用回复')
    expect(draftPreviewText({ text: '' })).toBe('')
    expect(draftPreviewText(null)).toBe('')
  })

  it('刚发出的用户消息：剥 IM 包装与图片 URL，纯图片给「图片」', () => {
    expect(lastUserPreviewText('【用户消息】\n李四：核对这次改动')).toBe('核对这次改动')
    expect(lastUserPreviewText('转成 CAD\n\n[图片 1] https://a/b.png')).toBe('转成 CAD')
    expect(lastUserPreviewText('', true)).toBe('图片')
    expect(lastUserPreviewText('')).toBe('')
  })
})

describe('列表过滤的行文本（技术方案 2026-12-20）', () => {
  it('filterPrimaryText：关键词只命中标题时把标题换到主文本位，命中摘要或都没命中时保持原主文本', () => {
    const session = { title: '登录排查', summary: '一句话总结' }
    expect(filterPrimaryText(session, '')).toBe('一句话总结')
    expect(filterPrimaryText(session, '登录')).toBe('登录排查')
    expect(filterPrimaryText(session, '总结')).toBe('一句话总结')
    expect(filterPrimaryText(session, '不存在')).toBe('一句话总结')
    // 忽略大小写
    expect(filterPrimaryText({ title: 'Fix Login', summary: 'summary' }, 'login')).toBe('Fix Login')
    // 摘要与标题都命中时优先摘要（与原主文本一致）
    expect(filterPrimaryText({ title: '登录甲', summary: '登录乙' }, '登录')).toBe('登录乙')
  })

  it('filterSnippetText：剥掉 IM 段落包装与发送人前缀，压成一行', () => {
    expect(filterSnippetText(null)).toBe('')
    expect(filterSnippetText('【用户消息】\n张三：登录一直\n失败')).toBe('登录一直 失败')
    expect(filterSnippetText('登录一直失败')).toBe('登录一直失败')
  })
})

describe('本地工作区分组设备名（名称后括号内容）', () => {
  it('非 LOCAL 分组与未绑定的旧 LOCAL 分组不显示设备名', () => {
    expect(localGroupDeviceName('CLOUD:/a', [{ targetDeviceId: 'd1', targetDeviceName: 'Mac' }])).toBeNull()
    expect(localGroupDeviceName('LOCAL:/legacy', [{ targetDeviceId: 'd1', targetDeviceName: 'Mac' }])).toBeNull()
    expect(localGroupDeviceName('LOCAL:未设置', [])).toBeNull()
  })

  it('LOCAL_DEV 分组优先用设备清单里的最新名称，缺省回落会话绑定快照', () => {
    expect(localGroupDeviceName('LOCAL_DEV:d1:/home/a', [
      { targetDeviceId: 'd1', targetDeviceName: '旧名字' },
      { targetDeviceId: 'd2', targetDeviceName: '别的设备' },
    ], [{ deviceId: 'd1', deviceName: '书房 Mac' }])).toBe('书房 Mac')
    expect(localGroupDeviceName('LOCAL_DEV:d2:/home/a', [
      { targetDeviceId: 'd1', targetDeviceName: '旧名字' },
      { targetDeviceId: 'd2', targetDeviceName: 'Linux 机' },
    ], [])).toBe('Linux 机')
  })

  it('绑定设备但名称缺失兜底「本地设备」；同名路径不同设备各自成组', () => {
    expect(localGroupDeviceName('LOCAL_DEV:d9:/home/a', [{ targetDeviceId: 'd9', targetDeviceName: null }], [])).toBe('本地设备')
    expect(localGroupDeviceName('LOCAL_DEV:d1:/home/a', [])).toBe('本地设备')
    // key 中的设备 id 不同 → 不会落到同一设备名
    expect(localGroupDeviceName('LOCAL_DEV:d1:/home/a', [], [{ deviceId: 'd1', deviceName: 'ECS' }, { deviceId: 'd2', deviceName: '家里 Ubuntu' }])).toBe('ECS')
    expect(localGroupDeviceName('LOCAL_DEV:d2:/home/a', [], [{ deviceId: 'd1', deviceName: 'ECS' }, { deviceId: 'd2', deviceName: '家里 Ubuntu' }])).toBe('家里 Ubuntu')
  })
})
