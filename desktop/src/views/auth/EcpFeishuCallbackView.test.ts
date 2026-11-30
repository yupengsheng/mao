// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as Vue from 'vue'
import { createApp, nextTick, type App } from 'vue'
import { parse, compileScript } from '@vue/compiler-sfc'
import { compile } from '@vue/compiler-dom'

vi.mock('vue', async (importOriginal) => ({
  ...await importOriginal<Record<string, unknown>>(),
  useSSRContext: () => ({ modules: new Set() }),
}))

const captured = vi.hoisted(() => ({
  route: { query: {} as Record<string, string | undefined> },
  replace: vi.fn(async (_target: string): Promise<void> => undefined),
  post: vi.fn(),
  applyLogin: vi.fn(async (_data: unknown): Promise<void> => undefined),
  error: vi.fn(),
}))

vi.mock('vue-router', () => ({
  useRoute: () => captured.route,
  useRouter: () => ({ replace: captured.replace }),
}))
vi.mock('element-plus', () => ({ ElMessage: { error: captured.error } }))
vi.mock('../../api', () => ({ api: { post: captured.post } }))
vi.mock('../../stores/auth', () => ({
  useAuthStore: () => ({ applyLogin: captured.applyLogin }),
}))

import EcpFeishuCallbackView from './EcpFeishuCallbackView.vue'

// 与现有组件测试一致，给 Vitest 的 SSR SFC 编译结果补客户端 render。
const descriptor = parse(readFileSync(join(process.cwd(), 'src/views/auth/EcpFeishuCallbackView.vue'), 'utf8')).descriptor
const script = compileScript(descriptor, { id: 'ecp-feishu-callback' })
const compiled = compile(descriptor.template!.content, {
  mode: 'function',
  prefixIdentifiers: true,
  bindingMetadata: script.bindings,
})
const CallbackPanel = {
  ...(EcpFeishuCallbackView as object),
  render: new Function('Vue', compiled.code)(Vue),
}

const login = { accessToken: 'browser-access-token', refreshToken: 'browser-refresh-token', user: { id: 1 } }
let app: App | undefined
let root: HTMLDivElement

function mount() {
  root = document.createElement('div')
  document.body.appendChild(root)
  app = createApp(CallbackPanel)
  app.mount(root)
}

async function flush() {
  for (let i = 0; i < 8; i++) {
    await Promise.resolve()
    await nextTick()
  }
}

function useAndroid() {
  vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (Linux; Android 14) Chrome/119.0' })
}

beforeEach(() => {
  vi.resetAllMocks()
  captured.route.query = { state: 'oauth-state', code: 'oauth-code' }
  captured.post.mockResolvedValue({ data: login })
  vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)' })
})

afterEach(() => {
  app?.unmount()
  app = undefined
  document.body.replaceChildren()
  vi.unstubAllGlobals()
})

describe('EcpFeishuCallbackView', () => {
  it('Android 完成现有换票和登录后显示固定深链，不自动跳转；可在浏览器继续', async () => {
    useAndroid()
    captured.route.query.redirect = '/tasks/42?tab=chat'
    mount()
    await flush()

    expect(document.title).toBe('飞书登录 · Mao')
    expect(captured.post).toHaveBeenCalledExactlyOnceWith('/auth/ecp/feishu/callback', { state: 'oauth-state', code: 'oauth-code' })
    expect(captured.applyLogin).toHaveBeenCalledExactlyOnceWith(login)
    expect(captured.replace).not.toHaveBeenCalled()
    const link = root.querySelector<HTMLAnchorElement>('a.return-btn')
    expect(link?.textContent).toBe('返回 Mao App')
    expect(link?.getAttribute('href')).toBe('mao://return')
    expect(root.textContent).toContain('请手动切换回 Mao App')
    for (const secret of ['oauth-state', 'oauth-code', login.accessToken, login.refreshToken]) {
      expect(root.innerHTML).not.toContain(secret)
    }

    root.querySelector<HTMLAnchorElement>('.return-link')!.click()
    await flush()
    expect(captured.replace).toHaveBeenCalledExactlyOnceWith('/tasks/42?tab=chat')
    expect(root.querySelector('.return-card')).toBeNull()
  })

  it('登录信息尚未应用时不提前显示返回链接', async () => {
    useAndroid()
    let finishLogin!: () => void
    captured.applyLogin.mockImplementationOnce(() => new Promise<void>(resolve => { finishLogin = resolve }))
    mount()
    await flush()
    expect(captured.applyLogin).toHaveBeenCalledOnce()
    expect(root.querySelector('.return-btn')).toBeNull()
    expect(captured.replace).not.toHaveBeenCalled()

    finishLogin()
    await flush()
    expect(root.querySelector('.return-btn')?.getAttribute('href')).toBe('mao://return')
  })

  it.each(['https://evil.example/path', '//evil.example', '/admin/settings', '/login'])('Android 浏览器兜底继续使用安全回跳校验：%s', async redirect => {
    useAndroid()
    captured.route.query.redirect = redirect
    mount()
    await flush()
    root.querySelector<HTMLAnchorElement>('.return-link')!.click()
    await flush()
    expect(captured.replace).toHaveBeenCalledExactlyOnceWith('/')
  })

  it.each([
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)',
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)',
  ])('非 Android 保留原有成功后直接跳转：%s', async userAgent => {
    vi.stubGlobal('navigator', { userAgent })
    captured.route.query.redirect = '/tasks/42'
    mount()
    await flush()
    expect(captured.applyLogin).toHaveBeenCalledExactlyOnceWith(login)
    expect(captured.replace).toHaveBeenCalledExactlyOnceWith('/tasks/42')
    expect(root.querySelector('.return-btn')).toBeNull()
  })

  it.each([{ state: 'st' }, { code: 'code' }, {}])('缺少授权参数时沿用回登录页和错误提示：%j', async query => {
    useAndroid()
    captured.route.query = query
    mount()
    await flush()
    expect(captured.post).not.toHaveBeenCalled()
    expect(captured.applyLogin).not.toHaveBeenCalled()
    expect(captured.error).toHaveBeenCalledWith('飞书回调参数不完整')
    expect(captured.replace).toHaveBeenCalledExactlyOnceWith('/login')
    expect(root.querySelector('.return-btn')).toBeNull()
  })

  it.each(['callback', 'applyLogin'])('Android 登录失败时不显示成功卡片：%s', async step => {
    useAndroid()
    const error = { response: { data: { message: '授权已过期' } } }
    if (step === 'callback') captured.post.mockRejectedValueOnce(error)
    else captured.applyLogin.mockRejectedValueOnce(error)
    mount()
    await flush()
    expect(captured.error).toHaveBeenCalledWith('授权已过期')
    expect(captured.replace).toHaveBeenCalledExactlyOnceWith('/login')
    expect(root.querySelector('.return-btn')).toBeNull()
    expect(root.textContent).toContain('登录失败')
  })
})
