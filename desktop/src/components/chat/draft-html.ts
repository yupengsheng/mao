import { markedTextToEditorHtml } from '../../utils/editor-tags'

const HAS_HTML_TAG = /<[a-z][^>]*>/i

/** 将纯文本安全地包装成编辑器 HTML，并保留换行与空行。 */
export function htmlFromPlainDraft(text: string): string {
  return `<p>${markedTextToEditorHtml(text)}</p>`
}

/**
 * 草稿历史上可能把纯文本直接写进 html 字段。setContent 会把其中的换行
 * 当成 HTML 空白折成空格，因此恢复前必须把这种形态重新转换成 HTML。
 */
export function coerceDraftHtml(html: string, text: string): string {
  // html === text 是旧版纯文本草稿的明确形态，即使文本本身包含类似标签的内容，
  // 也必须走转义路径，不能把用户输入当成 HTML。
  if (html && html !== text && HAS_HTML_TAG.test(html)) return html
  const source = text || html
  if (!source) return html
  return htmlFromPlainDraft(source)
}

/**
 * 选择卸载时应保存的 HTML：优先使用仍然有效的编辑器序列化结果；
 * 编辑器已销毁时只沿用与当前纯文本对应的既有 HTML，否则安全地重新合成。
 */
export function resolveDraftHtml(options: {
  liveHtml: string | null
  plainText: string
  storedHtml?: string
  storedText?: string
}): string {
  if (options.liveHtml != null) return options.liveHtml
  const storedHtml = options.storedHtml ?? ''
  if (
    storedHtml &&
    storedHtml !== options.plainText &&
    options.storedText === options.plainText &&
    HAS_HTML_TAG.test(storedHtml)
  ) {
    return storedHtml
  }
  return htmlFromPlainDraft(options.plainText)
}
