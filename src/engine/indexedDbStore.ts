import type { LocalDatasetRecord } from './types.ts';

const DB_NAME = 'geosurvey_offline_store';
const DB_VERSION = 1;
const STORE_META = 'datasets_meta';
const STORE_BLOBS = 'datasets_blobs';
// Keep IndexedDB blobs under 40 MB to avoid Android WebView quota exhaustion; larger files stay live in memory for the session
const MAX_PERSIST_BLOB_BYTES = 40 * 1024 * 1024;

// In-memory registry of active ObjectURLs & parsed GeoJSON payloads for zero-copy huge file rendering
const sessionObjectUrls = new Map<string, string>();
const sessionParsedData = new Map<string, unknown>();
const sessionTileMaps = new Map<string, Map<string, string>>();

export function registerSessionObjectUrl(id: string, url: string): void {
  const prev = sessionObjectUrls.get(id);
  if (prev && prev.startsWith('blob:') && prev !== url) {
    URL.revokeObjectURL(prev);
  }
  sessionObjectUrls.set(id, url);
}

export function getSessionObjectUrl(id: string): string | undefined {
  return sessionObjectUrls.get(id);
}

export function registerSessionParsedData(id: string, data: unknown): void {
  sessionParsedData.set(id, data);
}

export function consumeSessionParsedData(id: string): unknown | undefined {
  return sessionParsedData.get(id);
}

export function registerSessionTileMap(id: string, map: Map<string, string>): void {
  sessionTileMaps.set(id, map);
}

export function getSessionTileMap(id: string): Map<string, string> | undefined {
  return sessionTileMaps.get(id);
}

export function revokeSessionDataset(id: string): void {
  const url = sessionObjectUrls.get(id);
  if (url && url.startsWith('blob:')) {
    URL.revokeObjectURL(url);
  }
  sessionObjectUrls.delete(id);
  sessionParsedData.delete(id);
  const tileMap = sessionTileMaps.get(id);
  if (tileMap) {
    for (const u of tileMap.values()) {
      if (u.startsWith('blob:')) URL.revokeObjectURL(u);
    }
    sessionTileMaps.delete(id);
  }
}

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_META)) {
          db.createObjectStore(STORE_META, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(STORE_BLOBS)) {
          db.createObjectStore(STORE_BLOBS);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function saveClientDataset(
  record: LocalDatasetRecord,
  blob?: Blob | null
): Promise<boolean> {
  if (!blob || blob.size > MAX_PERSIST_BLOB_BYTES) {
    return false;
  }
  const db = await openDb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction([STORE_META, STORE_BLOBS], 'readwrite');
      tx.objectStore(STORE_META).put({ ...record, isClientLocal: true });
      tx.objectStore(STORE_BLOBS).put(blob, record.id);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

export async function listClientDatasets(): Promise<LocalDatasetRecord[]> {
  const db = await openDb();
  if (!db) return [];
  return new Promise((resolve) => {
    try {
      const tx = db.transaction([STORE_META], 'readonly');
      const req = tx.objectStore(STORE_META).getAll();
      req.onsuccess = () => {
        const rows = (req.result || []) as LocalDatasetRecord[];
        resolve(rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt)));
      };
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

export async function getClientDatasetBlob(id: string): Promise<Blob | null> {
  const db = await openDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction([STORE_BLOBS], 'readonly');
      const req = tx.objectStore(STORE_BLOBS).get(id);
      req.onsuccess = () => resolve((req.result as Blob) || null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function deleteClientDataset(id: string): Promise<void> {
  revokeSessionDataset(id);
  const db = await openDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction([STORE_META, STORE_BLOBS], 'readwrite');
      tx.objectStore(STORE_META).delete(id);
      tx.objectStore(STORE_BLOBS).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}
