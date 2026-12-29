import type { DocumentAttachment, WorkspaceData } from '../types';
import { MAX_DOCUMENT_BYTES } from './documents';

/** Relative routes follow the same base-relative convention as other DSH feature plugins. */
export const WORKSPACE_STATE_ROUTE = 'project-workbench/state';
export const WORKSPACE_SAVE_ROUTE = 'project-workbench/save';
export const DOCUMENT_ROUTE = 'project-workbench/document';

function resolveRoute(route: string): string {
  if (typeof document !== 'undefined' && document.baseURI) {
    try {
      return new URL(route, document.baseURI).href;
    } catch {
      return route;
    }
  }
  return route;
}

const REQUEST_TIMEOUT_MS = 20000;
const DOCUMENT_TIMEOUT_MS = 60000;
const STORED_DOCUMENT_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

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
  revision?: string | null;
  storage: RemoteStorageInfo;
}

export interface WorkspaceSaveResponse {
  ok: true;
  revision?: string | null;
  storage: RemoteStorageInfo;
  archivedFolders?: string[];
  updatedAt?: string;
}

export class WorkspaceConflictError extends Error {
  readonly code = 'revision-conflict';
  readonly currentRevision: string | null;

  constructor(message: string, currentRevision: string | null) {
    super(message);
    this.name = 'WorkspaceConflictError';
    this.currentRevision = currentRevision;
  }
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

function errorPayloadText(payload: unknown): string {
  return isRecord(payload) && typeof payload.message === 'string' ? payload.message : '';
}

function documentRequestError(status: number, payload: unknown, fallback: string): Error {
  if (status === 401 || status === 403) {
    return new Error('浏览器会话未通过文件存储鉴权，请刷新页面后重试');
  }
  if (status === 413) {
    return new Error(`附件超过 ${Math.round(MAX_DOCUMENT_BYTES / (1024 * 1024))} MB 限制`);
  }
  if (status === 404) {
    return new Error(errorPayloadText(payload) || '附件文件不存在或已被删除');
  }
  return new Error(errorPayloadText(payload) || fallback);
}

function parseJsonText(text: string): unknown {
  if (text.trim() === '') return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function normalizeAttachment(value: unknown): DocumentAttachment {
  if (!isRecord(value)) throw new Error('附件服务返回了无法识别的附件信息');
  const { fileName, storedName, mimeType, size, uploadedAt } = value;
  if (typeof fileName !== 'string' || fileName.trim() === '') {
    throw new Error('附件服务返回了无法识别的附件信息');
  }
  if (typeof storedName !== 'string' || !STORED_DOCUMENT_NAME_PATTERN.test(storedName)) {
    throw new Error('附件服务返回了无效的附件文件名');
  }
  if (typeof mimeType !== 'string' || mimeType.trim() === '') {
    throw new Error('附件服务返回了无法识别的附件信息');
  }
  if (typeof size !== 'number' || !Number.isFinite(size) || size < 0) {
    throw new Error('附件服务返回了无法识别的附件信息');
  }
  if (typeof uploadedAt !== 'string' || Number.isNaN(Date.parse(uploadedAt))) {
    throw new Error('附件服务返回了无法识别的附件信息');
  }
  return { fileName, storedName, mimeType, size: Math.round(size), uploadedAt };
}

async function requestJson(
  route: string,
  init: RequestInit,
  timeoutMs = REQUEST_TIMEOUT_MS,
): Promise<Record<string, unknown>> {
  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), timeoutMs);
  let response: Response;
  try {
    response = await fetch(resolveRoute(route), {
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
    if (response.status === 409 && isRecord(payload) && payload.code === 'revision-conflict') {
      throw new WorkspaceConflictError(
        serverMessage || '项目文件夹已在其他窗口或外部被修改，请先重新加载或选择覆盖保存',
        typeof payload.currentRevision === 'string' ? payload.currentRevision : null,
      );
    }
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
  const revision = typeof payload.revision === 'string' ? payload.revision : null;
  return { initialized: payload.initialized, workspace, revision, storage };
}

/** Persist the workspace snapshot; explicitly removed projects are archived by the Host. */
export async function saveWorkspaceState(
  data: WorkspaceData,
  removedProjectIds: string[],
  options: { replaceAll?: boolean; expectedRevision?: string | null; force?: boolean } = {},
): Promise<WorkspaceSaveResponse> {
  const payload = await requestJson(WORKSPACE_SAVE_ROUTE, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      data,
      removedProjectIds,
      ...(options.replaceAll ? { replaceAll: true } : {}),
      ...(options.expectedRevision !== undefined ? { expectedRevision: options.expectedRevision } : {}),
      ...(options.force ? { force: true } : {}),
    }),
  });
  if (payload.ok !== true) throw new Error('项目文件夹服务没有确认保存成功');
  return {
    ok: true,
    revision: typeof payload.revision === 'string' ? payload.revision : undefined,
    storage: normalizeStorageInfo(payload.storage),
    archivedFolders: Array.isArray(payload.archivedFolders)
      ? payload.archivedFolders.filter((name): name is string => typeof name === 'string')
      : undefined,
    updatedAt: typeof payload.updatedAt === 'string' ? payload.updatedAt : undefined,
  };
}


/** Same-origin URL for an inline PDF/image preview or a direct attachment link. */
export function documentFileUrl(
  projectId: string,
  storedName: string,
  options: { inline?: boolean } = {},
): string {
  const params = new URLSearchParams({ projectId, storedName });
  if (options.inline) params.set('inline', '1');
  return resolveRoute(`${DOCUMENT_ROUTE}?${params.toString()}`);
}

/** Upload one original document file into the active project's documents/ folder. */
export async function uploadDocumentFile(
  projectId: string,
  documentId: string,
  file: File,
): Promise<DocumentAttachment> {
  if (file.size === 0) throw new Error('不能上传空文件');
  if (file.size > MAX_DOCUMENT_BYTES) {
    throw new Error(`附件超过 ${Math.round(MAX_DOCUMENT_BYTES / (1024 * 1024))} MB 限制`);
  }
  const params = new URLSearchParams({ projectId, documentId, name: file.name || 'document' });
  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), DOCUMENT_TIMEOUT_MS);
  try {
    let response: Response;
    try {
      response = await fetch(resolveRoute(`${DOCUMENT_ROUTE}?${params.toString()}`), {
        method: 'POST',
        headers: { accept: 'application/json', 'content-type': 'application/octet-stream' },
        body: file,
        cache: 'no-store',
        signal: controller.signal,
      });
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') {
        throw new Error('上传附件超时，请检查 Host 状态后重试');
      }
      throw new Error('无法连接项目文件夹服务，请确认 DSH Host 与插件正在运行');
    }
    const payload = parseJsonText(await response.text().catch(() => ''));
    if (!response.ok) throw documentRequestError(response.status, payload, '上传附件失败，请稍后重试');
    if (!isRecord(payload) || payload.ok !== true) throw new Error('附件服务没有确认上传成功');
    return normalizeAttachment(payload.attachment);
  } finally {
    globalThis.clearTimeout(timer);
  }
}

/** Read one stored attachment as a Blob for download or in-workbench preview. */
export async function fetchDocumentFile(projectId: string, storedName: string): Promise<Blob> {
  const params = new URLSearchParams({ projectId, storedName });
  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), DOCUMENT_TIMEOUT_MS);
  try {
    let response: Response;
    try {
      response = await fetch(resolveRoute(`${DOCUMENT_ROUTE}?${params.toString()}`), {
        method: 'GET',
        headers: { accept: '*/*' },
        cache: 'no-store',
        signal: controller.signal,
      });
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') {
        throw new Error('读取附件超时，请检查 Host 状态后重试');
      }
      throw new Error('无法连接项目文件夹服务，请确认 DSH Host 与插件正在运行');
    }
    if (!response.ok) {
      const payload = parseJsonText(await response.text().catch(() => ''));
      throw documentRequestError(response.status, payload, '读取附件失败，请稍后重试');
    }
    return await response.blob();
  } finally {
    globalThis.clearTimeout(timer);
  }
}

/** Delete one stored attachment file from its project folder. */
export async function deleteDocumentFile(projectId: string, storedName: string): Promise<boolean> {
  const params = new URLSearchParams({ projectId, storedName });
  const payload = await requestJson(`${DOCUMENT_ROUTE}?${params.toString()}`, {
    method: 'DELETE',
  });
  return payload.deleted === true;
}
