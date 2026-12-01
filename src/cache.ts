/** Translation cache keyed by hash(segment) + language pair + model, so nothing is ever translated twice. */
export interface Cache {
  get(keys: string[]): Promise<(string | undefined)[]>;
  put(entries: [string, string][]): Promise<void>;
}

/** cyrb53: fast 53-bit string hash. Length is appended to make collisions negligible. */
export function hash(s: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36) + '.' + s.length.toString(36);
}

export const cacheKey = (model: string, src: string, tgt: string, text: string) =>
  `${model}|${src}>${tgt}|${hash(text)}`;

export class MemoryCache implements Cache {
  private m = new Map<string, string>();
  async get(keys: string[]) {
    return keys.map((k) => this.m.get(k));
  }
  async put(entries: [string, string][]) {
    for (const [k, v] of entries) this.m.set(k, v);
  }
}

export class IdbCache implements Cache {
  private db?: Promise<IDBDatabase>;

  private open(): Promise<IDBDatabase> {
    return (this.db ??= new Promise((resolve, reject) => {
      const req = indexedDB.open('booktranslate', 1);
      req.onupgradeneeded = () => req.result.createObjectStore('seg');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    }));
  }

  async get(keys: string[]) {
    const store = (await this.open()).transaction('seg').objectStore('seg');
    return Promise.all(
      keys.map(
        (k) =>
          new Promise<string | undefined>((resolve, reject) => {
            const r = store.get(k);
            r.onsuccess = () => resolve(r.result);
            r.onerror = () => reject(r.error);
          }),
      ),
    );
  }

  async put(entries: [string, string][]) {
    const db = await this.open();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('seg', 'readwrite');
      const store = tx.objectStore('seg');
      for (const [k, v] of entries) store.put(v, k);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }
}
