/**
 * 彩色模式 + 令牌字段 + 彩色发射历史的 IndexedDB 持久化。
 *
 * 与基础加权网的 wmn-lab-db 完全独立（库名 colored-net-lab-db），
 * 互不影响；记录是纯结构化克隆数据（模式定义、令牌字段、历史快照）。
 * 测试可经 fake-indexeddb/auto 注入全局 indexedDB。
 */

import { ColorExperimentRecord } from './types';

const DB_NAME = 'colored-net-lab-db';
const DB_VERSION = 1;
const STORE = 'colorState';
export const COLOR_STORAGE_ID = 'current-color';

let dbPromise: Promise<IDBDatabase> | null = null;

export function openColorDatabase(idbFactory: IDBFactory = indexedDB): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = idbFactory.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        db.createObjectStore(STORE, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

/** 测试之间重置连接缓存 */
export function _resetColorDatabaseConnection(): void {
  dbPromise = null;
}

function tx<T>(mode: IDBTransactionMode, fn: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return openColorDatabase().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const transaction = db.transaction(STORE, mode);
        const request = fn(transaction.objectStore(STORE));
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      }),
  );
}

export const colorStore = {
  async save(record: ColorExperimentRecord): Promise<void> {
    await tx('readwrite', (store) => store.put(record));
  },
  async load(id: string = COLOR_STORAGE_ID): Promise<ColorExperimentRecord | undefined> {
    return tx('readonly', (store) => store.get(id) as IDBRequest<ColorExperimentRecord | undefined>);
  },
  async clear(): Promise<void> {
    await tx('readwrite', (store) => store.clear());
  },
};
