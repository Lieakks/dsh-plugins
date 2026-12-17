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
import { readLocalCacheMeta, writeLocalCacheMeta } from '../lib/local-cache';
import { uid } from '../lib/id';
import {
  applyMilestonePatch,
  computeProgress,
  milestoneSubtreeIds,
  normalizeMilestoneTree,
  recordSnapshot,
  statusForProgress,
} from '../lib/project';
import {
  loadWorkspaceState,
  saveWorkspaceState,
} from '../lib/storage';
import { parseWorkspace, safeParseWorkspace } from '../lib/validation';
import { parseLoadedWorkspace } from '../lib/workspace-load';
import type {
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
  dismissStorageNotice: () => void;
  retrySave: () => void;
  setActiveProject: (id: string) => void;
  createProject: (input: ProjectInput) => string;
  updateProject: (id: string, input: ProjectInput) => void;
  deleteProject: (id: string) => void;
  addMilestone: (input: MilestoneInput) => void;
  updateMilestone: (id: string, patch: Partial<MilestoneInput>) => void;
  updateMilestoneProgress: (id: string, progress: number) => void;
  deleteMilestone: (id: string) => void;
  addRisk: (input: RiskInput) => void;
  updateRisk: (id: string, patch: Partial<RiskInput>) => void;
  deleteRisk: (id: string) => void;
  addDocument: (input: DocumentInput) => void;
  updateDocument: (id: string, patch: Partial<DocumentInput>) => void;
  deleteDocument: (id: string) => void;
  addStakeholder: (input: StakeholderInput) => void;
  updateStakeholder: (id: string, patch: Partial<StakeholderInput>) => void;
  deleteStakeholder: (id: string) => void;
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
  const clientWarningsRef = useRef<string[]>([]);
  const recoveryWarningRef = useRef<string | null>(null);

  const dataRef = useRef(data);
  const mountedRef = useRef(true);
  const hydratedRef = useRef(false);
  const lastSavedRef = useRef<string | null>(null);
  const removedIdsRef = useRef<Set<string>>(new Set());
  const replaceAllVersionRef = useRef(0);
  const replaceAllAppliedRef = useRef(0);
  const saveQueueRef = useRef<Promise<void>>(Promise.resolve());

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Hydrate from the Host's project folders. An empty root migrates the browser's
  // existing data (or seeds the demo workspace) and saves it on the next effect pass.
  useEffect(() => {
    let cancelled = false;
    async function hydrate() {
      try {
        const state = await loadWorkspaceState();
        if (cancelled) return;
        setStorageRoot(state.storage.root);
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
            setData(initial.data);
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
          setData(parsed);
          setStorageFolders(state.storage.folders);
          setStorageMode('filesystem');
          setStorageStatus('saved');
          setStorageNotice(null);
          setSaveError(null);
          setLoading(false);
          return;
        }

        // First run with folder storage: migrate browser data or seed the demo workspace.
        hydratedRef.current = true;
        lastSavedRef.current = null;
        recoveryWarningRef.current = null;
        clientWarningsRef.current = [];
        setStorageWarnings(state.storage.warnings);
        setData(initial.data);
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
      const replaceAllPending = replaceAllVersionRef.current > replaceAllAppliedRef.current;
      writeLocalCacheMeta(browserStorage(), {
        dirty: replaceAllPending,
        replaceAll: replaceAllPending,
      });
      if (mountedRef.current) setStorageStatus('saved');
      return;
    }
    const removed = Array.from(removedIdsRef.current);
    const replaceAllVersion = replaceAllVersionRef.current;
    const replaceAll = replaceAllVersion > replaceAllAppliedRef.current;
    if (mountedRef.current) setStorageStatus('saving');
    try {
      const saved = await saveWorkspaceState(snapshot, removed, { replaceAll });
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
      const replaceAllPending = replaceAllVersionRef.current > replaceAllAppliedRef.current;
      writeLocalCacheMeta(browserStorage(), {
        dirty: serializeWorkspace(dataRef.current) !== lastSavedRef.current || replaceAllPending,
        replaceAll: replaceAllPending,
      });
      if (!mountedRef.current) return;
      setStorageRoot(saved.storage.root);
      setStorageFolders(saved.storage.folders);
      // The recovery warning has served its purpose once a save succeeds; folder
      // warnings about unreadable files remain until the user fixes them.
      recoveryWarningRef.current = null;
      setStorageWarnings([...new Set([...saved.storage.warnings, ...clientWarningsRef.current])]);
      setStorageMode('filesystem');
      setSaveError(null);
      setStorageStatus(serializeWorkspace(dataRef.current) === serialized ? 'saved' : 'saving');
    } catch (error) {
      if (!mountedRef.current) return;
      setStorageStatus('error');
      setSaveError(`保存项目文件夹失败：${messageOf(error)}`);
    }
  }

  function enqueueSave(): void {
    saveQueueRef.current = saveQueueRef.current.then(persistCurrent, persistCurrent);
  }

  function retrySave(): void {
    if (storageMode !== 'filesystem' || !hydratedRef.current) return;
    setSaveError(null);
    setStorageStatus('saving');
    enqueueSave();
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

  function mutateActiveProject(mutator: (project: Project) => Project): void {
    setData((previous) => {
      if (!previous.activeProjectId) return previous;
      const exists = previous.projects.some((project) => project.id === previous.activeProjectId);
      if (!exists) return previous;
      return {
        ...previous,
        projects: previous.projects.map((project) =>
          project.id === previous.activeProjectId
            ? { ...mutator(project), updatedAt: nowISO() }
            : project,
        ),
      };
    });
  }

  function setActiveProject(id: string): void {
    setData((previous) => {
      if (!previous.projects.some((project) => project.id === id)) return previous;
      return { ...previous, activeProjectId: id };
    });
  }

  function createProject(input: ProjectInput): string {
    const id = uid('p');
    const project = createProjectRecord(input, id);
    setData((previous) => ({
      ...previous,
      projects: [...previous.projects, project],
      activeProjectId: id,
    }));
    return id;
  }

  function updateProject(id: string, input: ProjectInput): void {
    setData((previous) => ({
      ...previous,
      projects: previous.projects.map((project) =>
        project.id === id ? { ...project, ...input, updatedAt: nowISO() } : project,
      ),
    }));
  }

  function deleteProject(id: string): void {
    removedIdsRef.current.add(id);
    setData((previous) => {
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
        },
        project.milestones.filter((milestone) => !removed.has(milestone.id)),
      );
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

  function addDocument(input: DocumentInput): void {
    const document: ProjectDocument = { ...input, id: uid('doc') };
    mutateActiveProject((project) => ({
      ...project,
      documents: [...project.documents, document],
    }));
  }

  function updateDocument(id: string, patch: Partial<DocumentInput>): void {
    mutateActiveProject((project) => ({
      ...project,
      documents: project.documents.map((document) =>
        document.id === id ? { ...document, ...patch } : document,
      ),
    }));
  }

  function deleteDocument(id: string): void {
    mutateActiveProject((project) => ({
      ...project,
      documents: project.documents.filter((document) => document.id !== id),
    }));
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
    const parsed = parseWorkspace(value);
    for (const id of removedProjectIdsBetween(dataRef.current, parsed)) {
      removedIdsRef.current.add(id);
    }
    clientWarningsRef.current = [];
    noteFullReplacement(parsed);
    setData(parsed);
  }

  function resetWorkspace(): void {
    const seed = createSeedData();
    for (const id of removedProjectIdsBetween(dataRef.current, seed)) {
      removedIdsRef.current.add(id);
    }
    clientWarningsRef.current = [];
    noteFullReplacement(seed);
    setData(seed);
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
    dismissStorageNotice,
    retrySave,
    setActiveProject,
    createProject,
    updateProject,
    deleteProject,
    addMilestone,
    updateMilestone,
    updateMilestoneProgress,
    deleteMilestone,
    addRisk,
    updateRisk,
    deleteRisk,
    addDocument,
    updateDocument,
    deleteDocument,
    addStakeholder,
    updateStakeholder,
    deleteStakeholder,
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
