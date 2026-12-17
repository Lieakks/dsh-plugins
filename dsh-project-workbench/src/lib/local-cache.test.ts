import { describe, expect, it } from 'vitest';
import { STORAGE_CLEANUP_KEY, STORAGE_META_KEY } from '../constants';
import {
  readLocalCacheMeta,
  readPendingAttachmentDeletions,
  writeLocalCacheMeta,
  writePendingAttachmentDeletions,
} from './local-cache';

function memoryStorage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value);
    },
    removeItem: (key: string) => {
      values.delete(key);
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

describe('pending attachment cleanup journal', () => {
  it('round-trips valid entries and ignores malformed or unsafe ones', () => {
    const storage = memoryStorage({
      [STORAGE_CLEANUP_KEY]: JSON.stringify([
        { projectId: 'p-1', storedName: 'doc-1-abc.pdf' },
        { projectId: '../bad', storedName: 'doc-2.pdf' },
        { projectId: 'p-2', storedName: '../escape' },
        { projectId: 'p-1', storedName: 'doc-1-abc.pdf' },
      ]),
    });
    expect(readPendingAttachmentDeletions(storage)).toEqual([
      { projectId: 'p-1', storedName: 'doc-1-abc.pdf' },
    ]);
    expect(readPendingAttachmentDeletions(memoryStorage())).toEqual([]);
    expect(readPendingAttachmentDeletions(null)).toEqual([]);
  });

  it('writes and clears the journal', () => {
    const storage = memoryStorage();
    writePendingAttachmentDeletions(storage, [{ projectId: 'p-1', storedName: 'doc-1.pdf' }]);
    expect(JSON.parse(storage.values.get(STORAGE_CLEANUP_KEY)!)).toEqual([
      { projectId: 'p-1', storedName: 'doc-1.pdf' },
    ]);
    writePendingAttachmentDeletions(storage, []);
    expect(storage.values.has(STORAGE_CLEANUP_KEY)).toBe(false);
  });
});
