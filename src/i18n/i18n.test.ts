import { describe, expect, it, vi, afterEach } from 'vitest';
import { en } from './en';
import { detectLanguage, resolveLanguage } from './runtime';
import { zh } from './zh';

function shape(v: unknown): unknown {
  if (typeof v === 'function') return 'fn';
  if (Array.isArray(v)) return ['array', v.length];
  if (v && typeof v === 'object') {
    return Object.fromEntries(
      Object.entries(v as Record<string, unknown>)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, x]) => [k, shape(x)]),
    );
  }
  return typeof v;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('界面语言', () => {
  it('中英文词典结构完全一致（不会漏翻 key）', () => {
    expect(shape(en)).toEqual(shape(zh));
  });

  it('auto 跟随浏览器语言：中文和英文都能识别，其他语言回退英文', () => {
    vi.stubGlobal('navigator', { languages: ['zh-CN', 'en-US'], language: 'zh-CN' });
    expect(detectLanguage()).toBe('zh');
    vi.stubGlobal('navigator', { languages: ['en-US'], language: 'en-US' });
    expect(detectLanguage()).toBe('en');
    vi.stubGlobal('navigator', { languages: ['fr-FR', 'en-GB'], language: 'fr-FR' });
    expect(detectLanguage()).toBe('en');
    vi.stubGlobal('navigator', { languages: ['fr-FR'], language: 'fr-FR' });
    expect(detectLanguage()).toBe('en');
  });

  it('显式选择优先于浏览器语言', () => {
    vi.stubGlobal('navigator', { languages: ['zh-CN'], language: 'zh-CN' });
    expect(resolveLanguage('en')).toBe('en');
    vi.stubGlobal('navigator', { languages: ['en-US'], language: 'en-US' });
    expect(resolveLanguage('zh')).toBe('zh');
    expect(resolveLanguage('auto')).toBe('en');
  });
});
