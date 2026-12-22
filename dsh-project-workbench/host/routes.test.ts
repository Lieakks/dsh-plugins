import { afterEach, describe, expect, it } from 'vitest';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { apply } from '../index.js';
import { MAX_DOCUMENT_BYTES } from './storage.js';

const roots: string[] = [];
const ownerPeer = { principal: { kind: 'owner' } };

function fakeResponse() {
  const headers: Record<string, string> = {};
  return {
    statusCode: 200,
    headers,
    body: '',
    rawBody: Buffer.alloc(0),
    headersSent: false,
    setHeader(name: string, value: string) {
      headers[name.toLowerCase()] = String(value);
    },
    end(chunk?: string | Buffer) {
      if (chunk !== undefined) {
        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
        this.rawBody = Buffer.concat([this.rawBody, buffer]);
        this.body += buffer.toString('utf8');
      }
      this.headersSent = true;
    },
    json() {
      return JSON.parse(this.body);
    },
  };
}

function fakeRequest(
  method: string,
  body: string | Buffer = '',
  extraHeaders: Record<string, string> = {},
  url = '/project-workbench/state',
) {
  const buffer = typeof body === 'string' ? (body === '' ? null : Buffer.from(body)) : body;
  const req = Readable.from(buffer === null ? [] : [buffer]) as unknown as Readable & {
    method: string;
    url: string;
    headers: Record<string, string>;
  };
  req.method = method;
  req.url = url;
  req.headers = { ...(buffer !== null ? { 'content-type': 'application/json' } : {}), ...extraHeaders };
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
  body: string | Buffer = '',
  peer: unknown = ownerPeer,
  headers: Record<string, string> = {},
  url = path,
) {
  const res = fakeResponse();
  await routes.get(path)!.handler(fakeRequest(method, body, headers, url), res, peer);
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
    expect([...routes.keys()].sort()).toEqual([
      '/project-workbench/document',
      '/project-workbench/save',
      '/project-workbench/state',
    ]);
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
      const deniedDocument = await invoke(
        routes,
        '/project-workbench/document',
        'GET',
        '',
        peer,
        {},
        '/project-workbench/document?projectId=p-1&storedName=doc.pdf',
      );
      expect(deniedDocument.statusCode).toBe(403);
      const deniedUpload = await invoke(
        routes,
        '/project-workbench/document',
        'POST',
        Buffer.from('x'),
        peer,
        { 'content-type': 'application/octet-stream' },
        '/project-workbench/document?projectId=p-1&documentId=doc-1&name=x.txt',
      );
      expect(deniedUpload.statusCode).toBe(403);
      const deniedDelete = await invoke(
        routes,
        '/project-workbench/document',
        'DELETE',
        '',
        peer,
        {},
        '/project-workbench/document?projectId=p-1&storedName=doc.pdf',
      );
      expect(deniedDelete.statusCode).toBe(403);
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

  it('uploads, downloads, and deletes document attachments through the document route', async () => {
    const root = await makeRoot();
    const routes = await buildRoutes(root);
    const data = makeWorkspace([project('p-1', '项目一')], 'p-1');
    const saved = await invoke(routes, '/project-workbench/save', 'POST', JSON.stringify({ data }));
    expect(saved.statusCode).toBe(200);

    const bytes = Buffer.from('%PDF-1.4 attachment via route');
    const uploadUrl = `/project-workbench/document?projectId=p-1&documentId=doc_route&name=${encodeURIComponent('规范文件.pdf')}`;
    const uploaded = await invoke(
      routes,
      '/project-workbench/document',
      'POST',
      bytes,
      ownerPeer,
      { 'content-type': 'application/octet-stream' },
      uploadUrl,
    );
    expect(uploaded.statusCode).toBe(200);
    const attachment = uploaded.json().attachment;
    expect(attachment).toMatchObject({
      fileName: '规范文件.pdf',
      mimeType: 'application/pdf',
      size: bytes.length,
    });
    expect(await readFile(join(root, 'HT 项目一', 'documents', attachment.storedName))).toEqual(bytes);

    const downloadUrl = `/project-workbench/document?projectId=p-1&storedName=${encodeURIComponent(attachment.storedName)}`;
    const downloaded = await invoke(routes, '/project-workbench/document', 'GET', '', ownerPeer, {}, downloadUrl);
    expect(downloaded.statusCode).toBe(200);
    expect(downloaded.headers['content-type']).toBe('application/pdf');
    expect(downloaded.headers['content-disposition']).toContain('attachment');
    expect(downloaded.rawBody).toEqual(bytes);

    const inlinePreview = await invoke(
      routes,
      '/project-workbench/document',
      'GET',
      '',
      ownerPeer,
      {},
      `${downloadUrl}&inline=1`,
    );
    expect(inlinePreview.statusCode).toBe(200);
    expect(inlinePreview.headers['content-disposition']).toContain('inline');
    expect(inlinePreview.rawBody).toEqual(bytes);

    const removed = await invoke(routes, '/project-workbench/document', 'DELETE', '', ownerPeer, {}, downloadUrl);
    expect(removed.statusCode).toBe(200);
    expect(removed.json()).toMatchObject({ ok: true, deleted: true });
    const afterDelete = await invoke(routes, '/project-workbench/document', 'GET', '', ownerPeer, {}, downloadUrl);
    expect(afterDelete.statusCode).toBe(404);
    expect(afterDelete.json().message).toMatch(/不存在/);

    const htmlBytes = Buffer.from('<script>alert(1)</script>');
    const htmlUpload = await invoke(
      routes,
      '/project-workbench/document',
      'POST',
      htmlBytes,
      ownerPeer,
      { 'content-type': 'application/octet-stream' },
      `/project-workbench/document?projectId=p-1&documentId=doc_html&name=${encodeURIComponent('evil.html')}`,
    );
    expect(htmlUpload.statusCode).toBe(200);
    const htmlName = htmlUpload.json().attachment.storedName;
    const htmlInline = await invoke(
      routes,
      '/project-workbench/document',
      'GET',
      '',
      ownerPeer,
      {},
      `/project-workbench/document?projectId=p-1&storedName=${encodeURIComponent(htmlName)}&inline=1`,
    );
    expect(htmlInline.statusCode).toBe(200);
    expect(htmlInline.headers['content-type']).toContain('text/html');
    expect(htmlInline.headers['content-disposition']).toContain('attachment');
    const htmlDelete = await invoke(
      routes,
      '/project-workbench/document',
      'DELETE',
      '',
      ownerPeer,
      {},
      `/project-workbench/document?projectId=p-1&storedName=${encodeURIComponent(htmlName)}`,
    );
    expect(htmlDelete.statusCode).toBe(200);

    const wrongType = await invoke(
      routes,
      '/project-workbench/document',
      'POST',
      bytes,
      ownerPeer,
      { 'content-type': 'application/json' },
      uploadUrl,
    );
    expect(wrongType.statusCode).toBe(415);
    const wrongMethod = await invoke(
      routes,
      '/project-workbench/document',
      'PUT',
      '',
      ownerPeer,
      {},
      downloadUrl,
    );
    expect(wrongMethod.statusCode).toBe(405);
    expect(wrongMethod.headers.allow).toBe('GET, POST, DELETE');

    const oversized = await invoke(
      routes,
      '/project-workbench/document',
      'POST',
      Buffer.alloc(MAX_DOCUMENT_BYTES + 1),
      ownerPeer,
      { 'content-type': 'application/octet-stream' },
      uploadUrl,
    );
    expect(oversized.statusCode).toBe(413);
    expect(oversized.json().message).toMatch(/大小限制/);
  });

  it('returns HTTP 409 on stale expectedRevision and allows forced overwrite', async () => {
    const root = await makeRoot();
    const routes = await buildRoutes(root);
    const first = await invoke(
      routes,
      '/project-workbench/save',
      'POST',
      JSON.stringify({ data: makeWorkspace([project('p-1', '版本一')], 'p-1'), expectedRevision: null }),
    );
    expect(first.statusCode).toBe(200);
    const rev1 = first.json().revision;
    expect(typeof rev1).toBe('string');

    const second = await invoke(
      routes,
      '/project-workbench/save',
      'POST',
      JSON.stringify({ data: makeWorkspace([project('p-1', '版本二')], 'p-1'), expectedRevision: rev1 }),
    );
    expect(second.statusCode).toBe(200);
    const rev2 = second.json().revision;
    expect(rev2).not.toBe(rev1);

    const conflict = await invoke(
      routes,
      '/project-workbench/save',
      'POST',
      JSON.stringify({ data: makeWorkspace([project('p-1', '旧版本')], 'p-1'), expectedRevision: rev1 }),
    );
    expect(conflict.statusCode).toBe(409);
    expect(conflict.json()).toMatchObject({
      code: 'revision-conflict',
      currentRevision: rev2,
    });

    const forced = await invoke(
      routes,
      '/project-workbench/save',
      'POST',
      JSON.stringify({
        data: makeWorkspace([project('p-1', '强制保存')], 'p-1'),
        expectedRevision: rev1,
        force: true,
      }),
    );
    expect(forced.statusCode).toBe(200);
  });
});
