'use client';

export const DB_NAME = 'ai-design-review-demo-db';
export const DB_VERSION = 2;

export const STORE_NAMES = {
  projects: 'projects',
  assets: 'assets',
  reviews: 'reviews',
  agentIssues: 'agentIssues',
  crossExaminations: 'crossExaminations',
  consolidatedIssues: 'consolidatedIssues',
  humanDecisions: 'humanDecisions',
  canvasSnapshots: 'canvasSnapshots',
  criteria: 'criteria',
  tierFeedbacks: 'tierFeedbacks',
  iterationTasks: 'iterationTasks',
} as const;

export type StoreName = (typeof STORE_NAMES)[keyof typeof STORE_NAMES];

let dbPromise: Promise<IDBDatabase> | null = null;

export function openDatabase(): Promise<IDBDatabase> {
  if (typeof window === 'undefined' || !('indexedDB' in window)) {
    return Promise.reject(new Error('当前环境不支持 IndexedDB 本地存储'));
  }

  if (dbPromise) {
    return dbPromise;
  }

  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    const request = window.indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;

      if (!db.objectStoreNames.contains(STORE_NAMES.projects)) {
        db.createObjectStore(STORE_NAMES.projects, { keyPath: 'project_id' });
      }

      if (!db.objectStoreNames.contains(STORE_NAMES.assets)) {
        const store = db.createObjectStore(STORE_NAMES.assets, { keyPath: 'asset_id' });
        store.createIndex('by_project_id', 'project_id', { unique: false });
      }

      if (!db.objectStoreNames.contains(STORE_NAMES.reviews)) {
        const store = db.createObjectStore(STORE_NAMES.reviews, { keyPath: 'review_id' });
        store.createIndex('by_project_id', 'project_id', { unique: false });
      }

      if (!db.objectStoreNames.contains(STORE_NAMES.agentIssues)) {
        const store = db.createObjectStore(STORE_NAMES.agentIssues, { keyPath: 'issue_id' });
        store.createIndex('by_project_id', 'project_id', { unique: false });
      }

      if (!db.objectStoreNames.contains(STORE_NAMES.crossExaminations)) {
        const store = db.createObjectStore(STORE_NAMES.crossExaminations, { keyPath: 'cross_id' });
        store.createIndex('by_project_id', 'project_id', { unique: false });
      }

      if (!db.objectStoreNames.contains(STORE_NAMES.consolidatedIssues)) {
        const store = db.createObjectStore(STORE_NAMES.consolidatedIssues, {
          keyPath: 'consolidated_id',
        });
        store.createIndex('by_project_id', 'project_id', { unique: false });
      }

      if (!db.objectStoreNames.contains(STORE_NAMES.humanDecisions)) {
        const store = db.createObjectStore(STORE_NAMES.humanDecisions, { keyPath: 'target_id' });
        store.createIndex('by_project_id', 'project_id', { unique: false });
      }

      if (!db.objectStoreNames.contains(STORE_NAMES.canvasSnapshots)) {
        db.createObjectStore(STORE_NAMES.canvasSnapshots, { keyPath: 'project_id' });
      }

      if (!db.objectStoreNames.contains(STORE_NAMES.criteria)) {
        const store = db.createObjectStore(STORE_NAMES.criteria, { keyPath: 'criterion_id' });
        store.createIndex('by_project_id', 'project_id', { unique: false });
      }

      if (!db.objectStoreNames.contains(STORE_NAMES.tierFeedbacks)) {
        const store = db.createObjectStore(STORE_NAMES.tierFeedbacks, { keyPath: 'feedback_id' });
        store.createIndex('by_project_id', 'project_id', { unique: false });
      }

      if (!db.objectStoreNames.contains(STORE_NAMES.iterationTasks)) {
        const store = db.createObjectStore(STORE_NAMES.iterationTasks, { keyPath: 'task_id' });
        store.createIndex('by_project_id', 'project_id', { unique: false });
      }
    };

    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      resolve(db);
    };

    request.onerror = () => {
      dbPromise = null;
      reject(request.error ?? new Error('打开 IndexedDB 失败'));
    };

    request.onblocked = () => {
      dbPromise = null;
      reject(new Error('本地数据库正在升级，请关闭本网站的其他旧标签页后刷新重试'));
    };
  });

  return dbPromise;
}

/**
 * Executes a write transaction and resolves ONLY after tx.oncomplete fires.
 * Guarantees UI "保存成功" toasts are never shown before persistence completes.
 */
export async function runWriteTx(
  storeNames: StoreName | StoreName[],
  fn: (tx: IDBTransaction) => void
): Promise<void> {
  const db = await openDatabase();
  const names = Array.isArray(storeNames) ? storeNames : [storeNames];

  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(names, 'readwrite');
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB 写入事务失败'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB 写入事务已中止'));

    try {
      fn(tx);
    } catch (error) {
      tx.abort();
      reject(error);
    }
  });
}

export async function getByKey<T>(storeName: StoreName, key: IDBValidKey): Promise<T | undefined> {
  const db = await openDatabase();
  return new Promise<T | undefined>((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const req = tx.objectStore(storeName).get(key);
    req.onsuccess = () => resolve(req.result as T | undefined);
    req.onerror = () => reject(req.error ?? new Error(`读取 ${storeName} 失败`));
  });
}

export async function getAllFromStore<T>(storeName: StoreName): Promise<T[]> {
  const db = await openDatabase();
  return new Promise<T[]>((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const req = tx.objectStore(storeName).getAll();
    req.onsuccess = () => resolve((req.result as T[]) ?? []);
    req.onerror = () => reject(req.error ?? new Error(`读取列表 ${storeName} 失败`));
  });
}

export async function getAllByIndex<T>(
  storeName: StoreName,
  indexName: string,
  key: IDBValidKey
): Promise<T[]> {
  const db = await openDatabase();
  return new Promise<T[]>((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const req = tx.objectStore(storeName).index(indexName).getAll(key);
    req.onsuccess = () => resolve((req.result as T[]) ?? []);
    req.onerror = () => reject(req.error ?? new Error(`按索引读取 ${storeName} 失败`));
  });
}
