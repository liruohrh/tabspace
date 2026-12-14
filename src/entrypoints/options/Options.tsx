import { ArrowUpDown, Bug, Download, Keyboard, LayoutPanelLeft, Palette, Recycle, Settings2, Sparkles, Upload } from 'lucide-react';
import { motion } from 'motion/react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { useDialogs } from '@/components/app/dialogs';
import { SpaceIconView } from '@/components/app/space-icon';
import { ChoiceSelect, NumberField, SettingRow } from '@/components/app/setting-row';
import { ColorModeTabs, ThemePicker } from '@/components/app/theme-picker';
import { spring } from '@/components/motion/springs';
import { usePageEntrance } from '@/components/motion/usePageEntrance';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Separator } from '@/components/ui/separator';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import type { Space } from '@/core/model';
import { db } from '@/core/db';
import { type LinkImportData, parseOneTabHtml } from '@/core/linkImport';
import { sortSpaces } from '@/core/order';
import { call } from '@/core/messages';
import { type FirstAskKey, type Settings, type SortMode, loadSettings, replaceSettings, saveSettings } from '@/core/settings';
import { useLiveQuery } from 'dexie-react-hooks';
import { useSettings } from '@/hooks/useSettings';
import { t } from '@/i18n/zh';
import { cn } from '@/lib/utils';

const ASK_UNSET = '（未设置：首次遇到时询问）';

const SORT_OPTIONS: [SortMode, string][] = [
  ['custom', '自定义（拖拽排序）'],
  ['name', '按名称'],
  ['recent', '按最近使用（最近的在前）'],
];

function download(name: string, data: unknown) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

const SECTIONS = [
  { id: 'appearance', title: '外观', icon: Palette },
  { id: 'first-ask', title: '首次询问的选择', icon: Sparkles },
  { id: 'ui', title: '界面', icon: LayoutPanelLeft },
  { id: 'sort', title: '排序', icon: ArrowUpDown },
  { id: 'tabs', title: '标签行为', icon: Settings2 },
  { id: 'reclaim', title: '自动回收', icon: Recycle },
  { id: 'shortcuts', title: '快捷入口', icon: Keyboard },
  { id: 'debug', title: '调试', icon: Bug },
  { id: 'data', title: '导入 / 导出', icon: Download },
] as const;
type SectionId = (typeof SECTIONS)[number]['id'];

function Section({ id, title, desc, children }: { id: SectionId; title: string; desc?: ReactNode; children: ReactNode }) {
  const Icon = SECTIONS.find((s) => s.id === id)!.icon;
  return (
    <Card id={id} data-enter className="scroll-mt-6 gap-4 shadow-soft">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-sm">
          <span className="flex size-6 items-center justify-center rounded-md bg-accent text-accent-foreground">
            <Icon className="size-3.5" />
          </span>
          {title}
        </CardTitle>
        {desc && <CardDescription className="text-xs">{desc}</CardDescription>}
      </CardHeader>
      <CardContent className="flex flex-col divide-y">{children}</CardContent>
    </Card>
  );
}

/** 左侧目录：当前看到的分区高亮（高亮块是共享元素，滚动时滑动） */
function Toc({ active }: { active: SectionId }) {
  return (
    <nav className="sticky top-8 hidden w-44 shrink-0 flex-col gap-0.5 self-start md:flex" data-enter>
      {SECTIONS.map(({ id, title, icon: Icon }) => (
        <a
          key={id}
          href={`#${id}`}
          onClick={(e) => {
            e.preventDefault();
            document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }}
          className={cn('relative flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-[13px] transition-colors', active === id ? 'text-foreground' : 'text-muted-foreground hover:text-foreground')}
        >
          {active === id && <motion.span layoutId="toc" transition={spring.snappy} className="absolute inset-0 rounded-lg bg-muted" />}
          <Icon className="relative size-3.5" />
          <span className="relative">{title}</span>
        </a>
      ))}
    </nav>
  );
}

/** ready：分区渲染出来之后才能观察（设置读取完之前页面是空的） */
function useScrollSpy(ready: boolean) {
  const [active, setActive] = useState<SectionId>('appearance');
  useEffect(() => {
    if (!ready) return;
    const io = new IntersectionObserver(
      (list) => {
        const top = list.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
        if (top) setActive(top.target.id as SectionId);
      },
      { rootMargin: '-10% 0px -70% 0px' },
    );
    for (const s of SECTIONS) {
      const el = document.getElementById(s.id);
      if (el) io.observe(el);
    }
    return () => io.disconnect();
  }, [ready]);
  return active;
}

export function Options() {
  const dialogs = useDialogs();
  const s = useSettings();
  const [rules, setRules] = useState<string | null>(null);
  /** 侧边栏当前在哪一边：Chrome 140+ 才能读取，插件无法修改，只能引导到 Chrome 设置 */
  const [side, setSide] = useState<'left' | 'right' | 'unknown'>('unknown');
  const fileRef = useRef<HTMLInputElement>(null);
  const spaces = useLiveQuery(() => db.spaces.toArray(), []) ?? [];
  const pinnedSpaces = sortSpaces(spaces, s?.spaceSort ?? 'custom');
  const scope = useRef<HTMLDivElement>(null);
  const active = useScrollSpy(!!s);
  usePageEntrance(scope, [!!s]);

  useEffect(() => {
    const read = () => {
      chrome.sidePanel
        .getLayout?.()
        .then((l) => setSide(l.side))
        .catch(() => setSide('unknown'));
    };
    read();
    // 从 Chrome 设置页切回来时刷新
    window.addEventListener('focus', read);
    return () => window.removeEventListener('focus', read);
  }, []);

  if (!s) return null;
  const set = (p: Partial<Settings>) => void saveSettings(p);
  const rulesText = rules ?? s.keepAliveRules.join('\n');
  const askOpts = (k: FirstAskKey) =>
    [['', ASK_UNSET], ...Object.entries(t.firstAsk[k]).filter(([v]) => v !== 'title').map(([v, l]) => [v, (l as string[])[0]])] as [string, string][];

  const stamp = new Date().toISOString().slice(0, 10);
  const exportWhat = async (what: 'settings' | 'data' | 'all') => {
    const out: Record<string, unknown> = { format: 'tabspace-bundle', version: 1 };
    if (what !== 'data') out.settings = s;
    if (what !== 'settings') out.data = await call('exportData');
    download(`tabspace-${what}-${stamp}.json`, out);
  };

  const fail = (e: unknown) => toast.error('导入失败：' + (e as Error).message);
  const importLinks = async (data: LinkImportData) => {
    try {
      const r = await call('importLinks', data);
      toast.success(t.importLinks.done(r.spaces, r.groups, r.entries, r.skipped));
    } catch (e) {
      fail(e);
    }
  };

  const importFile = async (file: File) => {
    const text = await file.text();
    // OneTab 导出的 HTML：每个记录变成一个 Space，记录里的分组变成分组
    if (/\.html?$/i.test(file.name) || /^\s*(?:<!doctype html|<html[\s>])/i.test(text)) {
      try {
        const data = parseOneTabHtml(text);
        if (!data.spaces.length) return void toast(t.importLinks.empty);
        await importLinks(data);
      } catch (e) {
        fail(e);
      }
      return;
    }
    let json: {
      format?: string;
      settings?: unknown;
      data?: Parameters<typeof call<'importData'>>[1];
      spaces?: LinkImportData['spaces'];
    };
    try {
      json = JSON.parse(text);
    } catch {
      return void toast.error('文件不是有效的 JSON，也不是 OneTab 导出的 HTML');
    }
    if (json.format === 'tabspace-links') {
      if (!Array.isArray(json.spaces)) return void toast.error('tabspace-links 文件里缺少 spaces');
      return importLinks({ spaces: json.spaces });
    }
    if (json.format !== 'tabspace-bundle') return void toast.error('不是 tabspace 导出的文件');
    if (json.settings) {
      await replaceSettings(json.settings);
      setRules((await loadSettings()).keepAliveRules.join('\n'));
    }
    if (json.data) {
      const mode = await dialogs.choose('如何导入条目数据？', [
        { value: 'merge', label: '合并', desc: '保留现有数据，只添加文件中没有的 Space / 分组 / 条目。' },
        { value: 'replace', label: '覆盖', desc: '清空现有数据后导入；当前开着的标签会尽量对应到导入的条目，否则进入临时区。' },
      ]);
      if (!mode) return void toast(json.settings ? '已导入设置，未导入数据' : '已取消');
      try {
        const r = await call('importData', json.data, mode as 'merge' | 'replace');
        toast.success(`已导入：${r.spaces} 个 Space，${r.entries} 个条目${json.settings ? '，以及设置' : ''}`);
      } catch (e) {
        fail(e);
      }
    } else toast.success('已导入设置');
  };

  const togglePin = async (sp: Space) => {
    if (!s) return;
    if (!sp.pinned && spaces.filter((x) => x.pinned).length >= s.spaceBarFixedMax) return void toast.error(t.pinLimit(s.spaceBarFixedMax));
    await call('updateSpace', sp.id, { pinned: !sp.pinned });
  };

  const togglePalette = async (on: boolean) => {
    if (on) {
      const granted = await chrome.permissions.request({ origins: ['<all_urls>'] });
      if (!granted) return void toast.error('未授予网页访问权限，浮层面板无法启用');
    }
    set({ paletteEnabled: on });
  };

  return (
    <div ref={scope} className="min-h-screen bg-surface/60 px-4 py-8">
      <div className="mx-auto flex max-w-4xl gap-8">
        <Toc active={active} />
        <div className="flex min-w-0 flex-1 flex-col gap-5">
          <header data-enter className="flex items-center gap-3">
            <img src="/icon/48.png" alt="" className="size-9 rounded-xl shadow-soft" />
            <div>
              <h1 className="text-lg font-semibold tracking-tight">tabspace 设置</h1>
              <p className="text-xs text-muted-foreground">设置会通过 Chrome 账号同步；所有选项都可以导入导出。</p>
            </div>
          </header>

          <Section id="appearance" title="外观" desc="每个配色主题都有浅色和深色两套。切换时立即生效，所有打开的 tabspace 页面都会跟着变。">
            <div className="pb-4">
              <ThemePicker value={s.theme} />
            </div>
            <SettingRow label="明暗" hint="跟随系统时，系统切换深浅色，界面也跟着切换。">
              <ColorModeTabs value={s.colorMode} />
            </SettingRow>
          </Section>

          <Section id="first-ask" title="首次询问的选择" desc="这些行为因人而异，第一次遇到时会在侧边栏询问；在这里可以改，也可以清空让它重新询问。">
            <SettingRow label={t.startupRestoreSetting} hint={t.startupRestoreSettingHint}>
              <ChoiceSelect value={s.startupRestore} options={askOpts('startupRestore') as [Settings['startupRestore'] & string, string][]} onChange={(v) => set({ startupRestore: v })} />
            </SettingRow>
            <SettingRow label="切换 Space 时" hint="关闭：标签栏只留当前 Space，切回时恢复并切到目标 Space 的标签；保持：只切换侧边栏，当前标签不变。">
              <ChoiceSelect value={s.spaceSwitchMode} options={askOpts('spaceSwitchMode') as [Settings['spaceSwitchMode'] & string, string][]} onChange={(v) => set({ spaceSwitchMode: v })} />
            </SettingRow>
            <SettingRow label="从分组页面点链接新开的标签">
              <ChoiceSelect value={s.linkOpenTarget} options={askOpts('linkOpenTarget') as [Settings['linkOpenTarget'] & string, string][]} onChange={(v) => set({ linkOpenTarget: v })} />
            </SettingRow>
            <SettingRow label="打开已存在的网址时">
              <ChoiceSelect value={s.duplicateAction} options={askOpts('duplicateAction') as [Settings['duplicateAction'] & string, string][]} onChange={(v) => set({ duplicateAction: v })} />
            </SettingRow>
          </Section>

          <Section id="ui" title="界面">
            <SettingRow label="界面位置" hint="侧边栏：常驻窗口一侧，最小宽度由 Chrome 决定。固定标签页：像 OneTab 一样钉在每个窗口标签栏的最左边，不占网页宽度，用工具栏图标或 Alt+T 切过去。">
              <ChoiceSelect
                value={s.uiMode}
                options={[
                  ['sidepanel', '侧边栏'],
                  ['pinnedTab', '固定标签页（像 OneTab）'],
                  ['both', '两者都用'],
                ]}
                onChange={(v) => set({ uiMode: v ?? 'sidepanel' })}
              />
            </SettingRow>
            <SettingRow label="Space 栏显示" hint="顶部 Space 栏里每个 Space 显示什么。当前 Space 只显示图标，因为下面的标题行已经写了它的名字。">
              <ChoiceSelect
                value={s.spaceBarLabel}
                options={[
                  ['name', '图标 + 名字'],
                  ['initial', '图标 + 名字的第一个字'],
                  ['none', '只显示图标'],
                ]}
                onChange={(v) => set({ spaceBarLabel: v ?? 'name' })}
              />
            </SettingRow>
            <SettingRow
              label="Space 栏布局"
              hint="滚动：所有 Space 横向排列，放不下时用滚轮或触控板滚动。固定：把固定的 Space 排成多行网格（没固定过时先显示前几个），其余收进「更多」。两种布局里都有「更多」，可以搜索、切换所有 Space，也能新建。"
            >
              <ChoiceSelect
                value={s.spaceBarLayout}
                options={[
                  ['scroll', '横向滚动'],
                  ['fixed', '固定显示'],
                ]}
                onChange={(v) => set({ spaceBarLayout: v ?? 'scroll' })}
              />
            </SettingRow>
            <SettingRow label="固定显示数量上限" hint="固定布局最多显示几个 Space；超出的仍可以在「更多」里找到。">
              <NumberField value={s.spaceBarFixedMax} onChange={(v) => set({ spaceBarFixedMax: Math.min(9, Math.max(1, v)) })} suffix="个" />
            </SettingRow>
            <div className="py-3">
              <div className="text-[13px] font-medium">固定的 Space</div>
              <div className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
                固定布局里显示在 Space 栏上。也可以直接在 Space 图标的右键菜单，或 Space 栏右侧「更多」里点图钉切换。
              </div>
              <div className="mt-2 flex flex-col gap-1">
                {pinnedSpaces.map((sp) => (
                  <div key={sp.id} className="flex items-center gap-2 rounded-md border border-border/60 px-2 py-1.5">
                    <SpaceIconView space={sp} size={16} />
                    <span className="min-w-0 flex-1 truncate text-[13px]">{sp.name}</span>
                    <Switch checked={!!sp.pinned} onCheckedChange={() => void togglePin(sp)} />
                  </div>
                ))}
                {!pinnedSpaces.length && <div className="text-xs text-muted-foreground">还没有 Space。</div>}
              </div>
            </div>
            <SettingRow
              label="长列表虚拟滚动"
              hint="默认关闭：所有条目都渲染，拖拽时其他条目会平滑让位，也能用键盘拖拽。条目上万、觉得卡时再开启：只渲染看得见的行，拖拽改用浏览器原生方式（没有让位动画）。"
            >
              <Switch checked={s.virtualList} onCheckedChange={(v) => set({ virtualList: v })} />
            </SettingRow>
            <SettingRow
              label="侧边栏在左还是右"
              hint={
                <>
                  当前：
                  <Badge variant="secondary" className="mx-0.5 h-4 px-1.5 text-[11px]">
                    {side === 'left' ? '左侧' : side === 'right' ? '右侧' : '未知（需要 Chrome 140 及以上才能读取）'}
                  </Badge>
                  。Chrome 不允许插件修改侧边栏位置，需要在 Chrome 的「外观」设置里改「侧边栏位置」。
                </>
              }
            >
              <Button variant="outline" size="sm" onClick={() => chrome.tabs.create({ url: 'chrome://settings/appearance' })}>
                去 Chrome 设置修改
              </Button>
            </SettingRow>
          </Section>

          <Section id="sort" title="排序" desc="除了拖拽出来的自定义顺序，也可以按名称或最近使用自动排序；侧边栏和 Chrome 标签栏的顺序会一起跟着变。切换成自动排序后，拖拽不再改变顺序（拖到别的分组 / Space 仍然可以）。">
            <SettingRow label="Space" hint="顶部 Space 栏以及 Alt+1 ~ Alt+9 的顺序。">
              <ChoiceSelect value={s.spaceSort} options={SORT_OPTIONS} onChange={(v) => set({ spaceSort: v ?? 'custom' })} />
            </SettingRow>
            <SettingRow label="分组" hint="只排普通分组；临时区和默认分组的位置由「临时区位置」决定。">
              <ChoiceSelect value={s.groupSort} options={SORT_OPTIONS} onChange={(v) => set({ groupSort: v ?? 'custom' })} />
            </SettingRow>
            <SettingRow label="条目" hint="同一个分组里的条目；按最近使用排序时，刚切换过的标签排在最前。">
              <ChoiceSelect value={s.entrySort} options={SORT_OPTIONS} onChange={(v) => set({ entrySort: v ?? 'custom' })} />
            </SettingRow>
          </Section>

          <Section id="tabs" title="标签行为">
            <SettingRow label="在插件外关闭分组里的标签" hint="Ctrl+W、点原生标签上的 ×、网页自己关闭、关闭窗口">
              <ChoiceSelect value={s.externalCloseGrouped} options={[['close', '关闭（保留条目）'], ['remove', '移除条目']]} onChange={(v) => set({ externalCloseGrouped: v ?? 'close' })} />
            </SettingRow>
            <SettingRow label="在插件外关闭临时区的标签">
              <ChoiceSelect value={s.externalCloseTemp} options={[['remove', '移除条目'], ['close', '关闭（保留条目）']]} onChange={(v) => set({ externalCloseTemp: v ?? 'remove' })} />
            </SettingRow>
            <SettingRow label="点击开在其他窗口的条目">
              <ChoiceSelect value={s.crossWindowClick} options={[['move', '移到当前窗口'], ['focus', '跳到那个窗口']]} onChange={(v) => set({ crossWindowClick: v ?? 'move' })} />
            </SettingRow>
            <SettingRow label="临时区位置" hint="侧边栏与 Chrome 标签栏中都使用这个位置">
              <ChoiceSelect value={s.tempPosition} options={[['top', '顶部'], ['bottom', '底部']]} onChange={(v) => set({ tempPosition: v ?? 'top' })} />
            </SettingRow>
            <SettingRow label="Chrome 标签顺序跟随侧边栏" hint="Ctrl+Tab 的切换顺序与侧边栏一致">
              <Switch checked={s.syncTabOrder} onCheckedChange={(v) => set({ syncTabOrder: v })} />
            </SettingRow>
          </Section>

          <Section id="reclaim" title="自动回收">
            <SettingRow label="自动休眠闲置标签" hint="释放内存，标签和条目都保留，点到时重新加载。单个分组或标签可以在侧边栏右键 →「休眠时间」单独设置，单独设置的即使这里关闭也照样生效。">
              <NumberField value={s.autoDiscard.minutes} suffix="分钟" onChange={(m) => set({ autoDiscard: { ...s.autoDiscard, minutes: m } })} />
              <Switch checked={s.autoDiscard.enabled} onCheckedChange={(v) => set({ autoDiscard: { ...s.autoDiscard, enabled: v } })} />
            </SettingRow>
            <SettingRow label="自动关闭闲置标签" hint="分组条目变为已关闭；临时区条目被移除（可在「最近移除」找回）">
              <NumberField value={s.autoClose.hours} suffix="小时" onChange={(h) => set({ autoClose: { ...s.autoClose, hours: h } })} />
              <Switch checked={s.autoClose.enabled} onCheckedChange={(v) => set({ autoClose: { ...s.autoClose, enabled: v } })} />
            </SettingRow>
            <SettingRow label="自动清理「最近移除」">
              <NumberField value={s.purgeRemoved.days} suffix="天" onChange={(d) => set({ purgeRemoved: { ...s.purgeRemoved, days: d } })} />
              <Switch checked={s.purgeRemoved.enabled} onCheckedChange={(v) => set({ purgeRemoved: { ...s.purgeRemoved, enabled: v } })} />
            </SettingRow>
            <div className="flex flex-col gap-2 pt-3">
              <SettingRow
                label="保活域名规则"
                hint={
                  <>
                    匹配的标签不会被自动休眠或关闭。每行一条：<code className="rounded bg-muted px-1">example.com</code>（含子域名）、
                    <code className="rounded bg-muted px-1">*.example.com</code>（仅子域名）、<code className="rounded bg-muted px-1">/正则/</code>。
                    条目、分组、Space 也可以在侧边栏右键单独设置保活。
                  </>
                }
              />
              <Textarea
                value={rulesText}
                onChange={(e) => setRules(e.target.value)}
                onBlur={() => set({ keepAliveRules: rulesText.split('\n').map((x) => x.trim()).filter(Boolean) })}
                rows={5}
                className="font-mono text-xs"
              />
            </div>
          </Section>

          <Section id="shortcuts" title="快捷入口">
            <SettingRow label="快捷键" hint="Alt+T 打开侧边栏并搜索；Alt+Shift+K 留下当前标签；侧边栏内 Alt+1~9 切换 Space、/ 聚焦搜索">
              <Button variant="outline" size="sm" onClick={() => chrome.tabs.create({ url: 'chrome://extensions/shortcuts' })}>
                修改快捷键
              </Button>
            </SettingRow>
            <SettingRow label="地址栏搜索" hint="在地址栏输入 t 加空格即可搜索条目">
              <Badge variant="secondary">已启用</Badge>
            </SettingRow>
            <SettingRow label="网页浮层快速切换" hint="在网页上用快捷键弹出搜索浮层。需要授予“读取所有网站”权限；chrome:// 页面上不可用。快捷键需在“修改快捷键”中为它设置。">
              <Switch checked={s.paletteEnabled} onCheckedChange={(v) => void togglePalette(v)} />
            </SettingRow>
          </Section>

          <Section id="debug" title="调试">
            <SettingRow label="日志与调试" hint="查看每个标签离自动休眠/关闭还有多久、为什么不会被回收，以及全部日志；还可以开启调试模式和本地调试桥。">
              <Button variant="outline" size="sm" onClick={() => chrome.tabs.create({ url: chrome.runtime.getURL('/logs.html') })}>
                打开
              </Button>
            </SettingRow>
          </Section>

          <Section
            id="data"
            title="导入 / 导出"
            desc="设置会通过 Chrome 账号自动同步；条目数据需要手动导出导入。也可以选择 OneTab 导出的 HTML：每个记录变成一个 Space，记录里的分组变成分组；同名 Space / 分组复用，重复网址跳过。"
          >
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="outline" size="sm" onClick={() => void exportWhat('all')}>
                <Download data-icon="inline-start" />
                导出全部
              </Button>
              <Button variant="outline" size="sm" onClick={() => void exportWhat('settings')}>
                仅导出设置
              </Button>
              <Button variant="outline" size="sm" onClick={() => void exportWhat('data')}>
                仅导出数据
              </Button>
              <Separator orientation="vertical" className="mx-1 h-5" />
              <Button size="sm" onClick={() => fileRef.current?.click()}>
                <Upload data-icon="inline-start" />
                导入…
              </Button>
              <input
                ref={fileRef}
                type="file"
                accept="application/json,.json,.html,.htm,text/html"
                hidden
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = '';
                  if (f) void importFile(f);
                }}
              />
            </div>
          </Section>
        </div>
      </div>
    </div>
  );
}
