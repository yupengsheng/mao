import { describe, expect, it } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

/**
 * 设计令牌守卫：组件里 `var(--aw-*)` 引用的令牌必须在样式表里有定义。
 * 引用未定义令牌时 CSS 会静默回退（带 fallback）或直接失效（无 fallback，
 * 如 `var(--aw-mono)` 让等宽字体回落系统默认），暗色主题下尤其难发现。
 */

const SRC = join(__dirname)
const TOKEN_DEF = /(--aw-[A-Za-z0-9_-]+)\s*:/g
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
})