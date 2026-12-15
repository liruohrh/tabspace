import { ArrowUpDown, Bug, Download, Keyboard, LayoutPanelLeft, Palette, Recycle, Settings2, Upload } from 'lucide-react';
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
import { DEFAULT_SETTINGS, type FirstAskKey, type Settings, type SortMode, loadSettings, replaceSettings, saveSettings } from '@/core/settings';
import { useLiveQuery } from 'dexie-react-hooks';
import { useSettings } from '@/hooks/useSettings';
import { type ScrollSpy, createScrollSpy } from '@/lib/scroll-spy';
import { t, useLanguage } from '@/i18n';
import { cn } from '@/lib/utils';

function download(name: string, data: unknown) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

const SECTIONS = [
  { id: 'appearance', icon: Palette },
  { id: 'ui', icon: LayoutPanelLeft },
  { id: 'sort', icon: ArrowUpDown },
  { id: 'tabs', icon: Settings2 },
  { id: 'reclaim', icon: Recycle },
  { id: 'shortcuts', icon: Keyboard },
  { id: 'debug', icon: Bug },
  { id: 'data', icon: Download },
] as const;
type SectionId = (typeof SECTIONS)[number]['id'];

function Section({ id, desc, children }: { id: SectionId; desc?: ReactNode; children: ReactNode }) {
  const Icon = SECTIONS.find((s) => s.id === id)!.icon;
  const title = t.options.sections[id];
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

/** 左侧目录：当前看到的分区高亮（高亮块是共享元素，滚动时滑动）；滚动时吸顶，窄窗口收成图标栏 */
function Toc({ active, onSelect }: { active: SectionId; onSelect: (id: SectionId) => void }) {
  return (
    <nav className="sticky top-8 flex w-10 shrink-0 flex-col gap-0.5 self-start md:w-44" data-enter>
      {SECTIONS.map(({ id, icon: Icon }) => {
        const label = t.options.sections[id];
        return (
          <a
            key={id}
            href={`#${id}`}
            aria-label={label}
            aria-current={active === id ? 'true' : undefined}
            data-tip={label}
            onClick={(e) => {
              e.preventDefault();
              onSelect(id);
              document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }}
            className={cn(
              'relative flex items-center justify-center gap-2 rounded-lg px-0 py-1.5 text-[13px] transition-colors md:justify-start md:px-2.5',
              active === id ? 'text-foreground' : 'text-muted-foreground hover:text-foreground',
            )}
          >
            {active === id && <motion.span layoutId="toc" transition={spring.snappy} className="absolute inset-0 rounded-lg bg-muted" />}
            <Icon className="relative size-3.5" />
            <span className="relative hidden md:inline">{label}</span>
          </a>
        );
      })}
    </nav>
  );
}

/** ready：分区渲染出来之后才能观察（设置读取完之前页面是空的） */
function useScrollSpy(ready: boolean) {
  const [active, setActive] = useState<SectionId>('appearance');
  const spy = useRef<ScrollSpy<SectionId> | null>(null);

  useEffect(() => {
    if (!ready) return;
    spy.current = createScrollSpy<SectionId>({
      ids: SECTIONS.map((s) => s.id),
      onChange: (id) => setActive(id),
    });
    return () => {
      spy.current?.destroy();
      spy.current = null;
    };
  }, [ready]);

  return { active, select: (id: SectionId) => spy.current?.select(id) };
}

export function Options() {
  const lang = useLanguage();
  const dialogs = useDialogs();
  const s = useSettings();
  const [rules, setRules] = useState<string | null>(null);
  /** 侧边栏当前在哪一边：Chrome 140+ 才能读取，插件无法修改，只能引导到 Chrome 设置 */
  const [side, setSide] = useState<'left' | 'right' | 'unknown'>('unknown');
  const fileRef = useRef<HTMLInputElement>(null);
  const spaces = useLiveQuery(() => db.spaces.toArray(), []) ?? [];
  const pinnedSpaces = sortSpaces(spaces, s?.spaceSort ?? 'custom');
  const scope = useRef<HTMLDivElement>(null);
  const { active, select } = useScrollSpy(!!s);
  usePageEntrance(scope, [!!s]);
  useEffect(() => {
    document.title = t.options.title;
  }, [lang]);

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
  const sortOptions: [SortMode, string][] = [
    ['custom', t.options.sortCustom],
    ['name', t.options.sortName],
    ['recent', t.options.sortRecent],
  ];
  const askOpts = (k: FirstAskKey) =>
    [['', t.options.askUnset], ...Object.entries(t.firstAsk[k]).filter(([v]) => v !== 'title').map(([v, l]) => [v, (l as string[])[0], (l as string[])[1]])] as [
      string,
      string,
      string?,
    ][];

  const stamp = new Date().toISOString().slice(0, 10);
  const exportWhat = async (what: 'settings' | 'data' | 'all') => {
    const out: Record<string, unknown> = { format: 'tabspace-bundle', version: 1 };
    if (what !== 'data') out.settings = s;
    if (what !== 'settings') out.data = await call('exportData');
    download(`tabspace-${what}-${stamp}.json`, out);
  };

  const fail = (e: unknown) => toast.error(t.options.importFailed((e as Error).message));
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
      return void toast.error(t.options.importInvalidFile);
    }
    if (json.format === 'tabspace-links') {
      if (!Array.isArray(json.spaces)) return void toast.error(t.options.importMissingSpaces);
      return importLinks({ spaces: json.spaces });
    }
    if (json.format !== 'tabspace-bundle') return void toast.error(t.options.importNotBundle);
    if (json.settings) {
      await replaceSettings(json.settings);
      setRules((await loadSettings()).keepAliveRules.join('\n'));
    }
    if (json.data) {
      const mode = await dialogs.choose(t.options.importModeTitle, [
        { value: 'merge', label: t.options.importMerge, desc: t.options.importMergeDesc },
        { value: 'replace', label: t.options.importReplace, desc: t.options.importReplaceDesc },
      ]);
      if (!mode) return void toast(json.settings ? t.options.importSettingsOnly : t.options.importCanceled);
      try {
        const r = await call('importData', json.data, mode as 'merge' | 'replace');
        toast.success(t.options.importDone(r.spaces, r.entries, !!json.settings));
      } catch (e) {
        fail(e);
      }
    } else toast.success(t.options.importedSettings);
  };

  const togglePin = async (sp: Space) => {
    if (!s) return;
    if (!sp.pinned && spaces.filter((x) => x.pinned).length >= s.spaceBarFixedMax) return void toast.error(t.pinLimit(s.spaceBarFixedMax));
    await call('updateSpace', sp.id, { pinned: !sp.pinned });
  };

  const togglePalette = async (on: boolean) => {
    if (on) {
      const granted = await chrome.permissions.request({ origins: ['<all_urls>'] });
      if (!granted) return void toast.error(t.options.palettePermissionDenied);
    }
    set({ paletteEnabled: on });
  };

  return (
    <div ref={scope} className="min-h-screen bg-surface/60 px-4 py-8">
      <div className="mx-auto flex max-w-4xl gap-4 md:gap-8">
        <Toc active={active} onSelect={select} />
        <div className="flex min-w-0 flex-1 flex-col gap-5">
          <header data-enter className="flex items-center gap-3">
            <img src="/icon/48.png" alt="" className="size-9 rounded-xl shadow-soft" />
            <div>
              <h1 className="text-lg font-semibold tracking-tight">{t.options.title}</h1>
              <p className="text-xs text-muted-foreground">{t.options.subtitle}</p>
            </div>
          </header>

          <Section id="appearance" desc={t.options.appearanceDesc}>
            <div className="pb-4">
              <ThemePicker value={s.theme} />
            </div>
            <SettingRow label={t.options.colorModeLabel} hint={t.options.colorModeHint}>
              <ColorModeTabs value={s.colorMode} />
            </SettingRow>
            <SettingRow label={t.languageLabel} hint={t.languageHint}>
              <ChoiceSelect
                value={s.language}
                options={[
                  ['auto', t.languageAuto],
                  ['zh', t.languageZh],
                  ['en', t.languageEn],
                ]}
                onChange={(v) => set({ language: v ?? 'auto' })}
              />
            </SettingRow>
          </Section>

          <Section id="ui">
            <SettingRow label={t.options.uiModeLabel} hint={t.options.uiModeHint}>
              <ChoiceSelect
                value={s.uiMode}
                options={[
                  ['sidepanel', t.options.uiModeSidepanel],
                  ['pinnedTab', t.options.uiModePinnedTab],
                  ['both', t.options.uiModeBoth],
                ]}
                onChange={(v) => set({ uiMode: v ?? 'sidepanel' })}
              />
            </SettingRow>
            <SettingRow label={t.options.spaceBarLabelLabel} hint={t.options.spaceBarLabelHint}>
              <ChoiceSelect
                value={s.spaceBarLabel}
                options={[
                  ['name', t.options.spaceBarLabelName],
                  ['initial', t.options.spaceBarLabelInitial],
                  ['none', t.options.spaceBarLabelNone],
                ]}
                onChange={(v) => set({ spaceBarLabel: v ?? 'name' })}
              />
            </SettingRow>
            <SettingRow label={t.options.spaceBarLayoutLabel} hint={t.options.spaceBarLayoutHint}>
              <ChoiceSelect
                value={s.spaceBarLayout}
                options={[
                  ['scroll', t.options.spaceBarLayoutScroll],
                  ['fixed', t.options.spaceBarLayoutFixed],
                ]}
                onChange={(v) => set({ spaceBarLayout: v ?? 'scroll' })}
              />
            </SettingRow>
            <SettingRow label={t.options.fixedMaxLabel} hint={t.options.fixedMaxHint}>
              <NumberField value={s.spaceBarFixedMax} onChange={(v) => set({ spaceBarFixedMax: Math.min(9, Math.max(1, v)) })} suffix={t.options.fixedMaxSuffix} />
            </SettingRow>
            <div className="py-3">
              <div className="text-[13px] font-medium">{t.options.pinnedSpacesLabel}</div>
              <div className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{t.options.pinnedSpacesHint}</div>
              <div className="mt-2 flex flex-col gap-1">
                {pinnedSpaces.map((sp) => (
                  <div key={sp.id} className="flex items-center gap-2 rounded-md border border-border/60 px-2 py-1.5">
                    <SpaceIconView space={sp} size={16} />
                    <span className="min-w-0 flex-1 truncate text-[13px]">{sp.name}</span>
                    <Switch checked={!!sp.pinned} onCheckedChange={() => void togglePin(sp)} />
                  </div>
                ))}
                {!pinnedSpaces.length && <div className="text-xs text-muted-foreground">{t.options.noSpaces}</div>}
              </div>
            </div>
            <SettingRow label={t.options.virtualListLabel} hint={t.options.virtualListHint}>
              <Switch checked={s.virtualList} onCheckedChange={(v) => set({ virtualList: v })} />
            </SettingRow>
            <SettingRow
              label={t.options.sidebarSideLabel}
              hint={
                <>
                  {t.options.sidebarSidePrefix}
                  <Badge variant="secondary" className="mx-0.5 h-4 px-1.5 text-[11px]">
                    {side === 'left' ? t.options.sidebarSideLeft : side === 'right' ? t.options.sidebarSideRight : t.options.sidebarSideUnknown}
                  </Badge>
                  {t.options.sidebarSideSuffix}
                </>
              }
            >
              <Button variant="outline" size="sm" onClick={() => chrome.tabs.create({ url: 'chrome://settings/appearance' })}>
                {t.options.sidebarSideOpenSettings}
              </Button>
            </SettingRow>
          </Section>

          <Section id="sort" desc={t.options.sortDesc}>
            <SettingRow label={t.options.sortSpaceLabel} hint={t.options.sortSpaceHint}>
              <ChoiceSelect value={s.spaceSort} options={sortOptions} onChange={(v) => set({ spaceSort: v ?? 'custom' })} />
            </SettingRow>
            <SettingRow label={t.options.sortGroupLabel} hint={t.options.sortGroupHint}>
              <ChoiceSelect value={s.groupSort} options={sortOptions} onChange={(v) => set({ groupSort: v ?? 'custom' })} />
            </SettingRow>
            <SettingRow label={t.options.sortEntryLabel} hint={t.options.sortEntryHint}>
              <ChoiceSelect value={s.entrySort} options={sortOptions} onChange={(v) => set({ entrySort: v ?? 'custom' })} />
            </SettingRow>
          </Section>

          <Section id="tabs">
            <SettingRow label={t.options.externalCloseGroupedLabel} hint={t.options.externalCloseGroupedHint}>
              <ChoiceSelect
                value={s.externalCloseGrouped}
                options={[
                  ['close', t.options.closeKeepEntry],
                  ['remove', t.options.removeEntry],
                ]}
                onChange={(v) => set({ externalCloseGrouped: v ?? 'close' })}
              />
            </SettingRow>
            <SettingRow label={t.options.externalCloseTempLabel} hint={t.options.externalCloseTempHint}>
              <ChoiceSelect
                value={s.externalCloseTemp}
                options={[
                  ['remove', t.options.removeEntry],
                  ['close', t.options.closeKeepEntry],
                ]}
                onChange={(v) => set({ externalCloseTemp: v ?? 'close' })}
              />
            </SettingRow>
            <SettingRow label={t.options.crossWindowLabel}>
              <ChoiceSelect
                value={s.crossWindowClick}
                options={[
                  ['move', t.options.crossWindowMove],
                  ['focus', t.options.crossWindowFocus],
                ]}
                onChange={(v) => set({ crossWindowClick: v ?? 'move' })}
              />
            </SettingRow>
            <SettingRow label={t.options.tempPositionLabel} hint={t.options.tempPositionHint}>
              <ChoiceSelect
                value={s.tempPosition}
                options={[
                  ['top', t.options.tempTop],
                  ['bottom', t.options.tempBottom],
                ]}
                onChange={(v) => set({ tempPosition: v ?? 'top' })}
              />
            </SettingRow>
            <SettingRow label={t.options.syncTabOrderLabel} hint={t.options.syncTabOrderHint}>
              <Switch checked={s.syncTabOrder} onCheckedChange={(v) => set({ syncTabOrder: v })} />
            </SettingRow>
            <SettingRow label={t.options.duplicateScopeLabel} hint={t.options.duplicateScopeHint}>
              <ChoiceSelect
                value={s.duplicateScope}
                options={[
                  ['space', t.options.duplicateScopeSpace, t.options.duplicateScopeSpaceTip],
                  ['all', t.options.duplicateScopeAll, t.options.duplicateScopeAllTip],
                ]}
                onChange={(v) => set({ duplicateScope: v ?? 'space' })}
              />
            </SettingRow>
            <SettingRow label={t.options.duplicateLabel} hint={t.options.duplicateHint}>
              <ChoiceSelect
                value={s.duplicateAction}
                options={askOpts('duplicateAction') as [Settings['duplicateAction'] & string, string, string?][]}
                onChange={(v) => set({ duplicateAction: v })}
              />
            </SettingRow>
            <SettingRow label={t.options.linkOpenLabel}>
              <ChoiceSelect
                value={s.linkOpenTarget}
                options={askOpts('linkOpenTarget') as [Settings['linkOpenTarget'] & string, string, string?][]}
                onChange={(v) => set({ linkOpenTarget: v })}
              />
            </SettingRow>
            <SettingRow label={t.options.spaceSwitchLabel} hint={t.options.spaceSwitchHint}>
              <ChoiceSelect
                value={s.spaceSwitchMode}
                options={askOpts('spaceSwitchMode') as [Settings['spaceSwitchMode'] & string, string, string?][]}
                onChange={(v) => set({ spaceSwitchMode: v })}
              />
            </SettingRow>
            <SettingRow label={t.startupRestoreSetting} hint={t.startupRestoreSettingHint}>
              <ChoiceSelect
                value={s.startupRestore}
                options={askOpts('startupRestore') as [Settings['startupRestore'] & string, string, string?][]}
                onChange={(v) => set({ startupRestore: v })}
              />
            </SettingRow>
          </Section>

          <Section id="reclaim">
            <SettingRow label={t.options.autoDiscardLabel} hint={t.options.autoDiscardHint}>
              <NumberField
                value={s.autoDiscard.minutes}
                min={0}
                suffix={t.options.minutesSuffix}
                onChange={(m) => set({ autoDiscard: { ...s.autoDiscard, minutes: m, enabled: m > 0 } })}
              />
              <Switch
                checked={s.autoDiscard.enabled && s.autoDiscard.minutes > 0}
                onCheckedChange={(v) =>
                  set({
                    autoDiscard: {
                      ...s.autoDiscard,
                      enabled: v,
                      minutes: v && s.autoDiscard.minutes <= 0 ? DEFAULT_SETTINGS.autoDiscard.minutes : s.autoDiscard.minutes,
                    },
                  })
                }
              />
            </SettingRow>
            <SettingRow label={t.options.autoDiscardActionLabel} hint={t.options.autoDiscardActionHint}>
              <ChoiceSelect
                value={s.autoDiscard.action}
                options={[
                  ['discard', t.options.autoDiscardActionDiscard],
                  ['close', t.options.autoDiscardActionClose],
                ]}
                onChange={(v) => set({ autoDiscard: { ...s.autoDiscard, action: v ?? 'discard' } })}
              />
            </SettingRow>
            <SettingRow label={t.options.autoCloseLabel} hint={t.options.autoCloseHint}>
              <NumberField
                value={s.autoClose.hours}
                min={0}
                suffix={t.options.hoursSuffix}
                onChange={(h) => set({ autoClose: { ...s.autoClose, hours: h, enabled: h > 0 } })}
              />
              <Switch
                checked={s.autoClose.enabled && s.autoClose.hours > 0}
                onCheckedChange={(v) =>
                  set({
                    autoClose: {
                      ...s.autoClose,
                      enabled: v,
                      hours: v && s.autoClose.hours <= 0 ? DEFAULT_SETTINGS.autoClose.hours : s.autoClose.hours,
                    },
                  })
                }
              />
            </SettingRow>
            <SettingRow label={t.options.purgeLabel}>
              <NumberField value={s.purgeRemoved.days} suffix={t.options.daysSuffix} onChange={(d) => set({ purgeRemoved: { ...s.purgeRemoved, days: d } })} />
              <Switch checked={s.purgeRemoved.enabled} onCheckedChange={(v) => set({ purgeRemoved: { ...s.purgeRemoved, enabled: v } })} />
            </SettingRow>
            <div className="flex flex-col gap-2 pt-3">
              <SettingRow
                label={t.options.keepAliveRulesLabel}
                hint={
                  <>
                    {t.options.keepAliveRulesHintPrefix}
                    <code className="rounded bg-muted px-1">example.com</code>
                    {t.options.keepAliveRulesHintDomainSuffix}
                    <code className="rounded bg-muted px-1">*.example.com</code>
                    {t.options.keepAliveRulesHintSubdomainSuffix}
                    <code className="rounded bg-muted px-1">{t.options.keepAliveRulesRegexLabel}</code>
                    {t.options.keepAliveRulesHintSuffix}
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

          <Section id="shortcuts">
            <SettingRow label={t.options.shortcutsLabel} hint={t.options.shortcutsHint}>
              <Button variant="outline" size="sm" onClick={() => chrome.tabs.create({ url: 'chrome://extensions/shortcuts' })}>
                {t.options.shortcutsButton}
              </Button>
            </SettingRow>
            <SettingRow label={t.options.omniLabel} hint={t.options.omniHint}>
              <Badge variant="secondary">{t.options.omniEnabled}</Badge>
            </SettingRow>
            <SettingRow label={t.options.paletteLabel} hint={t.options.paletteHint}>
              <Switch checked={s.paletteEnabled} onCheckedChange={(v) => void togglePalette(v)} />
            </SettingRow>
          </Section>

          <Section id="debug">
            <SettingRow label={t.options.debugLogsLabel} hint={t.options.debugLogsHint}>
              <Button variant="outline" size="sm" onClick={() => chrome.tabs.create({ url: chrome.runtime.getURL('/logs.html') })}>
                {t.options.openButton}
              </Button>
            </SettingRow>
          </Section>

          <Section id="data" desc={t.options.dataDesc}>
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="outline" size="sm" onClick={() => void exportWhat('all')}>
                <Download data-icon="inline-start" />
                {t.options.exportAll}
              </Button>
              <Button variant="outline" size="sm" onClick={() => void exportWhat('settings')}>
                {t.options.exportSettingsOnly}
              </Button>
              <Button variant="outline" size="sm" onClick={() => void exportWhat('data')}>
                {t.options.exportDataOnly}
              </Button>
              <Separator orientation="vertical" className="mx-1 h-5" />
              <Button size="sm" onClick={() => fileRef.current?.click()}>
                <Upload data-icon="inline-start" />
                {t.options.importButton}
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
