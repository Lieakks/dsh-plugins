import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PropsWithChildren,
} from 'react';
import { STORAGE_BACKUP_KEY, STORAGE_KEY } from '../constants';
import { createSeedData } from '../data/seed';
import { todayISO } from '../lib/format';
import {
  readLocalCacheMeta,
  readPendingAttachmentDeletions,
  writeLocalCacheMeta,
  writePendingAttachmentDeletions,
  type PendingAttachmentDeletion,
} from '../lib/local-cache';
import { uid } from '../lib/id';
import {
  MAX_DOCUMENT_BYTES,
  stripDocumentAttachments,
  stripRawDocumentAttachments,
} from '../lib/documents';
import {
  applyMilestonePatch,
  computeProgress,
  computeSubtreeDateBounds,
  milestoneSubtreeIds,
  normalizeMilestoneTree,
  recordSnapshot,
  statusForProgress,
} from '../lib/project';
import {
  deleteDocumentFile,
  loadWorkspaceState,
  saveWorkspaceState,
  uploadDocumentFile,
  WorkspaceConflictError,
} from '../lib/storage';
import { parseWorkspace, safeParseWorkspace } from '../lib/validation';
import { parseLoadedWorkspace } from '../lib/workspace-load';
import type {
  DocumentAttachment,
  DocumentInput,
  Milestone,
  MilestoneInput,
  MilestoneStatus,
  Project,
  ProjectDocument,
  ProjectInput,
  Risk,
  RiskInput,
  Stakeholder,
  StakeholderInput,
  TodoInput,
  TodoItem,
  WorkspaceData,
} from '../types';

export type StorageStatus = 'saved' | 'saving' | 'error';
export type StorageMode = 'filesystem' | 'local';

export interface StorageNotice {
  message: string;
  /** Raw stored data that could not be read, kept in memory so it can be downloaded. */
  raw: string | null;
}

export interface WorkspaceLoadOutcome {
  data: WorkspaceData;
  storageStatus: StorageStatus;
  notice: StorageNotice | null;
}

export interface SaveDocumentOptions {
  /** Existing document id; omit to create a new record. */
  documentId?: string;
  /** New original file to upload; replaces any existing attachment. */
  file?: File | null;
  /** Remove the existing attachment file when no new file is supplied. */
  removeAttachment?: boolean;
}

interface WorkspaceContextValue {
  data: WorkspaceData;
  activeProject: Project | null;
  /** True until the first read from the project folders (or its fallback) completes. */
  loading: boolean;
  storageStatus: StorageStatus;
  storageMode: StorageMode;
  storageRoot: string | null;
  storageFolders: Record<string, string>;
  storageWarnings: string[];
  storageNotice: StorageNotice | null;
  saveError: string | null;
  storageConflict: { message: string } | null;
  dismissStorageNotice: () => void;
  retrySave: () => void;
  reloadFromStorage: () => Promise<void>;
  forceSaveOverwrite: () => void;
  setActiveProject: (id: string) => void;
  createProject: (input: ProjectInput) => string;
  updateProject: (id: string, input: ProjectInput) => void;
  deleteProject: (id: string) => void;
  addMilestone: (input: MilestoneInput) => void;
  updateMilestone: (id: string, patch: Partial<MilestoneInput>) => void;
  updateMilestoneProgress: (id: string, progress: number) => void;
  alignParentMilestoneDates: (milestoneId: string) => void;
  deleteMilestone: (id: string) => void;
  addRisk: (input: RiskInput) => void;
  updateRisk: (id: string, patch: Partial<RiskInput>) => void;
  deleteRisk: (id: string) => void;
  /** Create or update one document record, optionally uploading/replacing its file. */
  saveDocument: (input: DocumentInput, options?: SaveDocumentOptions) => Promise<ProjectDocument>;
  /** Delete a document record and, after the metadata is saved, its attachment file. */
  deleteDocument: (id: string) => Promise<void>;
  replaceDocumentAttachment: (documentId: string, file: File) => Promise<ProjectDocument>;
  removeDocumentAttachment: (documentId: string) => Promise<void>;
  addStakeholder: (input: StakeholderInput) => void;
  updateStakeholder: (id: string, patch: Partial<StakeholderInput>) => void;
  deleteStakeholder: (id: string) => void;
  addTodo: (input: TodoInput) => void;
  addTodoToProject: (projectId: string, input: TodoInput) => void;
  updateTodo: (id: string, patch: Partial<TodoInput>) => void;
  toggleTodo: (id: string) => void;
  toggleTodoInProject: (projectId: string, id: string) => void;
  deleteTodo: (id: string) => void;
  restoreTodos: (todos: TodoItem[]) => void;
  clearCompletedTodos: () => void;
  importWorkspace: (value: unknown) => void;
  resetWorkspace: () => void;
}

const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);

type ReadWriteStorage = Pick<Storage, 'getItem' | 'setItem'>;

function browserStorage(): ReadWriteStorage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/**
 * Resolve the starting workspace without silently discarding unreadable stored data.
 * Invalid raw data is copied to a backup key (when storage is writable) and returned
 * in a notice so the panel can offer the raw copy for download before anything else.
 */
export function loadInitialWorkspaceFrom(storage: ReadWriteStorage | null): WorkspaceLoadOutcome {
  if (storage === null) {
    return {
      data: createSeedData(),
      storageStatus: 'error',
      notice: {
        message: '无法访问浏览器本地存储，当前更改可能无法保存。请检查浏览器隐私设置，并在继续编辑前导出备份。',
        raw: null,
      },
    };
  }

  let raw: string | null;
  try {
    raw = storage.getItem(STORAGE_KEY);
  } catch {
    return {
      data: createSeedData(),
      storageStatus: 'error',
      notice: {
        message: '读取浏览器本地存储失败，当前更改可能无法保存。请检查浏览器隐私设置，并导出备份。',
        raw: null,
      },
    };
  }

  if (raw === null || raw.trim() === '') {
    return { data: createSeedData(), storageStatus: 'saved', notice: null };
  }

  const parsed = safeParseWorkspace(raw);
  if (parsed) return { data: parsed, storageStatus: 'saved', notice: null };

  let backedUp = false;
  try {
    storage.setItem(STORAGE_BACKUP_KEY, raw);
    backedUp = true;
  } catch {
    backedUp = false;
  }

  return {
    data: createSeedData(),
    storageStatus: 'saved',
    notice: {
      message: backedUp
        ? '本地存储中的工作区数据无法读取（可能来自不兼容的版本或已损坏）。已载入演示数据，原数据已另存为浏览器本地备份；请在继续编辑前下载留存。'
        : '本地存储中的工作区数据无法读取（可能来自不兼容的版本或已损坏）。已载入演示数据，但原数据未能写入备份，请在继续编辑前立即下载留存。',
      raw,
    },
  };
}

/** Ids present before a replace/import but absent afterwards; these folders are archived by the Host. */
export function removedProjectIdsBetween(previous: WorkspaceData, next: WorkspaceData): string[] {
  const nextIds = new Set(next.projects.map((project) => project.id));
  return previous.projects.filter((project) => !nextIds.has(project.id)).map((project) => project.id);
}

function nowISO(): string {
  return new Date().toISOString();
}

function serializeWorkspace(data: WorkspaceData): string {
  return JSON.stringify(data);
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function createProjectRecord(input: ProjectInput, id: string): Project {
  const now = nowISO();
  return {
    id,
    ...input,
    milestones: [],
    risks: [],
    documents: [],
    stakeholders: [],
    todos: [],
    snapshots: [{ date: todayISO(), percent: 0 }],
    createdAt: now,
    updatedAt: now,
  };
}

/** Apply milestone changes, roll up parent state, and record today's snapshot. */
function applyMilestones(project: Project, milestones: Milestone[]): Project {
  const normalized = normalizeMilestoneTree(milestones);
  return {
    ...project,
    milestones: normalized,
    snapshots: recordSnapshot(project.snapshots, computeProgress(normalized)),
  };
}

export function WorkspaceProvider({ children }: PropsWithChildren) {
  const [initial] = useState<WorkspaceLoadOutcome>(() => loadInitialWorkspaceFrom(browserStorage()));
  const [data, setData] = useState<WorkspaceData>(initial.data);
  const [loading, setLoading] = useState(true);
  const [storageStatus, setStorageStatus] = useState<StorageStatus>(initial.storageStatus);
  const [storageMode, setStorageMode] = useState<StorageMode>('local');
  const [storageRoot, setStorageRoot] = useState<string | null>(null);
  const [storageFolders, setStorageFolders] = useState<Record<string, string>>({});
  const [storageWarnings, setStorageWarnings] = useState<string[]>([]);
  const [storageNotice, setStorageNotice] = useState<StorageNotice | null>(initial.notice);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [storageConflict, setStorageConflict] = useState<{ message: string } | null>(null);
  const clientWarningsRef = useRef<string[]>([]);
  const recoveryWarningRef = useRef<string | null>(null);

  const dataRef = useRef(data);
  const mountedRef = useRef(true);
  const hydratedRef = useRef(false);
  const lastSavedRef = useRef<string | null>(null);
  const revisionRef = useRef<string | null | undefined>(undefined);
  const forceNextSaveRef = useRef(false);
  const removedIdsRef = useRef<Set<string>>(new Set());
  const replaceAllVersionRef = useRef(0);
  const replaceAllAppliedRef = useRef(0);
  const saveQueueRef = useRef<Promise<void>>(Promise.resolve());
  const storageModeRef = useRef<StorageMode>('local');
  const saveErrorRef = useRef<string | null>(null);
  const pendingDeletionsRef = useRef<Map<string, PendingAttachmentDeletion>>(
    new Map(
      readPendingAttachmentDeletions(browserStorage()).map((entry) => [entry.storedName, entry]),
    ),
  );
  const attachmentWarningsRef = useRef<Map<string, string>>(new Map());
  const pendingMetadataWarningsRef = useRef<Map<string, string>>(new Map());

  const commitData = (updater: WorkspaceData | ((previous: WorkspaceData) => WorkspaceData)): WorkspaceData => {
    const previous = dataRef.current;
    const next = typeof updater === 'function' ? updater(previous) : updater;
    if (next === previous) return previous;
    dataRef.current = next;
    setData(next);
    return next;
  };

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    storageModeRef.current = storageMode;
  }, [storageMode]);

  // Hydrate from the Host's project folders. An empty root migrates the browser's
  // existing data (or seeds the demo workspace) and saves it on the next effect pass.
  useEffect(() => {
    let cancelled = false;
    async function hydrate() {
      try {
        const state = await loadWorkspaceState();
        if (cancelled) return;
        setStorageRoot(state.storage.root);
        revisionRef.current = state.revision ?? null;
        if (state.initialized) {
          const raw = state.workspace ?? { version: 1, projects: [], activeProjectId: null };
          const loaded = parseLoadedWorkspace(raw, state.storage.folders);
          const parsed = loaded.workspace;

          // A previous save may have failed (or the tab closed mid-save) after a
          // change reached the browser cache. Recover that explicit local dirty state
          // instead of overwriting it with the older folder copy.
          const storage = browserStorage();
          let localRaw: string | null = null;
          try {
            localRaw = storage?.getItem(STORAGE_KEY) ?? null;
          } catch {
            localRaw = null;
          }
          const cacheMeta = readLocalCacheMeta(storage);
          const canRecoverLocal =
            cacheMeta.dirty &&
            typeof localRaw === 'string' &&
            localRaw.trim() !== '' &&
            initial.notice?.raw == null;
          if (canRecoverLocal && serializeWorkspace(initial.data) !== serializeWorkspace(parsed)) {
            const localIds = new Set(initial.data.projects.map((project) => project.id));
            removedIdsRef.current.clear();
            for (const hostProject of parsed.projects) {
              if (!localIds.has(hostProject.id)) removedIdsRef.current.add(hostProject.id);
            }
            if (cacheMeta.replaceAll) replaceAllVersionRef.current = 1;
            lastSavedRef.current = serializeWorkspace(parsed);
            hydratedRef.current = true;
            const recoveryWarning =
              '检测到浏览器缓存中有尚未写入项目文件夹的更改，已恢复并重新保存当前内容。';
            recoveryWarningRef.current = recoveryWarning;
            clientWarningsRef.current = loaded.warnings;
            setStorageWarnings([...state.storage.warnings, ...loaded.warnings, recoveryWarning]);
            commitData(initial.data);
            setStorageFolders(state.storage.folders);
            setStorageMode('filesystem');
            setStorageStatus('saving');
            setStorageNotice(null);
            setSaveError(null);
            setLoading(false);
            return;
          }

          recoveryWarningRef.current = null;
          clientWarningsRef.current = loaded.warnings;
          setStorageWarnings([...state.storage.warnings, ...loaded.warnings]);
          lastSavedRef.current = serializeWorkspace(parsed);
          hydratedRef.current = true;
          removedIdsRef.current.clear();
          commitData(parsed);
          setStorageFolders(state.storage.folders);
          setStorageMode('filesystem');
          setStorageStatus('saved');
          setStorageNotice(null);
          setSaveError(null);
          setLoading(false);
          // The folder workspace is authoritative here, so any journaled old
          // attachment files can be cleaned up once we know they are unreferenced.
          void drainPendingAttachmentDeletions();
          return;
        }

        // First run with folder storage: migrate browser data or seed the demo workspace.
        hydratedRef.current = true;
        lastSavedRef.current = null;
        recoveryWarningRef.current = null;
        clientWarningsRef.current = [];
        setStorageWarnings(state.storage.warnings);
        commitData(initial.data);
        setStorageFolders({});
        setStorageMode('filesystem');
        setStorageStatus('saving');
        setSaveError(null);
        // An unreadable local snapshot still deserves its download banner, but a
        // browser-storage access failure no longer matters once folders work.
        if (initial.notice && initial.notice.raw === null) setStorageNotice(null);
        setLoading(false);
      } catch (error) {
        if (cancelled) return;
        // Keep the browser cache usable while folder storage is unreachable. A
        // previous dirty marker stays intact so edits can be recovered later.
        hydratedRef.current = true;
        lastSavedRef.current = serializeWorkspace(initial.data);
        setStorageMode('local');
        setStorageStatus('error');
        setStorageRoot(null);
        setStorageFolders({});
        setStorageWarnings([]);
        clientWarningsRef.current = [];
        recoveryWarningRef.current = null;
        setSaveError(
          `无法读取项目文件夹：${messageOf(error)}。当前显示浏览器缓存，更改不会写入项目文件夹；请检查 Host 插件和存储目录后刷新重试。`,
        );
        setLoading(false);
      }
    }
    void hydrate();
    return () => {
      cancelled = true;
    };
  }, [initial]);

  // Keep the latest committed data available to debounced/queued saves.
  useEffect(() => {
    dataRef.current = data;
  }, [data]);

  // Keep a browser cache for offline viewing and local fallback.
  useEffect(() => {
    dataRef.current = data;
    const storage = browserStorage();
    if (storage === null) {
      if (storageMode === 'local') {
        setStorageStatus('error');
        setSaveError('浏览器本地存储不可用，当前修改可能无法保存。');
      }
      return;
    }
    try {
      storage.setItem(STORAGE_KEY, JSON.stringify(data));
    } catch {
      if (storageMode === 'local') {
        setStorageStatus('error');
        setSaveError('浏览器本地存储写入失败，当前修改可能无法保存。请导出备份。');
      }
    }
    if (!hydratedRef.current) return;
    const previousMeta = readLocalCacheMeta(storage);
    const unsaved = serializeWorkspace(data) !== lastSavedRef.current;
    const replaceAll = replaceAllVersionRef.current > replaceAllAppliedRef.current;
    // In fallback mode we cannot compare against the Host, so never clear a dirty
    // marker that an earlier failed/slow save left behind.
    const dirty = storageMode === 'local' ? previousMeta.dirty || unsaved || replaceAll : unsaved || replaceAll;
    writeLocalCacheMeta(storage, { dirty, replaceAll });
  }, [data, loading, storageMode]);

  async function persistCurrent(): Promise<void> {
    // Finish a queued write even if the panel unmounted; only React state updates need the guard.
    if (!hydratedRef.current) return;
    const snapshot = dataRef.current;
    const serialized = serializeWorkspace(snapshot);
    if (serialized === lastSavedRef.current) {
      saveErrorRef.current = null;
      const replaceAllPending = replaceAllVersionRef.current > replaceAllAppliedRef.current;
      writeLocalCacheMeta(browserStorage(), {
        dirty: replaceAllPending,
        replaceAll: replaceAllPending,
      });
      if (mountedRef.current) setStorageStatus('saved');
      // Retry journaled cleanups when the saved state is also the current state.
      // Otherwise a newer change may still reference the file.
      if (
        pendingDeletionsRef.current.size > 0 &&
        serializeWorkspace(dataRef.current) === lastSavedRef.current
      ) {
        void drainPendingAttachmentDeletions();
      }
      return;
    }
    const removed = Array.from(removedIdsRef.current);
    const replaceAllVersion = replaceAllVersionRef.current;
    const replaceAll = replaceAllVersion > replaceAllAppliedRef.current;
    const force = forceNextSaveRef.current;
    const expectedRevision = revisionRef.current;
    if (mountedRef.current) setStorageStatus('saving');
    try {
      const saved = await saveWorkspaceState(snapshot, removed, {
        replaceAll,
        ...(expectedRevision !== undefined ? { expectedRevision } : {}),
        ...(force ? { force: true } : {}),
      });
      if (saved.revision !== undefined) revisionRef.current = saved.revision;
      forceNextSaveRef.current = false;
      const currentIds = new Set(dataRef.current.projects.map((project) => project.id));
      // Keep removals that happened while this request was in flight; drop the ones saved now.
      for (const id of removed) {
        if (!currentIds.has(id)) removedIdsRef.current.delete(id);
      }
      for (const id of Array.from(removedIdsRef.current)) {
        if (currentIds.has(id)) removedIdsRef.current.delete(id);
      }
      if (replaceAll && replaceAllVersion > replaceAllAppliedRef.current) {
        replaceAllAppliedRef.current = replaceAllVersion;
      }
      lastSavedRef.current = serialized;
      saveErrorRef.current = null;
      const replaceAllPending = replaceAllVersionRef.current > replaceAllAppliedRef.current;
      writeLocalCacheMeta(browserStorage(), {
        dirty: serializeWorkspace(dataRef.current) !== lastSavedRef.current || replaceAllPending,
        replaceAll: replaceAllPending,
      });
      const snapshotIsCurrent = serializeWorkspace(dataRef.current) === serialized;
      if (!mountedRef.current) {
        if (snapshotIsCurrent) {
          pendingMetadataWarningsRef.current.clear();
          void drainPendingAttachmentDeletions();
        }
        return;
      }
      setStorageRoot(saved.storage.root);
      setStorageFolders(saved.storage.folders);
      // The recovery warning has served its purpose once a save succeeds; folder
      // warnings about unreadable files remain until the user fixes them.
      recoveryWarningRef.current = null;
      setStorageWarnings([
        ...new Set([
          ...saved.storage.warnings,
          ...clientWarningsRef.current,
          ...attachmentWarningsRef.current.values(),
          ...pendingMetadataWarningsRef.current.values(),
        ]),
      ]);
      setStorageMode('filesystem');
      setSaveError(null);
      setStorageConflict(null);
      setStorageStatus(snapshotIsCurrent ? 'saved' : 'saving');
      // Never delete a file referenced by an older snapshot that just became the
      // persisted project.json; wait until the snapshot containing the replacement
      // has been written (the queued save for that snapshot will drain).
      if (snapshotIsCurrent) {
        clearMetadataWarnings();
        void drainPendingAttachmentDeletions();
      }
    } catch (error) {
      if (error instanceof WorkspaceConflictError) {
        saveErrorRef.current = error.message;
        if (!mountedRef.current) return;
        setStorageStatus('error');
        setSaveError(error.message);
        setStorageConflict({ message: error.message });
        return;
      }
      const message = `保存项目文件夹失败：${messageOf(error)}`;
      saveErrorRef.current = message;
      if (!mountedRef.current) return;
      setStorageStatus('error');
      setSaveError(message);
    }
  }

  function enqueueSave(): void {
    saveQueueRef.current = saveQueueRef.current.then(persistCurrent, persistCurrent);
  }

  /**
   * Force the current snapshot through the save queue and report whether it is now
   * persisted. Attachment operations use this before uploads and before deleting
   * replaced files, so project.json never points at a file that was never written.
   */
  async function flushSave(): Promise<boolean> {
    if (!hydratedRef.current || storageModeRef.current !== 'filesystem') return false;
    const target = serializeWorkspace(dataRef.current);
    if (lastSavedRef.current === target && saveErrorRef.current === null) return true;
    saveErrorRef.current = null;
    enqueueSave();
    await saveQueueRef.current;
    return lastSavedRef.current === target && saveErrorRef.current === null;
  }

  function retrySave(): void {
    if (storageMode !== 'filesystem' || !hydratedRef.current) return;
    saveErrorRef.current = null;
    setSaveError(null);
    setStorageStatus('saving');
    enqueueSave();
  }

  function forceSaveOverwrite(): void {
    if (storageMode !== 'filesystem' || !hydratedRef.current) return;
    forceNextSaveRef.current = true;
    saveErrorRef.current = null;
    setSaveError(null);
    setStorageConflict(null);
    setStorageStatus('saving');
    enqueueSave();
  }

  async function reloadFromStorage(): Promise<void> {
    const state = await loadWorkspaceState();
    revisionRef.current = state.revision ?? null;
    forceNextSaveRef.current = false;
    setStorageRoot(state.storage.root);
    const raw = state.workspace ?? { version: 1, projects: [], activeProjectId: null };
    const loaded = parseLoadedWorkspace(raw, state.storage.folders);
    const parsed = loaded.workspace;
    clientWarningsRef.current = loaded.warnings;
    recoveryWarningRef.current = null;
    removedIdsRef.current.clear();
    replaceAllAppliedRef.current = replaceAllVersionRef.current;
    lastSavedRef.current = serializeWorkspace(parsed);
    saveErrorRef.current = null;
    writeLocalCacheMeta(browserStorage(), { dirty: false, replaceAll: false });
    commitData(parsed);
    if (!mountedRef.current) return;
    setStorageFolders(state.storage.folders);
    setStorageWarnings([...state.storage.warnings, ...loaded.warnings]);
    setStorageMode('filesystem');
    setStorageConflict(null);
    setSaveError(null);
    setStorageNotice(null);
    setStorageStatus('saved');
    void drainPendingAttachmentDeletions();
  }

  // Write-through for every edit. The queue keeps requests ordered, and the Host
  // serializes writes too; this avoids losing a pending edit when the panel closes.
  useEffect(() => {
    if (loading || storageMode !== 'filesystem' || !hydratedRef.current) return;
    const serialized = serializeWorkspace(data);
    if (serialized === lastSavedRef.current) return;
    setStorageStatus('saving');
    enqueueSave();
    // persistCurrent/enqueueSave read the latest refs; the save is driven by these values.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, loading, storageMode]);

  function dismissStorageNotice(): void {
    setStorageNotice(null);
  }

  const activeProject = useMemo(
    () => data.projects.find((project) => project.id === data.activeProjectId) ?? null,
    [data.activeProjectId, data.projects],
  );

  function mutateActiveProject(mutator: (project: Project) => Project): Project | null {
    const previous = dataRef.current;
    if (!previous.activeProjectId) return null;
    const target = previous.projects.find((project) => project.id === previous.activeProjectId);
    if (!target) return null;
    const updated = { ...mutator(target), updatedAt: nowISO() };
    commitData({
      ...previous,
      projects: previous.projects.map((project) =>
        project.id === previous.activeProjectId ? updated : project,
      ),
    });
    return updated;
  }

  function setActiveProject(id: string): void {
    const previous = dataRef.current;
    if (!previous.projects.some((project) => project.id === id)) return;
    commitData({ ...previous, activeProjectId: id });
  }

  function createProject(input: ProjectInput): string {
    const id = uid('p');
    const project = createProjectRecord(input, id);
    commitData((previous) => ({
      ...previous,
      projects: [...previous.projects, project],
      activeProjectId: id,
    }));
    return id;
  }

  function updateProject(id: string, input: ProjectInput): void {
    commitData((previous) => ({
      ...previous,
      projects: previous.projects.map((project) =>
        project.id === id ? { ...project, ...input, updatedAt: nowISO() } : project,
      ),
    }));
  }

  function deleteProject(id: string): void {
    removedIdsRef.current.add(id);
    commitData((previous) => {
      const remaining = previous.projects.filter((project) => project.id !== id);
      return {
        ...previous,
        projects: remaining,
        activeProjectId:
          previous.activeProjectId === id ? (remaining[0]?.id ?? null) : previous.activeProjectId,
      };
    });
  }

  function addMilestone(input: MilestoneInput): void {
    const milestone: Milestone = { ...input, id: uid('ms'), updatedAt: nowISO() };
    mutateActiveProject((project) => applyMilestones(project, [...project.milestones, milestone]));
  }

  function updateMilestone(id: string, patch: Partial<MilestoneInput>): void {
    mutateActiveProject((project) =>
      applyMilestones(project, applyMilestonePatch(project.milestones, id, patch, nowISO())),
    );
  }

  function updateMilestoneProgress(id: string, progress: number): void {
    mutateActiveProject((project) => {
      // Parent nodes are rolled up automatically; only leaf progress is user-editable.
      if (project.milestones.some((milestone) => milestone.parentId === id)) return project;
      return applyMilestones(
        project,
        project.milestones.map((milestone) => {
          if (milestone.id !== id) return milestone;
          const status: MilestoneStatus = statusForProgress(milestone.status, progress);
          return { ...milestone, progress, status, updatedAt: nowISO() };
        }),
      );
    });
  }

  function deleteMilestone(id: string): void {
    mutateActiveProject((project) => {
      const removed = milestoneSubtreeIds(project.milestones, id);
      return applyMilestones(
        {
          ...project,
          risks: project.risks.map((risk) =>
            risk.milestoneId && removed.has(risk.milestoneId)
              ? { ...risk, milestoneId: undefined }
              : risk,
          ),
          todos: (project.todos ?? []).map((todo) =>
            todo.milestoneId && removed.has(todo.milestoneId)
              ? { ...todo, milestoneId: undefined }
              : todo,
          ),
        },
        project.milestones.filter((milestone) => !removed.has(milestone.id)),
      );
    });
  }

  function alignParentMilestoneDates(milestoneId: string): void {
    mutateActiveProject((project) => {
      let nextMilestones = project.milestones;
      let cursorId: string | undefined = milestoneId;
      const visited = new Set<string>();
      const stamp = nowISO();
      while (cursorId && !visited.has(cursorId)) {
        visited.add(cursorId);
        const current = nextMilestones.find((milestone) => milestone.id === cursorId);
        if (!current) break;
        const bounds = computeSubtreeDateBounds({ ...project, milestones: nextMilestones }, cursorId);
        if (bounds) {
          const currentStart = current.startDate && current.startDate <= current.dueDate ? current.startDate : bounds.minStart;
          const nextStart = bounds.minStart < currentStart ? bounds.minStart : current.startDate;
          const nextDue = bounds.maxDue > current.dueDate ? bounds.maxDue : current.dueDate;
          if (nextStart !== current.startDate || nextDue !== current.dueDate) {
            nextMilestones = applyMilestonePatch(
              nextMilestones,
              cursorId,
              {
                ...(nextStart ? { startDate: nextStart } : {}),
                dueDate: nextDue,
              },
              stamp,
            );
          }
        }
        cursorId = current.parentId;
      }
      return applyMilestones(project, nextMilestones);
    });
  }

  function addRisk(input: RiskInput): void {
    const today = todayISO();
    const risk: Risk = {
      ...input,
      id: uid('rk'),
      createdAt: today,
      updatedAt: today,
    };
    mutateActiveProject((project) => ({ ...project, risks: [...project.risks, risk] }));
  }

  function updateRisk(id: string, patch: Partial<RiskInput>): void {
    mutateActiveProject((project) => ({
      ...project,
      risks: project.risks.map((risk) =>
        risk.id === id ? { ...risk, ...patch, updatedAt: todayISO() } : risk,
      ),
    }));
  }

  function deleteRisk(id: string): void {
    mutateActiveProject((project) => ({
      ...project,
      risks: project.risks.filter((risk) => risk.id !== id),
    }));
  }

  function currentActiveProject(): Project | null {
    const current = dataRef.current;
    return current.projects.find((project) => project.id === current.activeProjectId) ?? null;
  }

  function persistPendingCleanup(): void {
    writePendingAttachmentDeletions(
      browserStorage(),
      Array.from(pendingDeletionsRef.current.values()),
    );
  }

  function isAttachmentReferenced(storedName: string): boolean {
    return dataRef.current.projects.some((project) =>
      project.documents.some((document) => document.attachment?.storedName === storedName),
    );
  }

  function setAttachmentWarning(storedName: string, message: string): void {
    const previous = attachmentWarningsRef.current.get(storedName);
    attachmentWarningsRef.current.set(storedName, message);
    if (!mountedRef.current) return;
    setStorageWarnings((existing) => {
      const withoutPrevious = previous ? existing.filter((warning) => warning !== previous) : existing;
      return withoutPrevious.includes(message) ? withoutPrevious : [...withoutPrevious, message];
    });
  }

  function clearAttachmentWarning(storedName: string): void {
    const previous = attachmentWarningsRef.current.get(storedName);
    if (!previous) return;
    attachmentWarningsRef.current.delete(storedName);
    if (!mountedRef.current) return;
    setStorageWarnings((existing) => existing.filter((warning) => warning !== previous));
  }

  function setMetadataWarning(storedName: string, message: string): void {
    const previous = pendingMetadataWarningsRef.current.get(storedName);
    pendingMetadataWarningsRef.current.set(storedName, message);
    if (!mountedRef.current) return;
    setStorageWarnings((existing) => {
      const withoutPrevious = previous ? existing.filter((warning) => warning !== previous) : existing;
      return withoutPrevious.includes(message) ? withoutPrevious : [...withoutPrevious, message];
    });
  }

  function clearMetadataWarnings(): void {
    if (pendingMetadataWarningsRef.current.size === 0) return;
    const messages = new Set(pendingMetadataWarningsRef.current.values());
    pendingMetadataWarningsRef.current.clear();
    if (!mountedRef.current) return;
    setStorageWarnings((existing) => existing.filter((warning) => !messages.has(warning)));
  }

  function isMissingAttachmentError(error: unknown): boolean {
    const message = messageOf(error);
    return (
      message.includes('找不到项目文件夹') ||
      message.includes('附件文件不存在') ||
      message.includes('不存在或已被删除') ||
      message.includes('不是普通文件')
    );
  }

  function queueAttachmentDeletion(projectId: string, storedName: string): void {
    pendingDeletionsRef.current.set(storedName, { projectId, storedName });
    persistPendingCleanup();
  }

  /**
   * Delete old attachments only after the metadata snapshot that stopped
   * referencing them has been persisted. Pending entries survive saves that fail
   * and are retried after the next successful save (or on the next load once the
   * folder workspace is authoritative again).
   */
  async function drainPendingAttachmentDeletions(): Promise<void> {
    for (const [storedName, entry] of Array.from(pendingDeletionsRef.current.entries())) {
      if (isAttachmentReferenced(storedName)) {
        pendingDeletionsRef.current.delete(storedName);
        persistPendingCleanup();
        clearAttachmentWarning(storedName);
        continue;
      }
      try {
        await deleteDocumentFile(entry.projectId, storedName);
        pendingDeletionsRef.current.delete(storedName);
        persistPendingCleanup();
        clearAttachmentWarning(storedName);
      } catch (error) {
        if (isMissingAttachmentError(error)) {
          // The folder/file is already gone (or the project was archived); nothing
          // left to clean, so do not keep retrying forever.
          pendingDeletionsRef.current.delete(storedName);
          persistPendingCleanup();
          clearAttachmentWarning(storedName);
          continue;
        }
        setAttachmentWarning(
          storedName,
          `旧附件文件清理失败（${storedName}），将在下次保存成功后重试：${messageOf(error)}`,
        );
      }
    }
  }

  /**
   * Save one document record. A new original file is uploaded before the metadata
   * is committed; a replaced/removed old file is deleted only after the new
   * project.json is confirmed on disk. This keeps project.json from pointing at a
   * file that was never written and keeps old files around if persistence fails.
   */
  async function discardUploadedAttachment(projectId: string, storedName: string): Promise<void> {
    // The upload completed but the project/document vanished before its metadata
    // could be committed. Journal the deletion through the same durable path.
    queueAttachmentDeletion(projectId, storedName);
    await drainPendingAttachmentDeletions();
  }

  /**
   * Save one document record. A new original file is uploaded before the metadata
   * is committed. The document is re-read after any await, so a concurrent edit or
   * removal is never overwritten by a stale snapshot. An old attachment is queued
   * for deletion only after the replacement metadata reaches project.json; failed
   * cleanup is journaled and retried after the next successful save.
   */
  async function persistDocument(
    input: DocumentInput | null,
    options: SaveDocumentOptions = {},
  ): Promise<ProjectDocument> {
    const project = currentActiveProject();
    if (!project) throw new Error('当前没有选中的项目');
    const existingId = options.documentId ?? null;
    const initialDocument = existingId
      ? (project.documents.find((document) => document.id === existingId) ?? null)
      : null;
    if (existingId && !initialDocument) throw new Error('文档记录不存在或已被删除');
    if (!existingId && !input) throw new Error('缺少文档信息');

    const documentId = existingId ?? uid('doc');
    const file = options.file ?? null;
    let uploaded: DocumentAttachment | null = null;
    if (file) {
      if (file.size === 0) throw new Error('不能上传空文件');
      if (file.size > MAX_DOCUMENT_BYTES) {
        throw new Error(`附件超过 ${Math.round(MAX_DOCUMENT_BYTES / (1024 * 1024))} MB 限制`);
      }
      if (storageModeRef.current !== 'filesystem') {
        throw new Error('文件存储暂不可用，无法上传附件；可先保存文档登记信息');
      }
      // A freshly created project may not have a folder until its first save.
      if (!(await flushSave())) {
        throw new Error(saveErrorRef.current ?? '当前工作区尚未保存到项目文件夹，无法上传附件');
      }
      uploaded = await uploadDocumentFile(project.id, documentId, file);
    }

    // Re-read after the upload: an edit or delete may have happened while it ran.
    const current = dataRef.current;
    const liveProject = current.projects.find((candidate) => candidate.id === project.id);
    if (!liveProject) {
      if (uploaded) await discardUploadedAttachment(project.id, uploaded.storedName);
      throw new Error('项目已不存在，无法保存文档');
    }
    let liveDocument: ProjectDocument | null = null;
    if (existingId) {
      liveDocument = liveProject.documents.find((document) => document.id === existingId) ?? null;
      if (!liveDocument) {
        if (uploaded) await discardUploadedAttachment(project.id, uploaded.storedName);
        throw new Error('文档记录已被删除，附件未保存');
      }
    }

    const removeAttachment = options.removeAttachment === true && !file;
    if (removeAttachment && liveDocument?.attachment && storageModeRef.current !== 'filesystem') {
      throw new Error('文件存储暂不可用，无法移除附件文件；请在恢复文件存储后重试');
    }

    const nextDocument: ProjectDocument = liveDocument
      ? { ...liveDocument }
      : { id: documentId, ...(input as DocumentInput) };
    if (input) Object.assign(nextDocument, input);
    if (uploaded) nextDocument.attachment = uploaded;
    else if (removeAttachment) delete nextDocument.attachment;

    const documents = liveDocument
      ? liveProject.documents.map((document) =>
          document.id === liveDocument.id ? nextDocument : document,
        )
      : [...liveProject.documents, nextDocument];
    commitData({
      ...current,
      projects: current.projects.map((candidate) =>
        candidate.id === liveProject.id
          ? { ...candidate, documents, updatedAt: nowISO() }
          : candidate,
      ),
    });

    const previousAttachment = liveDocument?.attachment;
    const replacementHappened = Boolean(file || removeAttachment);
    if (
      replacementHappened &&
      previousAttachment &&
      previousAttachment.storedName !== nextDocument.attachment?.storedName
    ) {
      queueAttachmentDeletion(liveProject.id, previousAttachment.storedName);
    }

    if (replacementHappened) {
      const persisted = await flushSave();
      if (persisted) {
        await drainPendingAttachmentDeletions();
      } else {
        if (previousAttachment) {
          setAttachmentWarning(
            previousAttachment.storedName,
            `旧附件文件待清理（${previousAttachment.storedName}）：保存成功后会自动删除`,
          );
        }
        if (uploaded) {
          setMetadataWarning(
            uploaded.storedName,
            `附件元数据尚未写入项目文件夹（${uploaded.storedName}）：保存成功后会自动完成`,
          );
        }
      }
    }
    return nextDocument;
  }

  async function replaceDocumentAttachment(documentId: string, file: File): Promise<ProjectDocument> {
    const project = currentActiveProject();
    const existing = project?.documents.find((document) => document.id === documentId);
    if (!project || !existing) throw new Error('文档记录不存在或已被删除');
    return persistDocument(null, { documentId, file });
  }

  async function removeDocumentAttachment(documentId: string): Promise<void> {
    const project = currentActiveProject();
    const existing = project?.documents.find((document) => document.id === documentId);
    if (!project || !existing?.attachment) return;
    if (storageModeRef.current !== 'filesystem') {
      throw new Error('文件存储暂不可用，无法移除附件文件；请在恢复文件存储后重试');
    }
    await persistDocument(null, { documentId, removeAttachment: true });
  }

  async function deleteDocument(id: string): Promise<void> {
    const project = currentActiveProject();
    const existing = project?.documents.find((document) => document.id === id);
    if (!project || !existing) return;
    if (existing.attachment && storageModeRef.current !== 'filesystem') {
      throw new Error('文件存储暂不可用，无法删除这条文档的附件文件；请在恢复文件存储后再删除');
    }
    const current = dataRef.current;
    commitData({
      ...current,
      projects: current.projects.map((candidate) =>
        candidate.id === project.id
          ? {
              ...candidate,
              documents: candidate.documents.filter((document) => document.id !== id),
              updatedAt: nowISO(),
            }
          : candidate,
      ),
    });
    if (existing.attachment) {
      queueAttachmentDeletion(project.id, existing.attachment.storedName);
      const persisted = await flushSave();
      if (persisted) {
        await drainPendingAttachmentDeletions();
      } else {
        setAttachmentWarning(
          existing.attachment.storedName,
          `旧附件文件待清理（${existing.attachment.storedName}）：保存成功后会自动删除`,
        );
      }
    }
  }

  function addStakeholder(input: StakeholderInput): void {
    const stakeholder: Stakeholder = {
      ...input,
      id: uid('sh'),
      updatedAt: todayISO(),
    };
    mutateActiveProject((project) => ({
      ...project,
      stakeholders: [...project.stakeholders, stakeholder],
    }));
  }

  function updateStakeholder(id: string, patch: Partial<StakeholderInput>): void {
    mutateActiveProject((project) => ({
      ...project,
      stakeholders: project.stakeholders.map((stakeholder) =>
        stakeholder.id === id
          ? { ...stakeholder, ...patch, updatedAt: todayISO() }
          : stakeholder,
      ),
    }));
  }

  function deleteStakeholder(id: string): void {
    mutateActiveProject((project) => ({
      ...project,
      stakeholders: project.stakeholders.filter((stakeholder) => stakeholder.id !== id),
    }));
  }

  function addTodoToProject(projectId: string, input: TodoInput): void {
    const title = input.title.trim();
    if (!title) return;
    const now = nowISO();
    const completed = input.completed === true;
    const dueDate = input.dueDate?.trim() || undefined;
    const milestoneId = input.milestoneId?.trim() || undefined;
    const note = input.note?.trim() || undefined;
    const todo: TodoItem = {
      id: uid('td'),
      title,
      completed,
      priority: input.priority,
      owner: input.owner.trim(),
      ...(dueDate ? { dueDate } : {}),
      ...(milestoneId ? { milestoneId } : {}),
      ...(note ? { note } : {}),
      createdAt: now,
      updatedAt: now,
      ...(completed ? { completedAt: now } : {}),
    };
    commitData((previous) => ({
      ...previous,
      projects: previous.projects.map((project) =>
        project.id === projectId
          ? { ...project, todos: [...(project.todos ?? []), todo], updatedAt: now }
          : project,
      ),
    }));
  }

  function addTodo(input: TodoInput): void {
    const activeId = dataRef.current.activeProjectId;
    if (!activeId) return;
    addTodoToProject(activeId, input);
  }

  function updateTodo(id: string, patch: Partial<TodoInput>): void {
    const now = nowISO();
    mutateActiveProject((project) => ({
      ...project,
      todos: (project.todos ?? []).map((todo) => {
        if (todo.id !== id) return todo;
        const nextTitle = 'title' in patch ? patch.title!.trim() : todo.title;
        if (!nextTitle) return todo;
        const nextCompleted = 'completed' in patch ? patch.completed === true : todo.completed;
        const nextDueDate = 'dueDate' in patch ? patch.dueDate?.trim() || undefined : todo.dueDate;
        const nextMilestoneId =
          'milestoneId' in patch ? patch.milestoneId?.trim() || undefined : todo.milestoneId;
        const nextNote = 'note' in patch ? patch.note?.trim() || undefined : todo.note;
        const next: TodoItem = {
          ...todo,
          title: nextTitle,
          completed: nextCompleted,
          priority: 'priority' in patch && patch.priority ? patch.priority : todo.priority,
          owner: 'owner' in patch ? (patch.owner ?? '').trim() : todo.owner,
          updatedAt: now,
        };
        if (nextDueDate) next.dueDate = nextDueDate;
        else delete next.dueDate;
        if (nextMilestoneId) next.milestoneId = nextMilestoneId;
        else delete next.milestoneId;
        if (nextNote) next.note = nextNote;
        else delete next.note;
        if (nextCompleted) next.completedAt = todo.completedAt ?? now;
        else delete next.completedAt;
        return next;
      }),
    }));
  }

  function toggleTodoInProject(projectId: string, id: string): void {
    const now = nowISO();
    commitData((previous) => ({
      ...previous,
      projects: previous.projects.map((project) => {
        if (project.id !== projectId) return project;
        return {
          ...project,
          todos: (project.todos ?? []).map((todo) => {
            if (todo.id !== id) return todo;
            const nextCompleted = !todo.completed;
            const next: TodoItem = { ...todo, completed: nextCompleted, updatedAt: now };
            if (nextCompleted) next.completedAt = now;
            else delete next.completedAt;
            return next;
          }),
          updatedAt: now,
        };
      }),
    }));
  }

  function toggleTodo(id: string): void {
    const activeId = dataRef.current.activeProjectId;
    if (!activeId) return;
    toggleTodoInProject(activeId, id);
  }

  function deleteTodo(id: string): void {
    mutateActiveProject((project) => ({
      ...project,
      todos: (project.todos ?? []).filter((todo) => todo.id !== id),
    }));
  }

  function restoreTodos(todos: TodoItem[]): void {
    if (todos.length === 0) return;
    mutateActiveProject((project) => {
      const existing = project.todos ?? [];
      const existingIds = new Set(existing.map((todo) => todo.id));
      const missing = todos.filter((todo) => !existingIds.has(todo.id));
      if (missing.length === 0) return project;
      return { ...project, todos: [...existing, ...missing] };
    });
  }

  function clearCompletedTodos(): void {
    mutateActiveProject((project) => ({
      ...project,
      todos: (project.todos ?? []).filter((todo) => !todo.completed),
    }));
  }

  // A full import/reset archives every existing folder, but only when it actually
  // changes the workspace. Re-importing identical data must not leave a replaceAll
  // marker that would archive everything on some later unrelated edit.
  function noteFullReplacement(next: WorkspaceData): void {
    const serialized = serializeWorkspace(next);
    if (serialized === serializeWorkspace(dataRef.current) || serialized === lastSavedRef.current) {
      return;
    }
    replaceAllVersionRef.current += 1;
  }

  function importWorkspace(value: unknown): void {
    // JSON exports contain metadata only; attachments stay in the archived project
    // folder. Drop stale attachment references so imported records do not claim
    // files that are absent from the new folders.
    const { workspace: parsed } = stripDocumentAttachments(
      parseWorkspace(stripRawDocumentAttachments(value)),
    );
    for (const id of removedProjectIdsBetween(dataRef.current, parsed)) {
      removedIdsRef.current.add(id);
    }
    clientWarningsRef.current = [];
    noteFullReplacement(parsed);
    commitData(parsed);
  }

  function resetWorkspace(): void {
    const seed = createSeedData();
    for (const id of removedProjectIdsBetween(dataRef.current, seed)) {
      removedIdsRef.current.add(id);
    }
    clientWarningsRef.current = [];
    noteFullReplacement(seed);
    commitData(seed);
  }

  const value: WorkspaceContextValue = {
    data,
    activeProject,
    loading,
    storageStatus,
    storageMode,
    storageRoot,
    storageFolders,
    storageWarnings,
    storageNotice,
    saveError,
    storageConflict,
    dismissStorageNotice,
    retrySave,
    reloadFromStorage,
    forceSaveOverwrite,
    setActiveProject,
    createProject,
    updateProject,
    deleteProject,
    addMilestone,
    updateMilestone,
    updateMilestoneProgress,
    alignParentMilestoneDates,
    deleteMilestone,
    addRisk,
    updateRisk,
    deleteRisk,
    saveDocument: persistDocument,
    deleteDocument,
    replaceDocumentAttachment,
    removeDocumentAttachment,
    addStakeholder,
    updateStakeholder,
    deleteStakeholder,
    addTodo,
    addTodoToProject,
    updateTodo,
    toggleTodo,
    toggleTodoInProject,
    deleteTodo,
    restoreTodos,
    clearCompletedTodos,
    importWorkspace,
    resetWorkspace,
  };

  return <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>;
}

export function useWorkspace(): WorkspaceContextValue {
  const context = useContext(WorkspaceContext);
  if (!context) throw new Error('useWorkspace 必须在 WorkspaceProvider 内使用');
  return context;
}
