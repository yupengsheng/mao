import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { APP_RETURN_DEEP_LINK, isAndroidBrowser } from './app-return'

afterEach(() => vi.unstubAllGlobals())

describe('isAndroidBrowser', () => {
  it.each([
    ['Mozilla/5.0 (Linux; Android 13; Pixel 7) Chrome/119.0 Mobile Safari/537.36', true],
    ['Mozilla/5.0 (Linux; android 14) Chrome/119.0', true],
    ['Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/119.0 Safari/537.36', false],
    ['Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile/15E148 Safari/604.1', false],
    ['', false],
  ])('按 UA 分流：%s', (userAgent, expected) => {
    expect(isAndroidBrowser(userAgent)).toBe(expected)
  })

  it('默认读取浏览器 navigator.userAgent', () => {
    vi.stubGlobal('navigator', { userAgent: 'Android 14' })
    expect(isAndroidBrowser()).toBe(true)
  })
})

describe('APP_RETURN_DEEP_LINK', () => {
  it('固定唤起链接不承载认证参数', () => {
    const link = new URL(APP_RETURN_DEEP_LINK)
    expect(APP_RETURN_DEEP_LINK).toBe('mao://return')
    expect(link.search).toBe('')
    expect(link.hash).toBe('')
  })

  it('Manifest 在 singleTask MainActivity 上注册可从浏览器打开的 mao scheme', () => {
    const manifest = readFileSync(new URL('../../../android/android/app/src/main/AndroidManifest.xml', import.meta.url), 'utf8')
    const activity = manifest.match(/<activity\b[^>]*android:name="\.MainActivity"[\s\S]*?<\/activity>/)?.[0]
    expect(activity).toBeDefined()
    expect(activity).toContain('android:launchMode="singleTask"')
    expect(activity).toContain('android:exported="true"')
    const filter = activity?.match(/<intent-filter>[\s\S]*?<\/intent-filter>/g)
      ?.find(value => value.includes('android.intent.action.VIEW'))
    expect(filter).toContain('android.intent.category.DEFAULT')
    expect(filter).toContain('android.intent.category.BROWSABLE')
    expect(filter).toContain(`android:scheme="${new URL(APP_RETURN_DEEP_LINK).protocol.slice(0, -1)}"`)
    expect(filter).not.toContain('android:host=')
    expect(filter).not.toContain('android:path')
  })
})
