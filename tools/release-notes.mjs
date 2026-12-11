#!/usr/bin/env node
/**
 * 生成发布说明：统计本次发布范围内的 commit 类型、新贡献者，并附上标签说明。
 * 用法：node tools/release-notes.mjs <tag> [上一个 tag]
 * 不传上一个 tag 时，用 git describe 找最近的 v* 标签；找不到就当作首个版本。
 */
import { execFileSync } from 'node:child_process';

const tag = process.argv[2] ?? process.env.GITHUB_REF_NAME;
if (!tag) {
  console.error('用法：node tools/release-notes.mjs <tag> [上一个 tag]');
  process.exit(1);
}

function git(args) {
  return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

function findPreviousTag() {
  if (process.argv[3]) return process.argv[3];
  try {
    return git(['describe', '--tags', '--abbrev=0', '--match', 'v*', `${tag}^`]).trim();
  } catch {
    return '';
  }
}

const previous = findPreviousTag();
const range = previous && previous !== tag ? `${previous}..${tag}` : tag;

// 用记录分隔符包住每条 commit，标题里出现换行也不影响解析
const log = git(['log', '--no-merges', '--format=%H%x1f%s%x1f%an%x1f%ae%x1e', range]);
const commits = log
  .split('\x1e')
  .map((row) => row.replace(/^\n+/, ''))
  .filter(Boolean)
  .map((row) => {
    const [hash, subject, name, email] = row.split('\x1f');
    const type = /^([a-z]+)(?:\([^)]*\))?!?:/.exec(subject ?? '')?.[1] ?? '';
    return { hash, subject, name, email, type };
  });

const counts = {};
for (const c of commits) counts[c.type] = (counts[c.type] ?? 0) + 1;
const known = ['feat', 'fix', 'perf', 'refactor', 'docs', 'test', 'chore'];
const summary = [`feat ${counts.feat ?? 0}`, `fix ${counts.fix ?? 0}`];
for (const type of known.slice(2)) if (counts[type]) summary.push(`${type} ${counts[type]}`);
const unknown = commits.length - known.reduce((n, type) => n + (counts[type] ?? 0), 0);
if (unknown) summary.push(`其他 ${unknown}`);

/** 优先显示 GitHub 用户名，否则用提交者名字 */
function authorName(email, name) {
  const m = /^(?:\d+\+)?([^@]+)@users\.noreply\.github\.com$/i.exec(email);
  return m ? `@${m[1]}` : name || email;
}

let newContributors = [];
if (previous) {
  const before = new Set(
    git(['log', '--no-merges', '--format=%ae', previous])
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean),
  );
  const seen = new Map();
  for (const c of commits) if (c.email && !seen.has(c.email)) seen.set(c.email, authorName(c.email, c.name));
  newContributors = [...seen].filter(([email]) => !before.has(email)).map(([, name]) => name);
}

let tagNotes = '';
try {
  tagNotes = git(['tag', '-l', '--format=%(contents)', tag]).trim();
} catch {
  // 轻量标签或没有说明时不附正文
}

const lines = [
  `**本次发布**：${commits.length} 个 commit（${summary.join('、')}）`,
  '',
  `**新贡献者**：${previous ? newContributors.join('、') || '无' : '首个版本'}`,
];
if (tagNotes) lines.push('', '---', '', tagNotes);
console.log(lines.join('\n'));
