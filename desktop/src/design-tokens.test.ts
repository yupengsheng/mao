// 设计令牌守卫：组件里引用的每个 --aw-* 必须真的在 style.css 定义过（令牌定义扫描同时收
// 集 --aw-* 与 --panel-* 两层，引用守护按本地组件的写法口径只看 --aw-*）。
//
// 背景（0.0.515 修复的用户可见 bug）：`设置 → 服务器` 的状态卡写成
// `background: var(--aw-bg, #fbfbfc)`，而 `--aw-bg` 从未定义——回退值恒生效，
// 暗色主题下这张卡渲染成近纯白，配暗色文字既刺眼又读不清。亮色主题下回退值
// 恰好接近羊皮纸底，所以只在暗色档暴露。
//
// 这类 bug 静态可判、挂载组件测不出来（jsdom 的 getComputedStyle 不解析 var()），
// 因此这里用全仓扫描：任何 .vue / .css 引用了未定义令牌就失败——带回退值的写法
// 同样算失败，回退值正是掩盖问题的元凶。
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * 设计令牌守卫：组件里 `var(--aw-*)` 引用的令牌必须在样式表里有定义。
 * 引用未定义令牌时 CSS 会静默回退（带 fallback）或直接失效（无 fallback，
 * 如 `var(--aw-mono)` 让等宽字体回落系统默认），暗色主题下尤其难发现。
 */

const SRC = join(__dirname)
const TOKEN_DEF = /(--(?:aw|panel)-[A-Za-z0-9_-]+)\s*:/g
const TOKEN_USE = /var\(\s*(--aw-[A-Za-z0-9_-]+)/g

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) {
      // 测试文件与快照不参与守护：它们可能故意引用历史令牌做断言
      if (entry === 'node_modules' || entry === '__snapshots__') continue
      walk(full, out)
    } else if (/\.(vue|css|scss)$/.test(entry)) {
      out.push(full)
    }
  }
  return out
}

function tokens(source: string): string[] {
  return [...source.matchAll(TOKEN_USE)].map(m => m[1])
}

describe('设计令牌守卫', () => {
  const files = walk(SRC)
  const defined = new Set<string>()
  for (const file of files) {
    for (const match of readFileSync(file, 'utf-8').matchAll(TOKEN_DEF)) {
      defined.add(match[1])
    }
  }

  it('样式表至少定义了核心令牌（守卫自身有效性）', () => {
    expect(defined.has('--aw-primary')).toBe(true)
    expect(defined.has('--aw-font-mono')).toBe(true)
    expect(defined.has('--aw-tracking-body')).toBe(true)
  })

  it('组件引用的每个 --aw-* 令牌都有定义', () => {
    const missing = new Map<string, string[]>()
    for (const file of files) {
      for (const token of tokens(readFileSync(file, 'utf-8'))) {
        if (defined.has(token)) continue
        const list = missing.get(token) ?? []
        list.push(file.slice(SRC.length + 1))
        missing.set(token, list)
      }
    }
    expect([...missing.entries()].map(([token, where]) => `${token} ← ${where.join(', ')}`)).toEqual([])
  })

  it('设置 → 服务器状态卡底色用随主题切换的 --aw-surface', () => {
    const view = readFileSync(join(SRC, 'views/settings/ServerSettingsView.vue'), 'utf8')
    const rule = view.slice(view.indexOf('.status-card {'))
    const body = rule.slice(0, rule.indexOf('}'))
    expect(body).toContain('background: var(--aw-surface)')
    // 亮色回退值会盖掉暗色主题
    expect(body).not.toMatch(/var\(\s*--aw-(bg|canvas)\b[^)]*,\s*#/)
  })
})