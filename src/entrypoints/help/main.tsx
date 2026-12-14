import gsap from 'gsap';
import { marked } from 'marked';
import '@/styles/globals.css';
import './help.css';
import guideZh from '../../../docs/使用指南.md?raw';
import guideEn from '../../../docs/Guide.en.md?raw';
import { loadSettings, onSettingsChanged } from '@/core/settings';
import { applyLanguage, getLanguage, subscribeLanguage, t } from '@/i18n/runtime';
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
document.body.style.overflow = 'auto';
// 文档是随扩展打包的本地文件，内容可信
const root = document.getElementById('root')!;
root.className = 'help';

function renderGuide() {
  document.documentElement.lang = getLanguage() === 'zh' ? 'zh-CN' : 'en';
  document.title = `tabspace ${t.help}`;
  root.innerHTML = marked.parse(getLanguage() === 'zh' ? guideZh : guideEn, { async: false }) as string;
  // 入场：标题和前几段依次淡入（GSAP）；用户要求减少动态效果时不做
  gsap.matchMedia().add('(prefers-reduced-motion: no-preference)', () => {
    gsap.from(Array.from(root.children).slice(0, 14), { y: 12, opacity: 0, duration: 0.5, ease: 'power3.out', stagger: 0.035, clearProps: 'transform,opacity' });
  });
}
renderGuide();
subscribeLanguage(renderGuide);
