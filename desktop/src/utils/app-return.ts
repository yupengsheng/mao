/**
 * 飞书 OAuth 授权在外部系统浏览器完成后，回调页把 Mao 安卓壳拉回前台用的 deep link。
 * 登录结果由 App 内登录页轮询获取，这个链接只负责把任务带回前台，不通过深链传递认证参数
 * （MainActivity singleTask，VIEW intent 经 onNewIntent 复用现有实例）。
 * AndroidManifest 的 intent-filter 只声明 mao scheme，任意 mao:// 路径都命中；
 * 壳只解析 mao://tasks/{sessionId}（见 composables/useAppDeepLink.ts），mao://return 不在其中。
 */
export const APP_RETURN_DEEP_LINK = 'mao://return'

/** Android 回调页显示返回 App 卡片，其他平台保留原有跳转。 */
export function isAndroidBrowser(userAgent: string = navigator.userAgent): boolean {
  return /Android/i.test(userAgent)
}
