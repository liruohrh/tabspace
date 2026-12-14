import gsap from 'gsap';
import { marked } from 'marked';
import '@/styles/globals.css';
import './help.css';
import guideZh from '../../../docs/使用指南.md?raw';
import guideEn from '../../../docs/Guide.en.md?raw';
import { loadSettings, onSettingsChanged } from '@/core/settings';
import { applyLanguage, getLanguage, subscribeLanguage, t } from '@/i18n/runtime';
import { type ScrollSpy, createScrollSpy } from '@/lib/scroll-spy';
import { applyTheme, bootTheme } from '@/theme';

bootTheme();
void loadSettings().then((s) => {
  applyTheme(s);
  applyLanguage(s.language);
});
onSettingsChanged((s) => {
  applyTheme(s);
  applyLanguage(s.language);
});

document.documentElement.style.overflow = 'auto';
// body 不能设成 auto，否则它变成不滚动的滚动容器，左侧大纲的 sticky 会失效
document.body.style.overflow = 'visible';
// 文档是随扩展打包的本地文件，内容可信
const root = document.getElementById('root')!;
root.className = 'help-page';

let spy: ScrollSpy | null = null;

function setActive(id: string) {
  for (const a of root.querySelectorAll<HTMLAnchorElement>('.help-toc-item')) {
    const on = a.dataset.target === id;
    a.classList.toggle('is-active', on);
    if (on) a.setAttribute('aria-current', 'true');
    else a.removeAttribute('aria-current');
  }
}

/** 把「1. 核心概念」拆成序号和标题，窄窗口只显示序号 */
function splitHeading(text: string) {
  const match = /^(\d+)\.\s+(.+)$/.exec(text);
  return match ? { num: match[1], label: match[2] } : { num: '·', label: text };
}

function renderGuide() {
  document.documentElement.lang = getLanguage() === 'zh' ? 'zh-CN' : 'en';
  document.title = `tabspace ${t.help}`;

  const article = document.createElement('article');
  article.className = 'help';
  article.innerHTML = marked.parse(getLanguage() === 'zh' ? guideZh : guideEn, { async: false }) as string;

  const nav = document.createElement('nav');
  nav.className = 'help-toc';
  nav.setAttribute('aria-label', t.helpOutline);

  const headings = Array.from(article.querySelectorAll<HTMLElement>('h2, h3'));
  const ids = headings.map((el, i) => {
    const id = `help-${i + 1}`;
    el.id = id;
    const level = el.tagName === 'H3' ? 3 : 2;
    const text = (el.textContent ?? '').trim();
    const { num, label } = level === 2 ? splitHeading(text) : { num: '·', label: text };

    const a = document.createElement('a');
    a.className = `help-toc-item${level === 3 ? ' is-h3' : ''}`;
    a.href = `#${id}`;
    a.dataset.target = id;
    a.setAttribute('aria-label', label);
    a.title = label;
    if (level === 2) {
      const badge = document.createElement('span');
      badge.className = 'help-toc-num';
      badge.textContent = num;
      a.append(badge);
    }
    const span = document.createElement('span');
    span.className = 'help-toc-label';
    span.textContent = label;
    a.append(span);
    a.addEventListener('click', (e) => {
      e.preventDefault();
      spy?.select(id);
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
    nav.append(a);
    return id;
  });

  const shell = document.createElement('div');
  shell.className = 'help-shell';
  shell.append(nav, article);
  root.replaceChildren(shell);

  spy?.destroy();
  spy = createScrollSpy({ ids, onChange: setActive });

  // 入场：标题和前几段依次淡入（GSAP）；用户要求减少动态效果时不做
  gsap.matchMedia().add('(prefers-reduced-motion: no-preference)', () => {
    gsap.from(Array.from(article.children).slice(0, 14), { y: 12, opacity: 0, duration: 0.5, ease: 'power3.out', stagger: 0.035, clearProps: 'transform,opacity' });
  });
}

renderGuide();
subscribeLanguage(renderGuide);
