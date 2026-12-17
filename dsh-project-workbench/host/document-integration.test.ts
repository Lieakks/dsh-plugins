import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { apply } from '../index.js';
import {
  deleteDocumentFile,
  fetchDocumentFile,
  loadWorkspaceState,
  saveWorkspaceState,
  uploadDocumentFile,
} from '../src/lib/storage';
import { writeWorkspace } from './storage.js';

const ownerPeer = { principal: { kind: 'owner' } };
const roots: string[] = [];

afterEach(async () => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  while (roots.length > 0) await rm(roots.pop()!, { recursive: true, force: true });
});

async function makeRoot() {
  const root = await mkdtemp(join(tmpdir(), 'htw-doc-integration-'));
  roots.push(root);
  return root;
}

function buildRoutes(root: string) {
  const routes = new Map<string, Function>();
  const ctx = {
    effect(callback: () => unknown) {
      callback();
    },
    webServer: {
      register(route: { path: string; handler: Function }) {
        routes.set(route.path, route.handler);
        return () => {};
      },
    },
  };
  apply(ctx as never, { projectsRoot: root });
  return routes;
}

/** Route browser-style relative fetches through the real Host handlers. */
function installFetch(routes: Map<string, Function>) {
  const fetchStub = async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const url = new URL(rawUrl, 'http://localhost');
    const handler = routes.get(url.pathname);
    if (!handler) return new Response('not found', { status: 404 });
    const body = init.body;
    const buffer =
      body instanceof Blob
        ? Buffer.from(await body.arrayBuffer())
        : typeof body === 'string'
          ? Buffer.from(body)
          : Buffer.alloc(0);
    const req = Readable.from(buffer.length > 0 ? [buffer] : []) as unknown as Readable & {
      method: string;
      url: string;
      headers: Record<string, string>;
    };
    req.method = init.method ?? 'GET';
    req.url = rawUrl;
    req.headers = {};
    for (const [key, value] of Object.entries(
      (init.headers as Record<string, string> | undefined) ?? {},
    )) {
      req.headers[key.toLowerCase()] = String(value);
    }
    const result = await new Promise<{ status: number; headers: Record<string, string>; body: Buffer }>(
      (resolve) => {
        const chunks: Buffer[] = [];
        const headers: Record<string, string> = {};
        const res = {
          statusCode: 200,
          headersSent: false,
          setHeader(name: string, value: string) {
            headers[name.toLowerCase()] = String(value);
          },
          end(chunk?: string | Buffer) {
            if (chunk !== undefined) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
            this.headersSent = true;
            resolve({ status: this.statusCode, headers, body: Buffer.concat(chunks) });
          },
        };
        void handler(req, res, ownerPeer);
      },
    );
    return new Response(result.body, { status: result.status, headers: result.headers });
  };
  vi.stubGlobal('fetch', vi.fn(fetchStub));
}

describe('client storage <-> Host document routes', () => {
  it('uploads, saves metadata, reloads, downloads, and deletes an attachment', async () => {
    const root = await makeRoot();
    const routes = buildRoutes(root);
    installFetch(routes);

    const project = {
      id: 'p-1',
      name: '集成测试项目',
      code: 'IT',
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
    const initial = { version: 1, projects: [project], activeProjectId: 'p-1' };
    await writeWorkspace(root, { data: initial });

    const file = new File(['%PDF-1.4 integration'], '集成测试.pdf', { type: 'application/pdf' });
    const attachment = await uploadDocumentFile('p-1', 'doc-1', file);
    expect(attachment).toMatchObject({ fileName: '集成测试.pdf', mimeType: 'application/pdf', size: file.size });
    expect(await readdir(join(root, 'IT 集成测试项目', 'documents'))).toContain(attachment.storedName);

    const withDocument = {
      ...initial,
      projects: [
        {
          ...project,
          documents: [
            {
              id: 'doc-1',
              title: '集成测试文档',
              description: '',
              type: 'requirement',
              status: 'draft',
              version: 'v1.0',
              owner: '负责人',
              updatedAt: '2026-12-17',
              url: '',
              tags: [],
              attachment,
            },
          ],
        },
      ],
    };
    await saveWorkspaceState(withDocument, []);
    const loaded = await loadWorkspaceState();
    expect(loaded.workspace?.projects[0].documents[0].attachment).toEqual(attachment);

    const blob = await fetchDocumentFile('p-1', attachment.storedName);
    expect(await blob.text()).toBe('%PDF-1.4 integration');
    expect(blob.type).toBe('application/pdf');

    expect(await deleteDocumentFile('p-1', attachment.storedName)).toBe(true);
    expect(await readdir(join(root, 'IT 集成测试项目', 'documents'))).not.toContain(attachment.storedName);
  });

  it('maps a missing attachment to a readable client error', async () => {
    const root = await makeRoot();
    const routes = buildRoutes(root);
    installFetch(routes);
    await writeWorkspace(root, {
      data: {
        version: 1,
        projects: [
          {
            id: 'p-1',
            name: '项目一',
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
          },
        ],
        activeProjectId: 'p-1',
      },
    });
    await expect(fetchDocumentFile('p-1', 'doc-missing.pdf')).rejects.toThrow(/不存在/);
  });
});
