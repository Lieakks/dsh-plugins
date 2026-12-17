import { describe, expect, it } from 'vitest';
import { STORAGE_BACKUP_KEY, STORAGE_KEY } from '../constants';
import { createSeedData } from '../data/seed';
import { loadInitialWorkspaceFrom, removedProjectIdsBetween } from './WorkspaceContext';

function memoryStorage(initial: Record<string, string> = {}, failWrites = false, failReads = false) {
  const values = new Map(Object.entries(initial));
  return {
    values,
    storage: {
      getItem(key: string) {
        if (failReads) throw new Error('blocked');
        return values.get(key) ?? null;
      },
      setItem(key: string, value: string) {
        if (failWrites) throw new Error('quota');
        values.set(key, value);
      },
    },
  };
}

describe('workspace bootstrap', () => {
  it('seeds an empty workspace without a notice', () => {
    const { storage } = memoryStorage();
    const loaded = loadInitialWorkspaceFrom(storage);
    expect(loaded.data.projects).toHaveLength(2);
    expect(loaded.notice).toBeNull();
    expect(loaded.storageStatus).toBe('saved');
  });

  it('loads valid stored data', () => {
    const seed = createSeedData();
    const { storage } = memoryStorage({ [STORAGE_KEY]: JSON.stringify(seed) });
    const loaded = loadInitialWorkspaceFrom(storage);
    expect(loaded.data.projects.map((project) => project.id)).toEqual(seed.projects.map((project) => project.id));
    expect(loaded.notice).toBeNull();
  });

  it('keeps a recovery copy of unreadable raw data instead of discarding it silently', () => {
    const raw = '{"version":1,"projects":"broken"}';
    const { storage, values } = memoryStorage({ [STORAGE_KEY]: raw });
    const loaded = loadInitialWorkspaceFrom(storage);
    expect(loaded.data.projects).toHaveLength(2);
    expect(loaded.notice?.raw).toBe(raw);
    expect(values.get(STORAGE_BACKUP_KEY)).toBe(raw);
  });

  it('offers the raw copy even when the backup write fails', () => {
    const raw = 'not valid json';
    const { storage } = memoryStorage({ [STORAGE_KEY]: raw }, true);
    const loaded = loadInitialWorkspaceFrom(storage);
    expect(loaded.notice?.raw).toBe(raw);
    expect(loaded.notice?.message).toContain('未能写入备份');
  });

  it('reports a read failure instead of pretending data is saved', () => {
    const { storage } = memoryStorage({}, false, true);
    const loaded = loadInitialWorkspaceFrom(storage);
    expect(loaded.storageStatus).toBe('error');
    expect(loaded.notice?.raw).toBeNull();
    expect(loaded.data.projects).toHaveLength(2);
  });

  it('reports missing storage access', () => {
    const loaded = loadInitialWorkspaceFrom(null);
    expect(loaded.storageStatus).toBe('error');
    expect(loaded.data.projects).toHaveLength(2);
  });
});


describe('project folder removal hints', () => {
  it('reports only projects removed by a replace or import', () => {
    const before = createSeedData();
    const after = {
      ...before,
      projects: before.projects.slice(1),
      activeProjectId: before.projects[1]?.id ?? null,
    };
    expect(removedProjectIdsBetween(before, after)).toEqual([before.projects[0].id]);
    expect(removedProjectIdsBetween(before, before)).toEqual([]);
  });
});
