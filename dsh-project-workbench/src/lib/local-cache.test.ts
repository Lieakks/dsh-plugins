import { describe, expect, it } from 'vitest';
import { STORAGE_META_KEY } from '../constants';
import { readLocalCacheMeta, writeLocalCacheMeta } from './local-cache';

function memoryStorage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value);
    },
    values,
  };
}

describe('browser cache metadata', () => {
  it('round-trips dirty and replace-all flags', () => {
    const storage = memoryStorage();
    expect(readLocalCacheMeta(storage)).toEqual({ dirty: false, replaceAll: false });
    writeLocalCacheMeta(storage, { dirty: true, replaceAll: true });
    expect(JSON.parse(storage.values.get(STORAGE_META_KEY)!)).toEqual({ dirty: true, replaceAll: true });
    expect(readLocalCacheMeta(storage)).toEqual({ dirty: true, replaceAll: true });
  });

  it('treats malformed metadata as clean and tolerates missing storage', () => {
    expect(readLocalCacheMeta(memoryStorage({ [STORAGE_META_KEY]: '{bad' }))).toEqual({
      dirty: false,
      replaceAll: false,
    });
    expect(readLocalCacheMeta(null)).toEqual({ dirty: false, replaceAll: false });
    expect(() => writeLocalCacheMeta(null, { dirty: true, replaceAll: false })).not.toThrow();
  });
});
