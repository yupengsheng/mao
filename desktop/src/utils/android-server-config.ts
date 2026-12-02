import { isAndroidCapacitor } from './capacitor'

export interface AndroidServerInfo {
  serverBaseUrl: string
  allowHttp: boolean
  shellVersionCode?: number
  shellVersionName?: string
}

interface ServerConfigPlugin {
  get(): Promise<AndroidServerInfo>
  openPicker(): Promise<{ changed: boolean }>
}

/** 安卓壳 ServerConfig 插件访问入口；旧 APK 没有插件时返回 null。 */
export function getAndroidServerConfigPlugin(): ServerConfigPlugin | null {
  if (!isAndroidCapacitor()) return null
  try {
    return (window as any).Capacitor?.Plugins?.ServerConfig ?? null
  } catch {
    return null
  }
}
