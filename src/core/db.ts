import Dexie, { type Table } from 'dexie';
import type { Ask, Entry, Group, LogEntry, MetaRow, RemovedEntry, Space, WindowView } from './model';

export class TabspaceDB extends Dexie {
  spaces!: Table<Space, string>;
  groups!: Table<Group, string>;
  entries!: Table<Entry, string>;
  removed!: Table<RemovedEntry, string>;
  windows!: Table<WindowView, number>;
  asks!: Table<Ask, string>;
  meta!: Table<MetaRow, string>;
  logs!: Table<LogEntry, number>;

  constructor(name = 'tabspace') {
    super(name);
    this.version(1).stores({
      spaces: 'id, order',
      groups: 'id, spaceId, [spaceId+kind]',
      entries: 'id, spaceId, groupId, tabId, windowId, url',
      removed: 'id, removedAt',
      windows: 'windowId, spaceId',
      asks: 'id, type',
      meta: 'key',
    });
    this.version(2).stores({ logs: '++id, ts, cat, level' });
  }
}

export const db = new TabspaceDB();

export async function getMeta<T>(key: string, fallback: T, d: TabspaceDB = db): Promise<T> {
  const row = await d.meta.get(key);
  return row === undefined ? fallback : (row.value as T);
}

export async function setMeta(key: string, value: unknown, d: TabspaceDB = db) {
  await d.meta.put({ key, value });
}
