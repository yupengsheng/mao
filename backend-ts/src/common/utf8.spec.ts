import { describe, expect, it } from 'vitest';
import { clipByCodePoints, utf8Prefix } from './utf8.js';

describe('utf8Prefix', () => {
  it('keeps a complete multibyte character that fits exactly', () => {
    const source = Buffer.from('你好', 'utf8');
    expect(utf8Prefix(source, source.length)).toBe('你好');
  });

  it('drops an incomplete trailing character instead of emitting U+FFFD', () => {
    const source = Buffer.concat([Buffer.from('a', 'utf8'), Buffer.from('é', 'utf8')]);
    const cut = utf8Prefix(source, source.length - 1);
    expect(cut).toBe('a');
    expect(Buffer.byteLength(cut, 'utf8')).toBeLessThanOrEqual(source.length - 1);
    expect(cut).not.toContain('\uFFFD');
  });

  it('handles cuts in the middle of a three-byte character', () => {
    const source = Buffer.from('你好', 'utf8');
    expect(utf8Prefix(source, 2)).toBe('');
    expect(utf8Prefix(source, 4)).toBe('你');
  });

  it('normalizes invalid limits to an empty prefix', () => {
    const source = Buffer.from('abc', 'utf8');
    expect(utf8Prefix(source, -1)).toBe('');
    expect(utf8Prefix(source, Number.NaN)).toBe('');
  });
});

describe('clipByCodePoints', () => {
  it('returns the source unchanged when it fits', () => {
    expect(clipByCodePoints('abc', 3)).toBe('abc');
    expect(clipByCodePoints('abc', 10)).toBe('abc');
  });

  it('falls back one code unit instead of splitting a surrogate pair', () => {
    expect(clipByCodePoints('a😀b', 2)).toBe('a');
    expect(clipByCodePoints('a😀b', 3)).toBe('a😀');
  });

  it('normalizes negative limits to an empty string', () => {
    expect(clipByCodePoints('abc', -1)).toBe('');
  });
});
