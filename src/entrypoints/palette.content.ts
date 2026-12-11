import { defineContentScript } from '#imports';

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

    type Hit = { id: string; title: string; url: string; open: boolean };

    function close() {
      host?.remove();
      host = null;
    }

    function openPalette() {
      if (host) return close();
      host = document.createElement('div');
      host.style.cssText = 'all: initial; position: fixed; inset: 0; z-index: 2147483647;';
      const root = host.attachShadow({ mode: 'closed' });
      root.innerHTML = `
        <style>
          .bg { position: fixed; inset: 0; background: rgba(0,0,0,.35); display: flex; justify-content: center; align-items: flex-start; padding-top: 12vh; font: 14px system-ui, 'PingFang SC', 'Noto Sans CJK SC', sans-serif; }
          .box { width: min(640px, 92vw); background: #fff; color: #18181b; border-radius: 12px; box-shadow: 0 20px 60px rgba(0,0,0,.35); overflow: hidden; }
          @media (prefers-color-scheme: dark) { .box { background: #18181b; color: #f4f4f5; } .item.on { background: #312e81 !important; } .url { color: #a1a1aa !important; } }
          input { width: 100%; box-sizing: border-box; border: 0; outline: 0; padding: 14px 16px; font-size: 16px; background: transparent; color: inherit; border-bottom: 1px solid rgba(127,127,127,.25); }
          .list { max-height: 50vh; overflow-y: auto; padding: 4px; }
          .item { padding: 6px 10px; border-radius: 8px; cursor: default; }
          .item.on { background: #e0e7ff; }
          .t { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
          .closed .t { opacity: .55; }
          .url { font-size: 11px; color: #71717a; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
          .empty { padding: 14px; color: #a1a1aa; text-align: center; }
        </style>
        <div class="bg"><div class="box"><input placeholder="搜索 tabspace 条目…" /><div class="list"></div></div></div>`;
      document.documentElement.appendChild(host);
      const input = root.querySelector('input')!;
      const list = root.querySelector('.list')!;
      let hits: Hit[] = [];
      let cur = 0;
      const render = () => {
        list.innerHTML = '';
        if (!hits.length && input.value.trim()) list.innerHTML = '<div class="empty">没有匹配的条目</div>';
        hits.forEach((h, i) => {
          const d = document.createElement('div');
          d.className = 'item' + (i === cur ? ' on' : '') + (h.open ? '' : ' closed');
          const tt = document.createElement('div');
          tt.className = 't';
          tt.textContent = (h.open ? '● ' : '○ ') + (h.title || h.url);
          const u = document.createElement('div');
          u.className = 'url';
          u.textContent = h.url;
          d.append(tt, u);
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
