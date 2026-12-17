import { afterEach, describe, expect, it } from 'vitest';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { apply } from '../index.js';

const roots: string[] = [];
const ownerPeer = { principal: { kind: 'owner' } };

function fakeResponse() {
  const headers: Record<string, string> = {};
  return {
    statusCode: 200,
    headers,
    body: '',
    headersSent: false,
    setHeader(name: string, value: string) {
      headers[name.toLowerCase()] = String(value);
    },
    end(chunk?: string | Buffer) {
      if (chunk !== undefined) this.body += Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk);
      this.headersSent = true;
    },
    json() {
      return JSON.parse(this.body);
    },
  };
}

function fakeRequest(method: string, body = '', extraHeaders: Record<string, string> = {}) {
  const req = Readable.from(body === '' ? [] : [Buffer.from(body)]) as unknown as Readable & {
    method: string;
    url: string;
    headers: Record<string, string>;
  };
  req.method = method;
  req.url = '/project-workbench/state';
  req.headers = { ...(body !== '' ? { 'content-type': 'application/json' } : {}), ...extraHeaders };
  return req;
}

async function buildRoutes(projectsRoot: string) {
  const routes = new Map<string, { kind: string; path: string; handler: Function }>();
  const ctx = {
    effect(callback: () => unknown) {
      callback();
    },
    webServer: {
      register(route: { kind: string; path: string; handler: Function }) {
        routes.set(route.path, route);
        return () => {};
      },
    },
  };
  apply(ctx as never, { projectsRoot });
  return routes;
}

async function invoke(
  routes: Awaited<ReturnType<typeof buildRoutes>>,
  path: string,
  method: string,
  body = '',
  peer: unknown = ownerPeer,
  headers: Record<string, string> = {},
) {
  const res = fakeResponse();
  await routes.get(path)!.handler(fakeRequest(method, body, headers), res, peer);
  return res;
}

function project(id: string, name: string) {
  return {
    id,
    name,
    code: 'HT',
    description: '',
    owner: '负责人',
    status: 'active',
    startDate: '2026-01-01',
    endDate: '2026-03-31',
    color: 'brand',
    milestones: [],
    risks: [],
    documents: [],
    stakeholders: [],
    snapshots: [],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

function makeWorkspace(projects: ReturnType<typeof project>[], activeProjectId: string | null) {
  return { version: 1, projects, activeProjectId };
}

async function makeRoot() {
  const root = await mkdtemp(join(tmpdir(), 'htw-routes-'));
  roots.push(root);
  return root;
}

afterEach(async () => {
  while (roots.length > 0) await rm(roots.pop()!, { recursive: true, force: true });
});

describe('project-workbench Host routes', () => {
  it('registers state and save routes and refuses non-owner peers', async () => {
    const root = await makeRoot();
    const routes = await buildRoutes(root);
    expect([...routes.keys()].sort()).toEqual(['/project-workbench/save', '/project-workbench/state']);
    for (const peer of [null, { principal: { kind: 'anonymous' } }]) {
      const denied = await invoke(routes, '/project-workbench/state', 'GET', '', peer);
      expect(denied.statusCode).toBe(403);
      const deniedSave = await invoke(
        routes,
        '/project-workbench/save',
        'POST',
        JSON.stringify({ data: makeWorkspace([], null) }),
        peer,
      );
      expect(deniedSave.statusCode).toBe(403);
    }
  });

  it('reports an empty root and then persists and reloads a workspace through the routes', async () => {
    const root = await makeRoot();
    const routes = await buildRoutes(root);

    const empty = await invoke(routes, '/project-workbench/state', 'GET');
    expect(empty.statusCode).toBe(200);
    expect(empty.json()).toMatchObject({ initialized: false, workspace: null });
    expect(empty.json().storage.root).toBe(root);

    const data = makeWorkspace([project('p-1', '项目一'), project('p-2', '项目二')], 'p-2');
    const saved = await invoke(
      routes,
      '/project-workbench/save',
      'POST',
      JSON.stringify({ data, removedProjectIds: [] }),
    );
    expect(saved.statusCode).toBe(200);
    expect(saved.json().ok).toBe(true);
    expect(saved.json().storage.folders['p-2']).toBe('HT 项目二');
    const index = JSON.parse(await readFile(join(root, 'workspace.json'), 'utf8'));
    expect(index.activeProjectId).toBe('p-2');
    expect(index.projectOrder).toEqual(['p-1', 'p-2']);

    const loaded = await invoke(routes, '/project-workbench/state', 'GET');
    expect(loaded.statusCode).toBe(200);
    expect(loaded.json().initialized).toBe(true);
    expect(loaded.json().workspace.projects.map((item: { id: string }) => item.id)).toEqual(['p-1', 'p-2']);
    expect(loaded.json().workspace.activeProjectId).toBe('p-2');
    expect(loaded.json().storage.folders).toEqual(saved.json().storage.folders);

    const archived = await invoke(
      routes,
      '/project-workbench/save',
      'POST',
      JSON.stringify({ data: makeWorkspace([project('p-2', '项目二')], 'p-2'), removedProjectIds: ['p-1'] }),
    );
    expect(archived.statusCode).toBe(200);
    expect(archived.json().archivedFolders).toHaveLength(1);
    const after = await invoke(routes, '/project-workbench/state', 'GET');
    expect(after.json().workspace.projects.map((item: { id: string }) => item.id)).toEqual(['p-2']);
  });

  it('enforces methods, content type, and body shape with readable JSON errors', async () => {
    const root = await makeRoot();
    const routes = await buildRoutes(root);

    const wrongMethod = await invoke(routes, '/project-workbench/state', 'POST');
    expect(wrongMethod.statusCode).toBe(405);
    expect(wrongMethod.headers.allow).toBe('GET');

    const state = await invoke(routes, '/project-workbench/state', 'GET');
    expect(state.headers['content-type']).toContain('application/json');

    const wrongType = await invoke(routes, '/project-workbench/save', 'POST', 'x', ownerPeer, {
      'content-type': 'text/plain',
    });
    expect(wrongType.statusCode).toBe(415);

    const broken = await invoke(routes, '/project-workbench/save', 'POST', '{not json');
    expect(broken.statusCode).toBe(400);
    expect(broken.json().message).toMatch(/JSON/);

    const missing = await invoke(routes, '/project-workbench/save', 'POST', JSON.stringify({}));
    expect(missing.statusCode).toBe(400);

    const invalid = await invoke(
      routes,
      '/project-workbench/save',
      'POST',
      JSON.stringify({ data: { projects: 'nope' } }),
    );
    expect(invalid.statusCode).toBe(400);
    expect(invalid.json().message).toMatch(/项目列表/);
  });
});
