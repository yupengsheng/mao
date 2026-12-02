/**
 * 按 UTF-16 码元上限截断字符串，切点落在代理对中间时回退一个码元。
 * 卡片正文的最后一道兜底不能产生孤立代理（例如 emoji 的高代理）。
 */
export function clipByCodePoints(source: string, maxLength: number): string {
  if (source.length <= maxLength) return source;
  let end = Math.max(0, maxLength);
  const last = end > 0 ? source.charCodeAt(end - 1) : 0;
  if (last >= 0xd800 && last <= 0xdbff) end -= 1;
  return source.slice(0, end);
}
/**
 * 飞书、钉钉进度卡片共用的正文上限（UTF-16 码元）。
 * 为卡片结构和 JSON 转义预留余量，正文统一限制为 6000 个码元。
 */
export const CARD_BODY_MAX = 6000;

/**
 * 超限提示也计入正文预算。两端都有「会话详情」入口，因此提示可以明确引导用户查看完整正文。
 */
export const CARD_TRUNCATE_NOTICE = '\n\n…（正文过长，此处仅展示开头部分，完整内容请点「会话详情」查看）';

/** 段落回退不能丢掉过多正文，否则优先使用行边界。 */
const PARAGRAPH_KEEP_RATIO = 0.6;
/** 行回退不能丢掉过多正文，否则使用 Unicode 安全的硬切。 */
const LINE_KEEP_RATIO = 0.5;

/**
 * 按卡片正文规则安全截断：优先回退到空行，再回退到换行，最后按 Unicode 码点截断。
 * 这样不会切断 Markdown 表格行，也不会留下孤立代理；截断提示始终计入上限。
 */
export function clipCardText(
  source: string,
  max = CARD_BODY_MAX,
  notice = CARD_TRUNCATE_NOTICE,
): string {
  const limit = Number.isFinite(max) ? Math.max(0, Math.trunc(max)) : 0;
  if (source.length <= limit) return source;
  if (limit === 0) return '';

  // 调用链可能先后经过 listener、卡片构建器等多个出口，避免重复追加提示。
  const bare = source.endsWith(notice) ? source.slice(0, source.length - notice.length) : source;
  if (notice.length >= limit) return clipByCodePoints(notice, limit);

  const body = cutAtTextBoundary(bare, limit - notice.length);
  return `${body}${notice}`;
}

function cutAtTextBoundary(text: string, limit: number): string {
  if (limit <= 0) return '';

  const paragraph = text.lastIndexOf('\n\n', limit);
  if (paragraph >= 0 && paragraph >= limit * PARAGRAPH_KEEP_RATIO) {
    return trimTrailingBlank(text.slice(0, paragraph));
  }

  const line = text.lastIndexOf('\n', limit);
  if (line >= 0 && line >= limit * LINE_KEEP_RATIO) {
    return trimTrailingBlank(text.slice(0, line));
  }

  return clipByCodePoints(text, limit);
}

function trimTrailingBlank(value: string): string {
  return value.replace(/\s+$/, '');
}
