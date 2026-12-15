import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  type PropsWithChildren,
} from 'react';
import { STORAGE_BACKUP_KEY, STORAGE_KEY } from '../constants';
import { createSeedData } from '../data/seed';
import { todayISO } from '../lib/format';
import { uid } from '../lib/id';
import {
  computeProgress,
  normalizeMilestone,
  recordSnapshot,
  statusForProgress,
} from '../lib/project';
import { parseWorkspace, safeParseWorkspace } from '../lib/validation';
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

export type StorageStatus = 'saved' | 'error';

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
  storageStatus: StorageStatus;
  storageNotice: StorageNotice | null;
  dismissStorageNotice: () => void;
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

function nowISO(): string {
  return new Date().toISOString();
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

/** Apply milestone changes, normalise status/progress coherence, and record today's snapshot. */
function applyMilestones(project: Project, milestones: Milestone[]): Project {
  const normalized = milestones.map((milestone) => ({
    ...milestone,
    ...normalizeMilestone(milestone.status, milestone.progress),
  }));
  return {
    ...project,
    milestones: normalized,
    snapshots: recordSnapshot(project.snapshots, computeProgress(normalized)),
  };
}

export function WorkspaceProvider({ children }: PropsWithChildren) {
  const [initial] = useState<WorkspaceLoadOutcome>(() => loadInitialWorkspaceFrom(browserStorage()));
  const [data, setData] = useState<WorkspaceData>(initial.data);
  const [storageStatus, setStorageStatus] = useState<StorageStatus>(initial.storageStatus);
  const [storageNotice, setStorageNotice] = useState<StorageNotice | null>(initial.notice);

  useEffect(() => {
    try {
      const storage = browserStorage();
      if (storage === null) throw new Error('local storage unavailable');
      storage.setItem(STORAGE_KEY, JSON.stringify(data));
      setStorageStatus('saved');
    } catch {
      // Quota, privacy, or policy failures must be visible: local edits would not survive a reload.
      setStorageStatus('error');
    }
  }, [data]);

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
      applyMilestones(
        project,
        project.milestones.map((milestone) =>
          milestone.id === id
            ? { ...milestone, ...patch, updatedAt: nowISO() }
            : milestone,
        ),
      ),
    );
  }

  function updateMilestoneProgress(id: string, progress: number): void {
    mutateActiveProject((project) =>
      applyMilestones(
        project,
        project.milestones.map((milestone) => {
          if (milestone.id !== id) return milestone;
          const status: MilestoneStatus = statusForProgress(milestone.status, progress);
          return { ...milestone, progress, status, updatedAt: nowISO() };
        }),
      ),
    );
  }

  function deleteMilestone(id: string): void {
    mutateActiveProject((project) =>
      applyMilestones(
        {
          ...project,
          risks: project.risks.map((risk) =>
            risk.milestoneId === id ? { ...risk, milestoneId: undefined } : risk,
          ),
        },
        project.milestones.filter((milestone) => milestone.id !== id),
      ),
    );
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

  function importWorkspace(value: unknown): void {
    const parsed = parseWorkspace(value);
    setData(parsed);
  }

  function resetWorkspace(): void {
    setData(createSeedData());
  }

  const value: WorkspaceContextValue = {
    data,
    activeProject,
    storageStatus,
    storageNotice,
    dismissStorageNotice,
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
