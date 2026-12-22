import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WorkspaceData } from '../types';
import {
  DOCUMENT_ROUTE,
  deleteDocumentFile,
  fetchDocumentFile,
  loadWorkspaceState,
  saveWorkspaceState,
  uploadDocumentFile,
  WorkspaceConflictError,
  WORKSPACE_SAVE_ROUTE,
  WORKSPACE_STATE_ROUTE,
} from './storage';

function response(status: number, body: unknown) {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  return new Response(text, { status, headers: { 'content-type': 'application/json' } });
}

function workspace(): WorkspaceData {
  return { version: 1, projects: [], activeProjectId: null };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('workspace folder client', () => {
  it('loads initialized state and normalizes the storage info', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      response(200, {
        initialized: true,
        workspace: workspace(),
        storage: { root: '/tmp/projects', folders: { p1: '项目一' }, warnings: ['warn', 2] },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const loaded = await loadWorkspaceState();
    expect(loaded.initialized).toBe(true);
    expect(loaded.storage).toEqual({ root: '/tmp/projects', folders: { p1: '项目一' }, warnings: ['warn'] });
    expect(fetchMock).toHaveBeenCalledWith(
      WORKSPACE_STATE_ROUTE,
      expect.objectContaining({ method: 'GET', cache: 'no-store' }),
    );
  });

  it('sends the workspace and explicit removals on save', async () => {
    const body = {
      ok: true,
      storage: { root: '/tmp/projects', folders: { p1: '项目一' }, warnings: [] },
      archivedFolders: ['old'],
    };
    const fetchMock = vi.fn().mockResolvedValue(response(200, body));
    vi.stubGlobal('fetch', fetchMock);
    const saved = await saveWorkspaceState(workspace(), ['p0']);
    expect(saved.ok).toBe(true);
    expect(saved.archivedFolders).toEqual(['old']);
    const [route, init] = fetchMock.mock.calls[0];
    expect(route).toBe(WORKSPACE_SAVE_ROUTE);
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body)).toEqual({ data: workspace(), removedProjectIds: ['p0'] });

    fetchMock.mockResolvedValue(response(200, body));
    await saveWorkspaceState(workspace(), [], { replaceAll: true });
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({
      data: workspace(),
      removedProjectIds: [],
      replaceAll: true,
    });
  });

  it('turns an authentication failure into a readable message', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response(401, { message: 'nope' })));
    await expect(loadWorkspaceState()).rejects.toThrow(/鉴权/);
  });

  it('surfaces Host validation errors and rejects malformed responses', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response(400, { message: '保存失败：项目列表缺失' })));
    await expect(saveWorkspaceState(workspace(), [])).rejects.toThrow(/项目列表缺失/);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response(200, { initialized: 'yes' })));
    await expect(loadWorkspaceState()).rejects.toThrow(/初始化状态/);
  });

  it('maps a network failure to an actionable error', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('network down')));
    await expect(loadWorkspaceState()).rejects.toThrow(/无法连接项目文件夹服务/);
  });
});


describe('document attachment client', () => {
  const attachment = {
    fileName: '需求规格.pdf',
    storedName: 'doc_1-abc123-0123abcd.pdf',
    mimeType: 'application/pdf',
    size: 12,
    uploadedAt: '2026-12-17T15:00:00.000Z',
  };

  it('uploads the original file bytes with an encoded file name', async () => {
    const fetchMock = vi.fn().mockResolvedValue(response(200, { ok: true, attachment }));
    vi.stubGlobal('fetch', fetchMock);
    const file = new File(['%PDF-1.4 ok'], '需求规格.pdf', { type: 'application/pdf' });
    const uploaded = await uploadDocumentFile('p-1', 'doc_1', file);
    expect(uploaded).toEqual(attachment);
    const [route, init] = fetchMock.mock.calls[0];
    const url = new URL(route, 'http://127.0.0.1');
    expect(url.pathname).toBe(`/${DOCUMENT_ROUTE}`);
    expect(url.searchParams.get('projectId')).toBe('p-1');
    expect(url.searchParams.get('documentId')).toBe('doc_1');
    expect(url.searchParams.get('name')).toBe('需求规格.pdf');
    expect(init.method).toBe('POST');
    expect(init.headers['content-type']).toBe('application/octet-stream');
    expect(init.body).toBe(file);
  });

  it('downloads attachment bytes and maps missing/session errors to readable messages', async () => {
    const blob = new Blob(['%PDF-1.4 ok'], { type: 'application/pdf' });
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(blob, { status: 200, headers: { 'content-type': 'application/pdf' } }));
    vi.stubGlobal('fetch', fetchMock);
    const downloaded = await fetchDocumentFile('p-1', attachment.storedName);
    expect(await downloaded.text()).toBe('%PDF-1.4 ok');
    const url = new URL(fetchMock.mock.calls[0][0], 'http://127.0.0.1');
    expect(url.pathname).toBe(`/${DOCUMENT_ROUTE}`);
    expect(url.searchParams.get('storedName')).toBe(attachment.storedName);
    expect(fetchMock.mock.calls[0][1].method).toBe('GET');

    fetchMock.mockResolvedValueOnce(response(404, { message: '附件文件不存在或已被删除' }));
    await expect(fetchDocumentFile('p-1', attachment.storedName)).rejects.toThrow(/不存在/);
    fetchMock.mockResolvedValueOnce(response(401, { message: 'nope' }));
    await expect(fetchDocumentFile('p-1', attachment.storedName)).rejects.toThrow(/鉴权/);
  });

  it('deletes an attachment through the document route and rejects malformed metadata', async () => {
    const fetchMock = vi.fn().mockResolvedValue(response(200, { ok: true, deleted: true }));
    vi.stubGlobal('fetch', fetchMock);
    expect(await deleteDocumentFile('p-1', attachment.storedName)).toBe(true);
    const [route, init] = fetchMock.mock.calls[0];
    expect(new URL(route, 'http://127.0.0.1').searchParams.get('storedName')).toBe(attachment.storedName);
    expect(init.method).toBe('DELETE');

    fetchMock.mockResolvedValueOnce(response(200, { ok: true, attachment: { ...attachment, storedName: '../x' } }));
    const file = new File(['x'], 'a.pdf', { type: 'application/pdf' });
    await expect(uploadDocumentFile('p-1', 'doc_1', file)).rejects.toThrow(/无效的附件文件名/);
  });

  it('forwards revision metadata and throws WorkspaceConflictError on HTTP 409', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(
      response(200, {
        initialized: true,
        workspace: workspace(),
        revision: 'rev-1',
        storage: { root: '/tmp/projects', folders: {}, warnings: [] },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const loaded = await loadWorkspaceState();
    expect(loaded.revision).toBe('rev-1');

    fetchMock.mockResolvedValueOnce(
      response(409, {
        code: 'revision-conflict',
        message: '数据已在外部修改',
        currentRevision: 'rev-2',
      }),
    );
    await expect(
      saveWorkspaceState(workspace(), [], { expectedRevision: 'rev-1' }),
    ).rejects.toBeInstanceOf(WorkspaceConflictError);
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({
      data: workspace(),
      removedProjectIds: [],
      expectedRevision: 'rev-1',
    });

    fetchMock.mockResolvedValueOnce(
      response(200, {
        ok: true,
        revision: 'rev-3',
        storage: { root: '/tmp/projects', folders: {}, warnings: [] },
      }),
    );
    const saved = await saveWorkspaceState(workspace(), [], { expectedRevision: 'rev-1', force: true });
    expect(saved.revision).toBe('rev-3');
    expect(JSON.parse(fetchMock.mock.calls[2][1].body)).toEqual({
      data: workspace(),
      removedProjectIds: [],
      expectedRevision: 'rev-1',
      force: true,
    });
  });
});
