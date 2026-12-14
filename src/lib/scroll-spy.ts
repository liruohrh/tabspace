/**
 * 目录滚动侦测：按分区顶部位置判断当前分区；滚到底时落到最后一项。
 * 设置页和帮助页的侧边大纲共用，调用方只负责根据 active 渲染高亮。
 */
export function createScrollSpy<T extends string>({
  ids,
  onChange,
  /** 视口顶部往下多少比例作为判定线 */
  line = 0.25,
}: {
  ids: readonly T[];
  onChange: (id: T) => void;
  line?: number;
}) {
  let pinned = false;
  let unlock = 0;
  let raf = 0;

  const compute = () => {
    raf = 0;
    if (pinned || !ids.length) return;
    const max = document.documentElement.scrollHeight - window.innerHeight;
    // 最后几个分区滚不到视口上方，滚到底时高亮最后一项
    if (max > 0 && window.scrollY >= max - 2) return onChange(ids[ids.length - 1]);
    const y = window.innerHeight * line;
    let current = ids[0];
    for (const id of ids) {
      const el = document.getElementById(id);
      if (!el) continue;
      if (el.getBoundingClientRect().top <= y) current = id;
      else break;
    }
    onChange(current);
  };

  const schedule = () => {
    if (!raf) raf = requestAnimationFrame(compute);
  };

  const onScroll = () => {
    if (pinned) {
      // 点击目录后的平滑滚动：每次滚动都推迟解锁，停下后才允许滚动侦测接管
      window.clearTimeout(unlock);
      unlock = window.setTimeout(() => {
        pinned = false;
      }, 150);
      return;
    }
    schedule();
  };

  const onResize = () => schedule();

  const unlockNow = () => {
    pinned = false;
    window.clearTimeout(unlock);
  };
  // 用户自己滚动时立刻交还给滚动侦测；scrollend 兜住平滑滚动结束
  const onUserScroll = () => {
    if (pinned) unlockNow();
  };

  const select = (id: T) => {
    onChange(id);
    pinned = true;
    window.clearTimeout(unlock);
    unlock = window.setTimeout(() => {
      pinned = false;
    }, 250);
  };

  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', onResize);
  window.addEventListener('scrollend', unlockNow);
  window.addEventListener('wheel', onUserScroll, { passive: true });
  window.addEventListener('touchstart', onUserScroll, { passive: true });
  window.addEventListener('keydown', onUserScroll);
  window.addEventListener('pointerdown', onUserScroll);
  compute();

  return {
    select,
    /** 内容或语言切换导致布局变化后重新计算当前项 */
    refresh: compute,
    destroy() {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('scrollend', unlockNow);
      window.removeEventListener('wheel', onUserScroll);
      window.removeEventListener('touchstart', onUserScroll);
      window.removeEventListener('keydown', onUserScroll);
      window.removeEventListener('pointerdown', onUserScroll);
      window.clearTimeout(unlock);
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
    },
  };
}

export type ScrollSpy<T extends string = string> = ReturnType<typeof createScrollSpy<T>>;
