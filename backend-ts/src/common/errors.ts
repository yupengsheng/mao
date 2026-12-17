/**
 * 未知异常 → 可展示文本。
 * 只做字符串化，不判断空串、不脱敏——需要空值回退的调用方自行 `|| '…'`。
 */
export function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
