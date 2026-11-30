/**
 * 飞书 OAuth 在外部浏览器完成后，仅把 Mao 安卓壳拉回前台。
 * 登录结果由 App 内现有轮询获取，不通过深链传递认证参数。
 * 与 AndroidManifest.xml 的 mao scheme、后端飞书回调页保持一致。
 */
export const APP_RETURN_DEEP_LINK = 'mao://return'

/** Android 回调页显示返回 App 卡片，其他平台保留原有跳转。 */
export function isAndroidBrowser(userAgent: string = navigator.userAgent): boolean {
  return /Android/i.test(userAgent)
}
