import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const source = readFileSync(new URL('./TopNav.vue', import.meta.url), 'utf8')

describe('安卓更新弹窗重试行为', () => {
  it('强制安装失败后先清理弹窗守卫，再重新弹出', () => {
    const start = source.indexOf('async function confirmAndroidUpdate()')
    const end = source.indexOf('\nasync function confirmInstallUpdate()', start)
    expect(start).toBeGreaterThanOrEqual(0)
    expect(end).toBeGreaterThan(start)
    const body = source.slice(start, end)

    expect(body).toContain('if (forced && !result?.success)')
    expect(body).toContain('repromptForced = true')
    expect(body.indexOf('androidUpdatePromptVisible = false')).toBeLessThan(
      body.lastIndexOf('void confirmAndroidUpdate()'),
    )
  })

  it('安卓顶栏已有更新时先刷新清单，再打开最新提示', () => {
    const start = source.indexOf('  if (appUpdateAvailable.value) {')
    const end = source.indexOf('\n  if (hasUpdate.value)', start)
    expect(start).toBeGreaterThanOrEqual(0)
    expect(end).toBeGreaterThan(start)
    const body = source.slice(start, end)

    expect(body).toContain('await checkAppUpdate()')
    expect(body.indexOf('await checkAppUpdate()')).toBeLessThan(body.indexOf('void confirmAndroidUpdate()'))
  })
})
