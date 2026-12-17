import { STORAGE_META_KEY } from '../constants';

export interface LocalCacheMeta {
  /** The browser cache may contain edits not confirmed as saved in the project folders. */
  dirty: boolean;
  /** The unsaved edits came from a full import/reset, so existing folders should be archived first. */
  replaceAll: boolean;
}

type MetaReader = Pick<Storage, 'getItem'>;
type MetaWriter = Pick<Storage, 'setItem'>;

export function readLocalCacheMeta(storage: MetaReader | null): LocalCacheMeta {
  if (storage === null) return { dirty: false, replaceAll: false };
  try {
    const raw = storage.getItem(STORAGE_META_KEY);
    if (!raw) return { dirty: false, replaceAll: false };
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return { dirty: false, replaceAll: false };
    }
    const record = parsed as Record<string, unknown>;
    return { dirty: record.dirty === true, replaceAll: record.replaceAll === true };
  } catch {
    return { dirty: false, replaceAll: false };
  }
}

export function writeLocalCacheMeta(storage: MetaWriter | null, meta: LocalCacheMeta): void {
  if (storage === null) return;
  try {
    storage.setItem(
      STORAGE_META_KEY,
      JSON.stringify({ dirty: meta.dirty === true, replaceAll: meta.replaceAll === true }),
    );
  } catch {
    // The cache is a fallback; a full or unavailable localStorage must not break saves.
  }
}
