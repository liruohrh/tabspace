import { defineContentScript } from '#imports';
import themesCss from '@/styles/themes.css?raw';
import type { Settings } from '@/core/settings';
import { loadSettings, onSettingsChanged } from '@/core/settings';
import { applyLanguage, t } from '@/i18n/runtime';

/** 主题变量原本挂在 <html> 上（:root[data-theme] / .dark）；浮层在 Shadow DOM 里，改挂到浮层自己的根元素 */
const SHADOW_THEMES = themesCss.replaceAll(':root', '.ts-root');

/**
 * 可选的网页浮层快速切换。默认关闭：只有在设置中启用并授予网页权限后，后台才动态注册本脚本。
 * 使用 Shadow DOM 隔离样式，不影响网页。
 */
export default defineContentScript({
  matches: ['<all_urls>'],
  registration: 'runtime',
  main() {
    if ((window as unknown as { __tabspacePalette?: boolean }).__tabspacePalette) return;
    (window as unknown as { __tabspacePalette?: boolean }).__tabspacePalette = true;

    let host: HTMLDivElement | null = null;
    let cachedSettings: Settings | null = null;
    void loadSettings().then((st) => {
      cachedSettings = st;
      applyLanguage(st.language);
    });
    onSettingsChanged((st) => {
      cachedSettings = st;
      applyLanguage(st.language);
    });

    type Hit = { id: string; title: string; url: string; open: boolean };

    function close() {
      host?.remove();
      host = null;
    }

    function openPalette() {
      if (host) return close();
      if (cachedSettings) applyLanguage(cachedSettings.language);
      host = document.createElement('div');
      host.style.cssText = 'all: initial; position: fixed; inset: 0; z-index: 2147483647;';
      const root = host.attachShadow({ mode: 'closed' });
      root.innerHTML = `
        <style>
          ${SHADOW_THEMES}
          .bg { position: fixed; inset: 0; background: oklch(0 0 0 / .32); display: flex; justify-content: center; align-items: flex-start; padding-top: 12vh;
                font: 14px system-ui, -apple-system, 'Segoe UI', 'PingFang SC', 'Noto Sans CJK SC', sans-serif; animation: fade .16s ease-out; }
          .box { width: min(640px, 92vw); background: var(--popover); color: var(--popover-foreground); border-radius: calc(var(--radius) * 1.4);
                 box-shadow: 0 0 0 1px color-mix(in oklch, var(--foreground) 10%, transparent), 0 24px 64px -12px oklch(0 0 0 / .45); overflow: hidden;
                 animation: pop .28s cubic-bezier(.22, 1, .36, 1); transform-origin: top center; }
          .head { display: flex; align-items: center; gap: 10px; padding: 0 16px; border-bottom: 1px solid var(--border); }
          .head svg { flex: none; color: var(--muted-foreground); }
          input { flex: 1; min-width: 0; border: 0; outline: 0; padding: 14px 0; font-size: 16px; background: transparent; color: inherit; font-family: inherit; }
          input::placeholder { color: var(--muted-foreground); }
          .list { max-height: 50vh; overflow-y: auto; padding: 6px; }
          .item { display: flex; align-items: center; gap: 10px; padding: 7px 10px; border-radius: var(--radius); cursor: default; }
          .item.on { background: color-mix(in oklch, var(--primary) 13%, transparent); }
          .dot { flex: none; width: 7px; height: 7px; border-radius: 50%; background: var(--success); }
          .closed .dot { background: transparent; box-shadow: inset 0 0 0 1.5px var(--muted-foreground); }
          .txt { min-width: 0; flex: 1; }
          .t { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
          .closed .t { color: var(--muted-foreground); }
          .url { font-size: 11px; color: var(--muted-foreground); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
          .empty { padding: 18px; color: var(--muted-foreground); text-align: center; }
          @keyframes fade { from { opacity: 0 } }
          @keyframes pop { from { opacity: 0; transform: translateY(-6px) scale(.98) } }
          @media (prefers-reduced-motion: reduce) { .bg, .box { animation: none } }
        </style>
        <div class="ts-root"><div class="bg"><div class="box">
          <div class="head">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>
            <input placeholder="${t.palette.placeholder}" />
          </div>
          <div class="list"></div>
        </div></div></div>`;
      // 跟随用户在 tabspace 里选的主题；「跟随系统」时看网页所在系统的深浅色
      const themeRoot = root.querySelector<HTMLElement>('.ts-root')!;
      void loadSettings().then((st) => {
        themeRoot.dataset.theme = st.theme;
        const dark = st.colorMode === 'dark' || (st.colorMode === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
        themeRoot.classList.toggle('dark', dark);
      });
      document.documentElement.appendChild(host);
      const input = root.querySelector('input')!;
      const list = root.querySelector('.list')!;
      let hits: Hit[] = [];
      let cur = 0;
      const render = () => {
        list.innerHTML = '';
        if (!hits.length && input.value.trim()) list.innerHTML = `<div class="empty">${t.palette.empty}</div>`;
        hits.forEach((h, i) => {
          const d = document.createElement('div');
          d.className = 'item' + (i === cur ? ' on' : '') + (h.open ? '' : ' closed');
          const dot = document.createElement('span');
          dot.className = 'dot';
          const txt = document.createElement('div');
          txt.className = 'txt';
          const tt = document.createElement('div');
          tt.className = 't';
          tt.textContent = h.title || h.url;
          const u = document.createElement('div');
          u.className = 'url';
          u.textContent = h.url;
          txt.append(tt, u);
          d.append(dot, txt);
          d.onmousemove = () => {
            if (cur !== i) ((cur = i), render());
          };
          d.onclick = () => go(h);
          list.appendChild(d);
        });
        list.querySelector('.on')?.scrollIntoView({ block: 'nearest' });
      };
      const go = (h?: Hit) => {
        if (h) chrome.runtime.sendMessage({ kind: 'palette-open', id: h.id });
        close();
      };
      let seq = 0;
      input.oninput = async () => {
        const my = ++seq;
        const r = (await chrome.runtime.sendMessage({ kind: 'palette-search', query: input.value })) as Hit[];
        if (my !== seq) return;
        hits = r ?? [];
        cur = 0;
        render();
      };
      input.onkeydown = (e) => {
        e.stopPropagation();
        if (e.key === 'Escape') close();
        else if (e.key === 'ArrowDown') ((cur = Math.min(cur + 1, hits.length - 1)), render(), e.preventDefault());
        else if (e.key === 'ArrowUp') ((cur = Math.max(cur - 1, 0)), render(), e.preventDefault());
        else if (e.key === 'Enter') go(hits[cur]);
      };
      root.querySelector('.bg')!.addEventListener('mousedown', (e) => {
        if (e.target === e.currentTarget) close();
      });
      input.focus();
    }

    chrome.runtime.onMessage.addListener((m: { kind?: string }) => {
      if (m?.kind === 'toggle-palette') openPalette();
    });
  },
});
