import { type ReactNode, useEffect, useRef, useState } from 'react';
import { call } from '../../core/messages';
import { type FirstAskKey, type Settings, loadSettings, onSettingsChanged, replaceSettings, saveSettings } from '../../core/settings';
import { type LinkImportData, parseOneTabHtml } from '../../core/linkImport';
import { t } from '../../i18n/zh';
import { useDialogs } from '../../ui/dialogs';
import { Button, cn } from '../../ui/primitives';

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="rounded-xl border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900">
      <h2 className="mb-4 text-sm font-semibold">{title}</h2>
      <div className="flex flex-col gap-4">{children}</div>
    </section>
  );
}

function Row({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-6">
      <div className="min-w-0">
        <div className="text-[13px]">{label}</div>
        {hint && <div className="mt-0.5 text-xs text-zinc-500">{hint}</div>}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

function Select<T extends string>({ value, options, onChange }: { value: T | undefined; options: [T | '', string][]; onChange(v: T | undefined): void }) {
  return (
    <select
      value={value ?? ''}
      onChange={(e) => onChange((e.target.value || undefined) as T | undefined)}
      className="rounded-md border border-zinc-300 bg-white px-2 py-1 text-[13px] dark:border-zinc-600 dark:bg-zinc-800"
    >
      {options.map(([v, l]) => (
        <option key={v} value={v}>
          {l}
        </option>
      ))}
    </select>
  );
}

function Toggle({ checked, onChange }: { checked: boolean; onChange(v: boolean): void }) {
  return (
    <button
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className={cn('relative h-5 w-9 rounded-full transition-colors', checked ? 'bg-indigo-600' : 'bg-zinc-300 dark:bg-zinc-600')}
    >
      <span className={cn('absolute top-0.5 h-4 w-4 rounded-full bg-white transition-all', checked ? 'left-4.5' : 'left-0.5')} />
    </button>
  );
}

function NumberInput({ value, onChange, suffix }: { value: number; onChange(v: number): void; suffix: string }) {
  return (
    <span className="inline-flex items-center gap-1 text-[13px]">
      <input
        type="number"
        min={1}
        value={value}
        onChange={(e) => {
          const n = Math.max(1, Math.round(Number(e.target.value) || 1));
          onChange(n);
        }}
        className="w-16 rounded-md border border-zinc-300 bg-white px-2 py-1 dark:border-zinc-600 dark:bg-zinc-800"
      />
      {suffix}
    </span>
  );
}

const ASK_UNSET = '（未设置：首次遇到时询问）';

function download(name: string, data: unknown) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

export function Options() {
  const dialogs = useDialogs();
  const [s, setS] = useState<Settings | null>(null);
  const [rules, setRules] = useState('');
  const [msg, setMsg] = useState('');
  /** 侧边栏当前在哪一边：Chrome 140+ 才能读取，插件无法修改，只能引导到 Chrome 设置 */
  const [side, setSide] = useState<'left' | 'right' | 'unknown'>('unknown');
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
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    loadSettings().then((x) => {
      setS(x);
      setRules(x.keepAliveRules.join('\n'));
    });
    return onSettingsChanged(setS);
  }, []);

  if (!s) return null;
  const set = (p: Partial<Settings>) => void saveSettings(p);
  const flash = (m: string) => {
    setMsg(m);
    setTimeout(() => setMsg(''), 4000);
  };
  const askOpts = (k: FirstAskKey) =>
    [['', ASK_UNSET], ...Object.entries(t.firstAsk[k]).filter(([v]) => v !== 'title').map(([v, l]) => [v, (l as string[])[0]])] as [string, string][];

  const stamp = new Date().toISOString().slice(0, 10);
  const exportWhat = async (what: 'settings' | 'data' | 'all') => {
    const out: Record<string, unknown> = { format: 'tabspace-bundle', version: 1 };
    if (what !== 'data') out.settings = s;
    if (what !== 'settings') out.data = await call('exportData');
    download(`tabspace-${what}-${stamp}.json`, out);
  };

  const importLinks = async (data: LinkImportData) => {
    try {
      const r = await call('importLinks', data);
      flash(t.importLinks.done(r.spaces, r.groups, r.entries, r.skipped));
    } catch (e) {
      flash('导入失败：' + (e as Error).message);
    }
  };

  const importFile = async (file: File) => {
    const text = await file.text();
    // OneTab 导出的 HTML：每个记录变成一个 Space，记录里的分组变成分组
    if (/\.html?$/i.test(file.name) || /^\s*(?:<!doctype html|<html[\s>])/i.test(text)) {
      try {
        const data = parseOneTabHtml(text);
        if (!data.spaces.length) return flash(t.importLinks.empty);
        await importLinks(data);
      } catch (e) {
        flash('导入失败：' + (e as Error).message);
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
      return flash('文件不是有效的 JSON，也不是 OneTab 导出的 HTML');
    }
    if (json.format === 'tabspace-links') {
      if (!Array.isArray(json.spaces)) return flash('tabspace-links 文件里缺少 spaces');
      return importLinks({ spaces: json.spaces });
    }
    if (json.format !== 'tabspace-bundle') return flash('不是 tabspace 导出的文件');
    if (json.settings) {
      await replaceSettings(json.settings);
      setRules((await loadSettings()).keepAliveRules.join('\n'));
    }
    if (json.data) {
      const mode = await dialogs.choose('如何导入条目数据？', [
        { value: 'merge', label: '合并', desc: '保留现有数据，只添加文件中没有的 Space / 分组 / 条目。' },
        { value: 'replace', label: '覆盖', desc: '清空现有数据后导入；当前开着的标签会尽量对应到导入的条目，否则进入临时区。' },
      ]);
      if (!mode) return flash(json.settings ? '已导入设置，未导入数据' : '已取消');
      try {
        const r = await call('importData', json.data, mode as 'merge' | 'replace');
        flash(`已导入：${r.spaces} 个 Space，${r.entries} 个条目${json.settings ? '，以及设置' : ''}`);
      } catch (e) {
        flash('导入失败：' + (e as Error).message);
      }
    } else flash('已导入设置');
  };

  const togglePalette = async (on: boolean) => {
    if (on) {
      const granted = await chrome.permissions.request({ origins: ['<all_urls>'] });
      if (!granted) return flash('未授予网页访问权限，浮层面板无法启用');
    }
    set({ paletteEnabled: on });
  };

  return (
    <div className="min-h-screen bg-zinc-50 px-4 py-8 text-zinc-900 dark:bg-zinc-950 dark:text-zinc-100">
      <div className="mx-auto flex max-w-2xl flex-col gap-5">
        <h1 className="text-lg font-semibold">tabspace 设置</h1>
        {msg && <div className="rounded-lg bg-indigo-100 px-3 py-2 text-[13px] text-indigo-900 dark:bg-indigo-900/50 dark:text-indigo-100">{msg}</div>}

        <Section title="首次询问的选择">
          <Row label="切换 Space 时" hint="关闭：标签栏只留当前 Space，切回时恢复；保持：只切换侧边栏。">
            <Select value={s.spaceSwitchMode} options={askOpts('spaceSwitchMode') as [Settings['spaceSwitchMode'] & string, string][]} onChange={(v) => set({ spaceSwitchMode: v })} />
          </Row>
          <Row label="从分组页面点链接新开的标签">
            <Select value={s.linkOpenTarget} options={askOpts('linkOpenTarget') as [Settings['linkOpenTarget'] & string, string][]} onChange={(v) => set({ linkOpenTarget: v })} />
          </Row>
          <Row label="打开已存在的网址时">
            <Select value={s.duplicateAction} options={askOpts('duplicateAction') as [Settings['duplicateAction'] & string, string][]} onChange={(v) => set({ duplicateAction: v })} />
          </Row>
        </Section>

        <Section title="界面">
          <Row label="界面位置" hint="侧边栏：常驻窗口一侧，最小宽度由 Chrome 决定。固定标签页：像 OneTab 一样钉在每个窗口标签栏的最左边，不占网页宽度，用工具栏图标或 Alt+T 切过去。">
            <Select
              value={s.uiMode}
              options={[
                ['sidepanel', '侧边栏'],
                ['pinnedTab', '固定标签页（像 OneTab）'],
                ['both', '两者都用'],
              ]}
              onChange={(v) => set({ uiMode: v ?? 'sidepanel' })}
            />
          </Row>
          <Row label="Space 栏显示" hint="顶部 Space 栏里每个 Space 显示什么。当前 Space 只显示图标，因为下面的标题行已经写了它的名字。">
            <Select
              value={s.spaceBarLabel}
              options={[
                ['name', '图标 + 名字'],
                ['initial', '图标 + 名字的第一个字'],
                ['none', '只显示图标'],
              ]}
              onChange={(v) => set({ spaceBarLabel: v ?? 'name' })}
            />
          </Row>
          <Row
            label="长列表虚拟滚动"
            hint="默认关闭：所有条目都渲染，拖拽时其他条目会平滑让位，也能用键盘拖拽。条目上万、觉得卡时再开启：只渲染看得见的行，拖拽改用浏览器原生方式（没有让位动画）。"
          >
            <Toggle checked={s.virtualList} onChange={(v) => set({ virtualList: v })} />
          </Row>
          <Row
            label="侧边栏在左还是右"
            hint={`当前：${side === 'left' ? '左侧' : side === 'right' ? '右侧' : '未知（需要 Chrome 140 及以上才能读取）'}。Chrome 不允许插件修改侧边栏位置，需要在 Chrome 的「外观」设置里改「侧边栏位置」。`}
          >
            <Button onClick={() => chrome.tabs.create({ url: 'chrome://settings/appearance' })}>去 Chrome 设置修改</Button>
          </Row>
        </Section>

        <Section title="标签行为">
          <Row label="在插件外关闭分组里的标签" hint="Ctrl+W、点原生标签上的 ×、网页自己关闭、关闭窗口">
            <Select value={s.externalCloseGrouped} options={[['close', '关闭（保留条目）'], ['remove', '移除条目']]} onChange={(v) => set({ externalCloseGrouped: v ?? 'close' })} />
          </Row>
          <Row label="在插件外关闭临时区的标签">
            <Select value={s.externalCloseTemp} options={[['remove', '移除条目'], ['close', '关闭（保留条目）']]} onChange={(v) => set({ externalCloseTemp: v ?? 'remove' })} />
          </Row>
          <Row label="点击开在其他窗口的条目">
            <Select value={s.crossWindowClick} options={[['move', '移到当前窗口'], ['focus', '跳到那个窗口']]} onChange={(v) => set({ crossWindowClick: v ?? 'move' })} />
          </Row>
          <Row label="临时区位置" hint="侧边栏与 Chrome 标签栏中都使用这个位置">
            <Select value={s.tempPosition} options={[['top', '顶部'], ['bottom', '底部']]} onChange={(v) => set({ tempPosition: v ?? 'top' })} />
          </Row>
          <Row label="Chrome 标签顺序跟随侧边栏" hint="Ctrl+Tab 的切换顺序与侧边栏一致">
            <Toggle checked={s.syncTabOrder} onChange={(v) => set({ syncTabOrder: v })} />
          </Row>
        </Section>

        <Section title="自动回收">
          <Row label="自动休眠闲置标签" hint="释放内存，标签和条目都保留，点到时重新加载。单个分组或标签可以在侧边栏右键 →「休眠时间」单独设置，单独设置的即使这里关闭也照样生效。">
            <span className="flex items-center gap-3">
              <NumberInput value={s.autoDiscard.minutes} suffix="分钟" onChange={(m) => set({ autoDiscard: { ...s.autoDiscard, minutes: m } })} />
              <Toggle checked={s.autoDiscard.enabled} onChange={(v) => set({ autoDiscard: { ...s.autoDiscard, enabled: v } })} />
            </span>
          </Row>
          <Row label="自动关闭闲置标签" hint="分组条目变为已关闭；临时区条目被移除（可在「最近移除」找回）">
            <span className="flex items-center gap-3">
              <NumberInput value={s.autoClose.hours} suffix="小时" onChange={(h) => set({ autoClose: { ...s.autoClose, hours: h } })} />
              <Toggle checked={s.autoClose.enabled} onChange={(v) => set({ autoClose: { ...s.autoClose, enabled: v } })} />
            </span>
          </Row>
          <Row label="自动清理「最近移除」">
            <span className="flex items-center gap-3">
              <NumberInput value={s.purgeRemoved.days} suffix="天" onChange={(d) => set({ purgeRemoved: { ...s.purgeRemoved, days: d } })} />
              <Toggle checked={s.purgeRemoved.enabled} onChange={(v) => set({ purgeRemoved: { ...s.purgeRemoved, enabled: v } })} />
            </span>
          </Row>
          <div>
            <div className="text-[13px]">保活域名规则</div>
            <div className="mb-2 mt-0.5 text-xs text-zinc-500">
              匹配的标签不会被自动休眠或关闭。每行一条：<code>example.com</code>（含子域名）、<code>*.example.com</code>（仅子域名）、<code>/正则/</code>。
              条目、分组、Space 也可以在侧边栏右键单独设置保活。
            </div>
            <textarea
              value={rules}
              onChange={(e) => setRules(e.target.value)}
              onBlur={() => set({ keepAliveRules: rules.split('\n').map((x) => x.trim()).filter(Boolean) })}
              rows={5}
              className="w-full rounded-md border border-zinc-300 bg-white px-2 py-1.5 font-mono text-xs dark:border-zinc-600 dark:bg-zinc-800"
            />
          </div>
        </Section>

        <Section title="快捷入口">
          <Row label="快捷键" hint="Alt+T 打开侧边栏并搜索；Alt+Shift+K 留下当前标签；侧边栏内 Alt+1~9 切换 Space、/ 聚焦搜索">
            <Button onClick={() => chrome.tabs.create({ url: 'chrome://extensions/shortcuts' })}>修改快捷键</Button>
          </Row>
          <Row label="地址栏搜索" hint="在地址栏输入 t 加空格即可搜索条目">
            <span className="text-xs text-zinc-500">已启用</span>
          </Row>
          <Row label="网页浮层快速切换" hint="在网页上用快捷键弹出搜索浮层。需要授予“读取所有网站”权限；chrome:// 页面上不可用。快捷键需在“修改快捷键”中为它设置。">
            <Toggle checked={s.paletteEnabled} onChange={(v) => void togglePalette(v)} />
          </Row>
        </Section>

        <Section title="调试">
          <Row label="日志与调试" hint="查看每个标签离自动休眠/关闭还有多久、为什么不会被回收，以及全部日志；还可以开启调试模式和本地调试桥。">
            <Button onClick={() => chrome.tabs.create({ url: chrome.runtime.getURL('/logs.html') })}>打开</Button>
          </Row>
        </Section>

        <Section title="导入 / 导出">
          <div className="text-xs text-zinc-500">
            设置会通过 Chrome 账号自动同步；条目数据需要手动导出导入。也可以选择 OneTab 导出的 HTML：每个记录变成一个 Space，记录里的分组变成分组；同名 Space / 分组复用，重复网址跳过。
          </div>
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => void exportWhat('all')}>导出全部</Button>
            <Button onClick={() => void exportWhat('settings')}>仅导出设置</Button>
            <Button onClick={() => void exportWhat('data')}>仅导出数据</Button>
            <Button variant="primary" onClick={() => fileRef.current?.click()}>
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
  );
}
