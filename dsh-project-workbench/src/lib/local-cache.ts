import { STORAGE_CLEANUP_KEY, STORAGE_META_KEY, STORAGE_PREFS_KEY } from '../constants';

export type StoredGanttZoom = 'fit' | 'month' | 'week' | 'day';

const VALID_GANTT_ZOOMS = new Set<StoredGanttZoom>(['fit', 'month', 'week', 'day']);

export interface WorkbenchPrefs {
  /** Whether the main workbench panel expands to full available width. */
  wideLayout: boolean;
  /** Last selected Gantt zoom preset. */
  ganttZoom: StoredGanttZoom;
  /** Whether the Gantt chart card on Overview starts expanded. */
  overviewGanttOpen: boolean;
}

const DEFAULT_PREFS: WorkbenchPrefs = {
  wideLayout: false,
  ganttZoom: 'fit',
  overviewGanttOpen: true,
};

export interface LocalCacheMeta {
  /** The browser cache may contain edits not confirmed as saved in the project folders. */
  dirty: boolean;
  /** The unsaved edits came from a full import/reset, so existing folders should be archived first. */
  replaceAll: boolean;
}

type MetaReader = Pick<Storage, 'getItem'>;
type MetaWriter = Pick<Storage, 'setItem'> & Partial<Pick<Storage, 'removeItem'>>;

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

export interface PendingAttachmentDeletion {
  projectId: string;
  storedName: string;
}

const PENDING_PROJECT_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const PENDING_STORED_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

/** Read the tiny journal of attachment files awaiting deletion after a save. */
export function readPendingAttachmentDeletions(storage: MetaReader | null): PendingAttachmentDeletion[] {
  if (storage === null) return [];
  try {
    const raw = storage.getItem(STORAGE_CLEANUP_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    const entries: PendingAttachmentDeletion[] = [];
    for (const item of parsed) {
      if (typeof item !== 'object' || item === null || Array.isArray(item)) continue;
      const record = item as Record<string, unknown>;
      if (
        typeof record.projectId !== 'string' ||
        !PENDING_PROJECT_PATTERN.test(record.projectId) ||
        typeof record.storedName !== 'string' ||
        !PENDING_STORED_NAME_PATTERN.test(record.storedName) ||
        seen.has(record.storedName)
      ) {
        continue;
      }
      seen.add(record.storedName);
      entries.push({ projectId: record.projectId, storedName: record.storedName });
    }
    return entries;
  } catch {
    return [];
  }
}

export function writePendingAttachmentDeletions(
  storage: MetaWriter | null,
  entries: PendingAttachmentDeletion[],
): void {
  if (storage === null) return;
  try {
    if (entries.length === 0) {
      storage.removeItem?.(STORAGE_CLEANUP_KEY);
      return;
    }
    storage.setItem(STORAGE_CLEANUP_KEY, JSON.stringify(entries));
  } catch {
    // The cleanup journal is best-effort; a full localStorage must not break saves.
  }
}

export function readWorkbenchPrefs(storage: MetaReader | null): WorkbenchPrefs {
  if (storage === null) return { ...DEFAULT_PREFS };
  try {
    const raw = storage.getItem(STORAGE_PREFS_KEY);
    if (!raw) return { ...DEFAULT_PREFS };
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return { ...DEFAULT_PREFS };
    }
    const record = parsed as Record<string, unknown>;
    const rawZoom = record.ganttZoom;
    const ganttZoom: StoredGanttZoom =
      typeof rawZoom === 'string' && VALID_GANTT_ZOOMS.has(rawZoom as StoredGanttZoom)
        ? (rawZoom as StoredGanttZoom)
        : 'fit';
    return {
      wideLayout: record.wideLayout === true,
      ganttZoom,
      overviewGanttOpen: typeof record.overviewGanttOpen === 'boolean' ? record.overviewGanttOpen : true,
    };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

export function writeWorkbenchPrefs(storage: MetaWriter | null, prefs: WorkbenchPrefs): void {
  if (storage === null) return;
  try {
    storage.setItem(
      STORAGE_PREFS_KEY,
      JSON.stringify({
        wideLayout: prefs.wideLayout === true,
        ganttZoom: VALID_GANTT_ZOOMS.has(prefs.ganttZoom) ? prefs.ganttZoom : 'fit',
        overviewGanttOpen: prefs.overviewGanttOpen !== false,
      }),
    );
  } catch {
    // UI preferences are best-effort.
  }
}
