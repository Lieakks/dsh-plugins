import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WorkspaceData } from '../types';
import {
  loadWorkspaceState,
  saveWorkspaceState,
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
