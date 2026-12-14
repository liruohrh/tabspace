import { useSyncExternalStore } from 'react';
import { getLanguage, subscribeLanguage } from './runtime';

export * from './runtime';

/** React 组件在语言变化时重渲染（不依赖设置对象是否换新） */
export function useLanguage() {
  return useSyncExternalStore(subscribeLanguage, getLanguage, getLanguage);
}
