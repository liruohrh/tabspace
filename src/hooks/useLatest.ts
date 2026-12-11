import { useRef } from 'react';

/** 持有最新值的 ref：给只注册一次的监听器读取最新回调（见 AGENTS.md「监听 window 按键」） */
export function useLatest<T>(v: T) {
  const r = useRef(v);
  r.current = v;
  return r;
}
