import { describe, expect, it } from 'vitest';
import { EMOJI_GROUPS, LUCIDE_ICONS } from '../components/app/space-icon';
import { GROUP_DEFAULTS, PALETTE, SPACE_DEFAULTS, iconsForName, pickColor, pickIcon, searchIcons } from './autoStyle';
import { EMOJI_KEYWORDS, LUCIDE_KEYWORDS } from './iconKeywords';
import type { SpaceIcon } from './model';

describe('图标关键词表', () => {
  it('图标库里的每个图标都有关键词，关键词表和默认列表里也没有图标库之外的', () => {
    const emojis = EMOJI_GROUPS.flatMap(([, list]) => list);
    expect(emojis.filter((e) => !EMOJI_KEYWORDS[e])).toEqual([]);
    expect(Object.keys(LUCIDE_ICONS).filter((n) => !LUCIDE_KEYWORDS[n])).toEqual([]);
    expect(Object.keys(LUCIDE_KEYWORDS).filter((n) => !(n in LUCIDE_ICONS))).toEqual([]);
    expect(GROUP_DEFAULTS.filter((n) => !(n in LUCIDE_ICONS))).toEqual([]);
    expect(SPACE_DEFAULTS.filter((e) => !emojis.includes(e))).toEqual([]);
  });
});

describe('搜索图标', () => {
  it('中英文关键词、图标名都能搜到', () => {
    expect(searchIcons('游戏', 'emoji')).toContain('🎮');
    expect(searchIcons('笔记', 'emoji')).toContain('📝');
    expect(searchIcons('game', 'lucide')).toContain('Gamepad2');
    expect(searchIcons('code', 'lucide')).toContain('Code');
    expect(searchIcons('Gamepad', 'lucide')).toEqual(['Gamepad2']);
    expect(searchIcons('不存在的词', 'emoji')).toEqual([]);
  });
});

describe('按名字挑图标', () => {
  it('名字里出现关键词就用对应的图标；英文按单词匹配', () => {
    expect(iconsForName('学习资料', 'emoji')[0]).toBe('📚');
    expect(iconsForName('doc', 'lucide')).toContain('FileText');
    expect(iconsForName('chat', 'lucide')[0]).toBe('MessageCircle');
    // education 里虽然有 cat，但不是一个单词
    expect(iconsForName('education', 'lucide')).not.toContain('Cat');
    expect(iconsForName('flutter-rust', 'lucide')).toEqual([]);
  });

  it('相关图标已被用过时换一个；名字无关时按默认顺序挑没用过的', () => {
    const used: SpaceIcon[] = [{ kind: 'emoji', value: '🎮' }];
    const second = pickIcon('emoji', '游戏', used);
    expect(second.value).not.toBe('🎮');
    expect(searchIcons('游戏', 'emoji')).toContain(second.value);
    expect(pickIcon('lucide', 'flutter-rust', [{ kind: 'lucide', value: 'Folder' }])).toEqual({ kind: 'lucide', value: 'Bookmark' });
  });

  it('连续自动挑，默认列表用完之前不会重复；用完后挑用得最少的', () => {
    const used: SpaceIcon[] = [];
    for (let i = 0; i < SPACE_DEFAULTS.length; i++) used.push(pickIcon('emoji', `空间 ${i}`, used));
    expect(new Set(used.map((u) => u.value)).size).toBe(SPACE_DEFAULTS.length);
    const next = pickIcon('emoji', '再来一个', used);
    expect(next.value).toBe(SPACE_DEFAULTS[0]);
    used.push(next);
    expect(pickIcon('emoji', '再来一个', used).value).toBe(SPACE_DEFAULTS[1]);
  });
});

describe('挑颜色', () => {
  it('依次挑没用过的；Chrome 分组的颜色名和色值视为同一种颜色', () => {
    expect(pickColor([])).toBe(PALETTE[0]);
    expect(pickColor([PALETTE[0]])).toBe(PALETTE[1]);
    // blue 就是 PALETTE[1]
    expect(pickColor([PALETTE[0], 'blue'])).toBe(PALETTE[2]);
    expect(pickColor(['', null, undefined])).toBe(PALETTE[0]);
  });

  it('全都用过后挑用得最少的', () => {
    const all = [...PALETTE, PALETTE[0]];
    expect(pickColor(all)).toBe(PALETTE[1]);
  });
});
