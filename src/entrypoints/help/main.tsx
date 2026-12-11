import { marked } from 'marked';
import '../../ui/style.css';
import './help.css';
import guide from '../../../docs/使用指南.md?raw';

document.documentElement.style.overflow = 'auto';
document.body.style.overflow = 'auto';
// 文档是随扩展打包的本地文件，内容可信
const root = document.getElementById('root')!;
root.className = 'help';
root.innerHTML = marked.parse(guide, { async: false }) as string;
