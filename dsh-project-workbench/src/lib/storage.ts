import type { WorkspaceData } from '../types';

/** Relative routes follow the same base-relative convention as other DSH feature plugins. */
export const WORKSPACE_STATE_ROUTE = 'project-workbench/state';
export const WORKSPACE_SAVE_ROUTE = 'project-workbench/save';

const REQUEST_TIMEOUT_MS = 20000;

export interface RemoteStorageInfo {
  /** Absolute root directory on the Host. */
  root: string;
  /** project id -> project folder name inside root. */
  folders: Record<string, string>;
  warnings: string[];
}

export interface WorkspaceStateResponse {
  initialized: boolean;
  workspace: WorkspaceData | null;
  storage: RemoteStorageInfo;
}

export interface WorkspaceSaveResponse {
  ok: true;
  storage: RemoteStorageInfo;
  archivedFolders?: string[];
  updatedAt?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function normalizeStorageInfo(value: unknown): RemoteStorageInfo {
  if (!isRecord(value) || typeof value.root !== 'string') {
    throw new Error('文件存储服务返回了无法识别的存储信息');
  }
  const folders: Record<string, string> = {};
  if (isRecord(value.folders)) {
    for (const [projectId, folder] of Object.entries(value.folders)) {
      if (typeof folder === 'string' && folder !== '') folders[projectId] = folder;
    }
  }
  const warnings = Array.isArray(value.warnings)
    ? value.warnings.filter((warning): warning is string => typeof warning === 'string')
    : [];
  return { root: value.root, folders, warnings };
}

async function requestJson(route: string, init: RequestInit): Promise<Record<string, unknown>> {
  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  let response: Response;
  try {
    response = await fetch(route, {
      ...init,
      signal: controller.signal,
      cache: 'no-store',
      headers: {
        accept: 'application/json',
        ...(init.headers ?? {}),
      },
    });
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') {
      throw new Error('连接项目文件夹超时，请检查 Host 插件状态后重试');
    }
    throw new Error('无法连接项目文件夹服务，请确认 DSH Host 与插件正在运行');
  } finally {
    globalThis.clearTimeout(timer);
  }

  let payload: unknown = null;
  const text = await response.text().catch(() => '');
  if (text.trim() !== '') {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = null;
    }
  }

  if (!response.ok) {
    if (response.status === 401 || response.status === 403) {
      throw new Error('浏览器会话未通过文件存储鉴权，请刷新页面后重试');
    }
    if (response.status === 413) throw new Error('工作区数据过大，无法写入项目文件夹');
    const serverMessage = isRecord(payload) && typeof payload.message === 'string' ? payload.message : '';
    throw new Error(serverMessage || `项目文件夹请求失败（HTTP ${response.status}）`);
  }
  if (!isRecord(payload)) {
    throw new Error('项目文件夹服务返回了无法识别的内容');
  }
  return payload;
}

/** Read the persisted workspace from the project folders. */
export async function loadWorkspaceState(): Promise<WorkspaceStateResponse> {
  const payload = await requestJson(WORKSPACE_STATE_ROUTE, { method: 'GET' });
  if (typeof payload.initialized !== 'boolean') {
    throw new Error('项目文件夹服务返回了无法识别的初始化状态');
  }
  const storage = normalizeStorageInfo(payload.storage);
  const workspace = isRecord(payload.workspace) ? (payload.workspace as unknown as WorkspaceData) : null;
  return { initialized: payload.initialized, workspace, storage };
}

/** Persist the workspace snapshot; explicitly removed projects are archived by the Host. */
export async function saveWorkspaceState(
  data: WorkspaceData,
  removedProjectIds: string[],
  options: { replaceAll?: boolean } = {},
): Promise<WorkspaceSaveResponse> {
  const payload = await requestJson(WORKSPACE_SAVE_ROUTE, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      data,
      removedProjectIds,
      ...(options.replaceAll ? { replaceAll: true } : {}),
    }),
  });
  if (payload.ok !== true) throw new Error('项目文件夹服务没有确认保存成功');
  return {
    ok: true,
    storage: normalizeStorageInfo(payload.storage),
    archivedFolders: Array.isArray(payload.archivedFolders)
      ? payload.archivedFolders.filter((name): name is string => typeof name === 'string')
      : undefined,
    updatedAt: typeof payload.updatedAt === 'string' ? payload.updatedAt : undefined,
  };
}
