import { describe, expect, it } from 'vitest'
import { draftPreviewText, lastUserPreviewText, sessionPrimaryText, sessionSecondaryText } from './sidebarVisual'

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