import { describe, expect, it } from 'vitest';

/**
 * 2026-11-13 逻辑 BUG 审查的存在性验证用例（对应 docs/code-review/2026-11/2026-11-13-logic-bug-review-01.md）。
 *
 * 惯例同 logic-bug-review-2026-11-04/11：用例按「正确契约」书写，在缺陷代码上真实失败即确认缺陷；
 * 确认后以 `bugIt = it.fails` 固化为 expected-failure 保持 CI 绿色，修复后转正为普通 it 作为回归。
 *
 * 已修复并转正为回归：
 * - BUG-2 weixin splitTextForWeixin 按 code point 累积字节，不再切断代理对
 * - BUG-5 glob_search 不可读子目录跳过续扫（根目录不可读仍整体报错）
 *
 * 后续已修复并转正为回归（2026-12-28）：
 * - BUG-3 admin analytics custom 区间补真实日历日校验（复用 common/json.ts isValidYmd）
 *
 * 仍未修复，以 it.fails 留档（详见 review 文档「复核移除记录」，修复后转正）：
 * - BUG-4 glob_search total_matched 截断口径（与 grep_search 共有的命名/语义问题，需两工具同改）
 *
 * 未引入：BUG-1 outbound_delivery 在途投递行判据用例。其假 repo 按「claim 返回布尔、回写带
 * attemptCount」的新版调度器契约书写，本地 OutboundDeliveryScheduler 仍是 claimToken 口径
 * （claim 返回 claimToken 字符串、各回写多传一个 claimToken），用例无法在本仓库编译运行。
 */
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isValidYmd } from './common/json.js';
import { resolveAnalyticsRange } from './admin/analytics-range.js';
import { splitTextForWeixin } from './weixin/send.service.js';
import { GlobSearchTool } from './harness/tool/impl/glob-search-tool.js';
import { PathSandbox } from './harness/safety/path-sandbox.js';

/** 未修复缺陷的固化：it.fails = expected-failure（CI 绿），修复后转正为普通 it。 */
const bugIt = it.fails;

/** 以 root 运行时 EACCES 类触发不可复现（权限不生效），相关用例跳过。 */
const IS_ROOT = typeof process.getuid === 'function' && process.getuid() === 0;
/** Windows 上 chmod 只清写属性、读权限恒在，chmod(0o000) 造不出「不可读」前提。 */
const CHMOD_EFFECTIVE = process.platform !== 'win32';

// ────────────────────────────────────────────────────────────────────────────
// BUG-2 weixin：字节硬切不落在代理对中间（已修复，回归）
// ────────────────────────────────────────────────────────────────────────────

function isLoneSurrogateChunk(chunk: string): boolean {
  for (let i = 0; i < chunk.length; i++) {
    const code = chunk.charCodeAt(i);
    const isSurrogate = code >= 0xd800 && code <= 0xdfff;
    const paired = isSurrogate && code <= 0xdbff && i + 1 < chunk.length && chunk.charCodeAt(i + 1) >= 0xdc00 && chunk.charCodeAt(i + 1) <= 0xdfff;
    if (isSurrogate && !paired) return true;
    if (isSurrogate && paired) i++; // 跳过低位代理
  }
  return false;
}

describe('BUG-2 splitTextForWeixin 不切断代理对（回归）', () => {
  it('分片必须是合法 UTF-8 文本（不得含孤立代理/往返无损）', () => {
    // 'a😀b' = 1 + 4 + 1 字节；maxBytes=4 时预算恰耗尽在代理对之前
    const chunks = splitTextForWeixin('a😀b', 4);
    for (const chunk of chunks) {
      expect(isLoneSurrogateChunk(chunk), `分片含孤立代理: ${JSON.stringify(chunk)}`).toBe(false);
      expect(Buffer.from(chunk, 'utf8').toString('utf8'), `分片 UTF-8 往返失真: ${JSON.stringify(chunk)}`).toBe(chunk);
    }
    expect(chunks.join('')).toBe('a😀b');
  });
});

// ────────────────────────────────────────────────────────────────────────────
// BUG-3 analytics custom 区间不校验日历日（2026-12-28 已修复，回归）
// ────────────────────────────────────────────────────────────────────────────

describe('BUG-3 analytics custom 区间不校验真实日历日', () => {
  it('2026-02-30 应拒绝（回落默认窗口），而非按溢出日 03-02 漂移', () => {
    // 仓库契约：common/json.ts isValidYmd 明确拒绝 2026-02-30（Date.UTC 溢出到别的日子）
    expect(isValidYmd('2026-02-30')).toBe(false);
    expect(resolveAnalyticsRange('custom', { start: '2026-02-30', end: '2026-02-30' }, '2026-03-10')).toBeNull();
  });
});

// ────────────────────────────────────────────────────────────────────────────
// BUG-4 glob_search total_matched 截断口径（未修复，留档）
// ────────────────────────────────────────────────────────────────────────────

function makeGlobTool(root: string): GlobSearchTool {
  return new GlobSearchTool(new PathSandbox(root));
}

async function runGlob(root: string, args: Record<string, unknown>): Promise<{ files: string[]; truncated?: boolean; total_matched?: number; error?: string }> {
  const tool = makeGlobTool(root);
  const raw = await (tool as unknown as { executeWithWorkspace(json: string, workspace: string | null): Promise<string> })
    .executeWithWorkspace(JSON.stringify(args), null);
  return JSON.parse(raw);
}

describe('BUG-4 glob_search total_matched 截断口径', () => {
  bugIt('截断时 total_matched 应为真实匹配总数，而非返回条数', async () => {
    const root = mkdtempSync(join(tmpdir(), 'glob-bug4-'));
    try {
      for (let i = 0; i < 150; i++) writeFileSync(join(root, `f${i}.txt`), 'x');
      const result = await runGlob(root, { pattern: '*.txt' });
      expect(result.files).toHaveLength(100);
      expect(result.truncated).toBe(true);
      expect(result.total_matched).toBe(150);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

// ────────────────────────────────────────────────────────────────────────────
// BUG-5 glob_search 不可读子目录跳过续扫（已修复，回归）
// ────────────────────────────────────────────────────────────────────────────

describe.skipIf(IS_ROOT)('BUG-5 glob_search 不可读目录容错（回归）', () => {
  it('单个不可读子目录不得让整次搜索丢弃其他结果', async () => {
    const root = mkdtempSync(join(tmpdir(), 'glob-bug5-'));
    try {
      writeFileSync(join(root, 'a.txt'), 'x');
      mkdirSync(join(root, 'locked'));
      writeFileSync(join(root, 'locked', 'b.txt'), 'x');
      chmodSync(join(root, 'locked'), 0o000);

      const result = await runGlob(root, { pattern: '**/*.txt' });
      expect(result.error).toBeUndefined();
      expect(result.files).toContain('a.txt');
    } finally {
      chmodSync(join(root, 'locked'), 0o755);
      rmSync(root, { recursive: true, force: true });
    }
  });

  // chmod(0o000) 造不出不可读前提的平台（Windows）上无意义，跳过。
  it.skipIf(!CHMOD_EFFECTIVE)('根目录本身不可读仍整体报错（不静默返回空结果）', async () => {
    const root = mkdtempSync(join(tmpdir(), 'glob-bug5-root-'));
    chmodSync(root, 0o000);
    try {
      const result = await runGlob(root, { pattern: '*.txt' });
      expect(result.error).toBeDefined();
      expect(result.files).toEqual([]);
    } finally {
      chmodSync(root, 0o755);
      rmSync(root, { recursive: true, force: true });
    }
  });
});

// ────────────────────────────────────────────────────────────────────────────
// BUG-6 zipSkillsForLocal：已随死代码删除（宿主无任何调用方，真实端点走 writeSyncZip 已收口）
// ────────────────────────────────────────────────────────────────────────────
