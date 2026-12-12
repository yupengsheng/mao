/**
 * 站点根：用于 uploads/releases 等非 /api 资源。
 *
 * 生产单域部署时跟随当前页面 origin；开发 / split-domain 部署回退到 VITE_API_BASE_URL
 * 去掉 `/api/v1` 后的站点根。
 */

const LOCAL_API_BASE = 'http://localhost:9080/api/v1'

function trimSlash(value: string): string {
  return value.replace(/\/+$/, '')
}

/** 测试里 window 可能被 stub 成没有 location 的对象。 */
function currentLocation(): Location | undefined {
  if (typeof window === 'undefined') return undefined
  return window.location
}

/** API 版本根（`.../api/v1`）：拼相对路径（如附件下载地址）时用。 */
export function apiBaseUrl(): string {
  return trimSlash(import.meta.env.VITE_API_BASE_URL || LOCAL_API_BASE)
}

export function siteBaseUrl(): string {
  const location = currentLocation()
  if (location && (location.protocol === 'http:' || location.protocol === 'https:') && location.origin) {
    const basePath = (import.meta.env.BASE_URL || '/').replace(/\/+$/, '')
    return `${location.origin}${basePath}`
  }
  const apiBase = import.meta.env.VITE_API_BASE_URL || LOCAL_API_BASE
  return trimSlash(apiBase.replace(/\/api\/v1\/?$/, ''))
}