import { afterEach, describe, expect, it } from 'vitest';
import { mkdtemp, mkdir, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  ARCHIVE_DIR,
  DOCUMENTS_DIR,
  MAX_DOCUMENT_BYTES,
  PROJECT_FILE,
  WORKSPACE_FILE,
  deleteDocumentAttachment,
  projectFolderBaseName,
  readDocumentAttachment,
  readWorkspace,
  resolveProjectsRoot,
  sanitizeAttachmentName,
  sanitizeFolderName,
  saveDocumentAttachment,
  writeWorkspace,
} from './storage.js';

const roots: string[] = [];

async function makeRoot() {
  const root = await mkdtemp(join(tmpdir(), 'htw-storage-'));
  roots.push(root);
  return root;
}

afterEach(async () => {
  while (roots.length > 0) {
    const root = roots.pop()!;
    await rm(root, { recursive: true, force: true });
  }
});

function makeProject(id: string, name: string, code = 'HT') {
  return {
    id,
    name,
    code,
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

function workspace(projects: ReturnType<typeof makeProject>[], activeProjectId: string | null) {
  return { version: 1, projects, activeProjectId };
}

describe('project folder names', () => {
  it('keeps human-readable names while stripping path and platform hazards', () => {
    expect(sanitizeFolderName('星澜科技园 · 智慧园区升级', 'p-1')).toBe('星澜科技园 · 智慧园区升级');
    const unsafe = sanitizeFolderName('../../etc/passwd', 'p-1');
    expect(unsafe).not.toContain('/');
    expect(unsafe).not.toContain('\\');
    expect(unsafe.startsWith('.')).toBe(false);
    expect(sanitizeFolderName('CON', 'p-1')).toBe('project-CON');
    expect(sanitizeFolderName('..', 'p-1')).toBe('project-p-1');
    expect(Buffer.byteLength(sanitizeFolderName('x'.repeat(200), 'p-1'), 'utf8')).toBeLessThanOrEqual(120);
  });

  it('never lets malformed ids turn folder fallbacks or suffixes into paths', async () => {
    const maliciousId = 'p/../../x';
    const sanitized = sanitizeFolderName('', maliciousId);
    expect(sanitized).not.toContain('/');
    expect(sanitized).not.toContain('\\');
    expect(sanitized).not.toContain('..');
    const root = await makeRoot();
    const data = workspace(
      [
        { ...makeProject(maliciousId, '', ''), id: maliciousId, name: '' },
      ],
      maliciousId,
    );
    await expect(writeWorkspace(root, { data })).rejects.toThrow(/id 格式不正确/);

    const colliding = workspace(
      [
        { ...makeProject('p-1', '重名', 'HT'), id: 'p-1' },
        { ...makeProject('p-2', '重名', 'HT'), id: 'p-2' },
      ],
      'p-1',
    );
    const saved = await writeWorkspace(root, { data: colliding });
    expect(Object.values(saved.storage.folders).every((folder) => !folder.includes('..'))).toBe(true);
  });

  it('keeps CJK folder and archive names within filesystem byte budgets', async () => {
    const root = await makeRoot();
    const longName = '超长中文项目名称'.repeat(12);
    const longCode = '中文编号'.repeat(12);
    const data = workspace([makeProject('p-cjk', longName, longCode)], 'p-cjk');
    const saved = await writeWorkspace(root, { data });
    const folder = saved.storage.folders['p-cjk'];
    expect(Buffer.byteLength(folder, 'utf8')).toBeLessThanOrEqual(120);
    expect(Buffer.byteLength(folder, 'utf8')).toBeLessThan(255);
    const second = await writeWorkspace(root, { data: workspace([], null), removedProjectIds: ['p-cjk'] });
    expect(second.archivedFolders).toHaveLength(1);
    expect(Buffer.byteLength(second.archivedFolders[0], 'utf8')).toBeLessThanOrEqual(255);
  });

  it('builds a base name from code and title and keeps archive folders reserved', async () => {
    expect(projectFolderBaseName(makeProject('p-1', '测试项目', 'HT-2026-001'))).toBe('HT-2026-001 测试项目');
    const root = await makeRoot();
    const data = workspace([makeProject('p-1', '同名项目'), makeProject('p-2', '同名项目')], 'p-1');
    const result = await writeWorkspace(root, { data });
    const folders = Object.values(result.storage.folders);
    expect(new Set(folders).size).toBe(2);
    for (const folder of folders) {
      expect(folder.startsWith('_')).toBe(false);
      expect(folder).not.toBe(ARCHIVE_DIR);
    }
  });
});

describe('projects root resolution', () => {
  it('accepts an absolute configured path and rejects relative paths or a filesystem root', () => {
    expect(resolveProjectsRoot('/tmp/projects')).toBe(resolve('/tmp/projects'));
    expect(() => resolveProjectsRoot('relative/projects')).toThrow(/绝对路径/);
    expect(() => resolveProjectsRoot('/')).toThrow(/文件系统根目录/);
  });
});

describe('folder persistence', () => {
  it('writes one folder per project and reloads order, active project, and folders', async () => {
    const root = await makeRoot();
    const data = workspace(
      [makeProject('p-1', '星澜科技园', 'HT-2026-012'), makeProject('p-2', '东屿数据中心', 'HT-2026-013')],
      'p-2',
    );
    const saved = await writeWorkspace(root, { data });
    expect(saved.ok).toBe(true);
    expect(saved.storage.warnings).toEqual([]);
    expect(saved.storage.folders['p-1']).toBe('HT-2026-012 星澜科技园');
    expect(Object.keys(saved.storage.folders)).toEqual(['p-1', 'p-2']);

    const rootEntries = await readdir(root);
    expect(rootEntries).toContain(WORKSPACE_FILE);
    expect(rootEntries).toContain(saved.storage.folders['p-1']);
    const savedProject = JSON.parse(
      await readFile(join(root, saved.storage.folders['p-1'], PROJECT_FILE), 'utf8'),
    );
    expect(savedProject.id).toBe('p-1');
    expect(savedProject.name).toBe('星澜科技园');

    const loaded = await readWorkspace(root);
    expect(loaded.initialized).toBe(true);
    expect(loaded.workspace?.projects.map((project) => project.id)).toEqual(['p-1', 'p-2']);
    expect(loaded.workspace?.activeProjectId).toBe('p-2');
    expect(loaded.storage.folders).toEqual(saved.storage.folders);
    expect(loaded.storage.warnings).toEqual([]);
  });

  it('keeps an existing project folder stable when the project is renamed', async () => {
    const root = await makeRoot();
    const original = makeProject('p-1', '旧名称', 'HT-1');
    const first = await writeWorkspace(root, { data: workspace([original], 'p-1') });
    const folder = first.storage.folders['p-1'];
    const renamed = { ...original, name: '新名称', code: 'HT-2' };
    const second = await writeWorkspace(root, { data: workspace([renamed], 'p-1') });
    expect(second.storage.folders['p-1']).toBe(folder);
    const loaded = await readWorkspace(root);
    expect(loaded.workspace?.projects[0].name).toBe('新名称');
    expect((await readdir(root)).filter((name) => name !== WORKSPACE_FILE)).toEqual([folder]);
  });

  it('archives explicitly removed projects and never deletes their files', async () => {
    const root = await makeRoot();
    const p1 = makeProject('p-1', '归档项目', 'HT-1');
    const p2 = makeProject('p-2', '保留项目', 'HT-2');
    const first = await writeWorkspace(root, { data: workspace([p1, p2], 'p-1') });
    const saved = await writeWorkspace(root, {
      data: workspace([p2], 'p-2'),
      removedProjectIds: ['p-1'],
    });
    expect(saved.archivedFolders).toHaveLength(1);
    const rootEntries = await readdir(root);
    expect(rootEntries).not.toContain(first.storage.folders['p-1']);
    expect(rootEntries).toContain(ARCHIVE_DIR);
    const archived = await readdir(join(root, ARCHIVE_DIR));
    expect(archived[0]).toContain(first.storage.folders['p-1']);
    const archivedProject = JSON.parse(
      await readFile(join(root, ARCHIVE_DIR, archived[0], PROJECT_FILE), 'utf8'),
    );
    expect(archivedProject.id).toBe('p-1');

    const loaded = await readWorkspace(root);
    expect(loaded.workspace?.projects.map((project) => project.id)).toEqual(['p-2']);
    expect(loaded.storage.folders['p-1']).toBeUndefined();
  });

  it('does not archive an explicitly removed id that is still present in the new snapshot', async () => {
    const root = await makeRoot();
    const p1 = makeProject('p-1', '项目一', 'HT-1');
    const first = await writeWorkspace(root, { data: workspace([p1], 'p-1') });
    const second = await writeWorkspace(root, {
      data: workspace([p1], 'p-1'),
      removedProjectIds: ['p-1'],
    });
    expect(second.archivedFolders).toEqual([]);
    expect(await readdir(root)).toContain(first.storage.folders['p-1']);
  });

  it('skips symlinked project folders and project files instead of following them', async () => {
    const root = await makeRoot();
    const outside = await makeRoot();
    await writeFile(join(outside, 'project.json'), JSON.stringify(makeProject('p-out', '外部项目')));
    await symlink(outside, join(root, 'linked-folder'), 'dir');
    const linked = await writeWorkspace(root, { data: workspace([makeProject('p-1', '项目一', 'HT-1')], 'p-1') });
    expect(linked.storage.warnings.some((warning) => warning.includes('linked-folder'))).toBe(false);
    await mkdir(join(root, 'broken-folder'));
    await writeFile(join(outside, 'bad.json'), '{"id":"x"}');
    await symlink(join(outside, 'bad.json'), join(root, 'broken-folder', 'project.json'));
    const loaded = await readWorkspace(root);
    expect(loaded.workspace?.projects.map((project) => project.id)).toEqual(['p-1']);
    expect(loaded.storage.warnings.some((warning) => warning.includes('broken-folder'))).toBe(true);
  });

  it('archives every existing project folder when an import replaces the workspace', async () => {
    const root = await makeRoot();
    const old = makeProject('p-1', '旧版本项目', 'HT-1');
    const first = await writeWorkspace(root, { data: workspace([old], 'p-1') });
    const replacement = { ...old, name: '导入后的项目', description: 'new content' };
    const saved = await writeWorkspace(root, {
      data: workspace([replacement], 'p-1'),
      replaceAll: true,
    });
    expect(saved.archivedFolders).toHaveLength(1);
    const folder = saved.storage.folders['p-1'];
    expect(folder).toBe('HT-1 导入后的项目');
    expect(await readdir(root)).not.toContain(first.storage.folders['p-1']);
    const archived = await readdir(join(root, ARCHIVE_DIR));
    expect(archived).toHaveLength(1);
    const archivedProject = JSON.parse(
      await readFile(join(root, ARCHIVE_DIR, archived[0], PROJECT_FILE), 'utf8'),
    );
    expect(archivedProject.name).toBe('旧版本项目');
    const current = JSON.parse(await readFile(join(root, folder, PROJECT_FILE), 'utf8'));
    expect(current.name).toBe('导入后的项目');
  });

  it('does not archive a project omitted without an explicit removal hint', async () => {
    const root = await makeRoot();
    const p1 = makeProject('p-1', '项目一', 'HT-1');
    const p2 = makeProject('p-2', '项目二', 'HT-2');
    await writeWorkspace(root, { data: workspace([p1, p2], 'p-1') });
    await writeWorkspace(root, { data: workspace([p2], 'p-2') });
    const loaded = await readWorkspace(root);
    // The unremoved folder is still on disk, so recovery picks it up again.
    expect(loaded.workspace?.projects.map((project) => project.id).sort()).toEqual(['p-1', 'p-2']);
  });

  it('recovers projects from folders when the workspace index is missing or corrupt', async () => {
    const root = await makeRoot();
    const data = workspace([makeProject('p-1', '项目一', 'HT-1'), makeProject('p-2', '项目二', 'HT-2')], 'p-2');
    const saved = await writeWorkspace(root, { data });
    await rm(join(root, WORKSPACE_FILE));
    const withoutIndex = await readWorkspace(root);
    expect(withoutIndex.initialized).toBe(true);
    expect(withoutIndex.workspace?.projects).toHaveLength(2);
    expect(withoutIndex.workspace?.projects.map((project) => project.id).sort()).toEqual(['p-1', 'p-2']);
    expect(withoutIndex.workspace?.activeProjectId).toBe(withoutIndex.workspace?.projects[0].id);

    await writeFile(join(root, WORKSPACE_FILE), '{broken');
    const corrupted = await readWorkspace(root);
    expect(corrupted.initialized).toBe(true);
    expect(corrupted.workspace?.projects).toHaveLength(2);
    expect(corrupted.storage.warnings.join(' ')).toMatch(/workspace\.json/);
    expect(corrupted.storage.folders['p-1']).toBe(saved.storage.folders['p-1']);
  });

  it('reports an uninitialized root and skips unreadable project folders with warnings', async () => {
    const root = await makeRoot();
    const empty = await readWorkspace(root);
    expect(empty.initialized).toBe(false);
    expect(empty.workspace).toBeNull();

    const saved = await writeWorkspace(root, { data: workspace([makeProject('p-1', '项目一', 'HT-1')], 'p-1') });
    expect((await readWorkspace(join(root, saved.storage.folders['p-1']))).initialized).toBe(false);

    await mkdir(join(root, 'broken-folder'));
    await writeFile(join(root, 'broken-folder', PROJECT_FILE), '{not json');
    const loaded = await readWorkspace(root);
    expect(loaded.workspace?.projects.map((project) => project.id)).toEqual(['p-1']);
    expect(loaded.storage.warnings.some((warning) => warning.includes('broken-folder'))).toBe(true);
  });

  it('rejects malformed workspace payloads before touching project files', async () => {
    const root = await makeRoot();
    await expect(writeWorkspace(root, { data: { projects: 'nope' } })).rejects.toThrow(/项目列表/);
    await expect(
      writeWorkspace(root, { data: workspace([makeProject('p-1', '项目一'), makeProject('p-1', '项目一')], 'p-1') }),
    ).rejects.toThrow(/重复/);
  });

  it('preserves active project fallback and cleans up through a second save', async () => {
    const root = await makeRoot();
    const saved = await writeWorkspace(root, {
      data: workspace([makeProject('p-1', '项目一', 'HT-1')], 'missing-project'),
    });
    expect(saved.storage.folders['p-1']).toBeDefined();
    const loaded = await readWorkspace(root);
    expect(loaded.workspace?.activeProjectId).toBe('p-1');
  });

  it('can import the storage module from a fresh root after archiving', async () => {
    const root = await makeRoot();
    const p1 = makeProject('p-1', '项目一', 'HT-1');
    await writeWorkspace(root, { data: workspace([p1], 'p-1') });
    await writeWorkspace(root, { data: workspace([], null), removedProjectIds: ['p-1'] });
    const loaded = await readWorkspace(root);
    expect(loaded.initialized).toBe(true);
    expect(loaded.workspace?.projects).toEqual([]);
    expect(loaded.workspace?.activeProjectId).toBeNull();
  });
});


describe('document attachments', () => {
  it('stores, reads, and deletes an attachment inside the project documents directory', async () => {
    const root = await makeRoot();
    const savedWorkspace = await writeWorkspace(root, {
      data: workspace([makeProject('p-1', '项目一', 'HT-1')], 'p-1'),
    });
    const folder = savedWorkspace.storage.folders['p-1'];
    const bytes = Buffer.from('%PDF-1.4 test attachment');
    const attachment = await saveDocumentAttachment(root, {
      projectId: 'p-1',
      documentId: 'doc_abc123',
      fileName: '需求规格说明书.pdf',
      bytes,
    });
    expect(attachment.fileName).toBe('需求规格说明书.pdf');
    expect(attachment.mimeType).toBe('application/pdf');
    expect(attachment.size).toBe(bytes.length);
    expect(attachment.storedName).toMatch(/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/);
    expect(attachment.storedName).toMatch(/\.pdf$/);
    const filePath = join(root, folder, DOCUMENTS_DIR, attachment.storedName);
    expect(await readFile(filePath)).toEqual(bytes);
    expect(await readdir(join(root, folder, DOCUMENTS_DIR))).toContain(attachment.storedName);

    const read = await readDocumentAttachment(root, {
      projectId: 'p-1',
      storedName: attachment.storedName,
    });
    expect(read.bytes).toEqual(bytes);
    expect(read.mimeType).toBe('application/pdf');

    expect(await deleteDocumentAttachment(root, { projectId: 'p-1', storedName: attachment.storedName })).toEqual({
      deleted: true,
    });
    expect(await readdir(join(root, folder, DOCUMENTS_DIR))).not.toContain(attachment.storedName);
    expect(await deleteDocumentAttachment(root, { projectId: 'p-1', storedName: attachment.storedName })).toEqual({
      deleted: false,
    });
  });

  it('sanitizes display names and never turns them into paths', async () => {
    const root = await makeRoot();
    await writeWorkspace(root, { data: workspace([makeProject('p-1', '项目一', 'HT-1')], 'p-1') });
    expect(sanitizeAttachmentName('../../evil.html')).not.toContain('/');
    expect(sanitizeAttachmentName('../../evil.html')).not.toContain('\\');
    expect(sanitizeAttachmentName('\u0000  ')).toBe('document');
    const attachment = await saveDocumentAttachment(root, {
      projectId: 'p-1',
      documentId: 'doc/../../evil',
      fileName: '../../evil.html',
      bytes: Buffer.from('<script>alert(1)</script>'),
    });
    expect(attachment.storedName).not.toContain('/');
    expect(attachment.storedName).not.toContain('..');
    expect(attachment.storedName).toMatch(/\.html$/);
    expect(attachment.mimeType).toBe('text/html');
    const listed = await readdir(join(root, 'HT-1 项目一', DOCUMENTS_DIR));
    expect(listed).toEqual([attachment.storedName]);

    // Imported ids can consist mostly of dashes; the generated stored name must
    // still start with an alphanumeric segment so it can be read and deleted.
    const odd = await saveDocumentAttachment(root, {
      projectId: 'p-1',
      documentId: 'd--------',
      fileName: 'odd.txt',
      bytes: Buffer.from('odd'),
    });
    expect(odd.storedName).toMatch(/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/);
    const readOdd = await readDocumentAttachment(root, { projectId: 'p-1', storedName: odd.storedName });
    expect(readOdd.bytes.toString('utf8')).toBe('odd');
    expect(await deleteDocumentAttachment(root, { projectId: 'p-1', storedName: odd.storedName })).toEqual({
      deleted: true,
    });
  });

  it('rejects empty, oversized, unsafe, and orphaned attachment operations', async () => {
    const root = await makeRoot();
    await writeWorkspace(root, { data: workspace([makeProject('p-1', '项目一', 'HT-1')], 'p-1') });
    await expect(
      saveDocumentAttachment(root, {
        projectId: 'p-1',
        documentId: 'doc-1',
        fileName: 'empty.txt',
        bytes: Buffer.alloc(0),
      }),
    ).rejects.toThrow(/空文件/);
    await expect(
      saveDocumentAttachment(root, {
        projectId: 'p-1',
        documentId: 'doc-1',
        fileName: 'large.pdf',
        bytes: Buffer.alloc(MAX_DOCUMENT_BYTES + 1),
      }),
    ).rejects.toThrow(/超过/);
    await expect(
      readDocumentAttachment(root, { projectId: 'p-1', storedName: '../project.json' }),
    ).rejects.toThrow(/文件名无效/);
    await expect(
      readDocumentAttachment(root, { projectId: 'p-1', storedName: 'doc-missing.pdf' }),
    ).rejects.toThrow(/不存在/);
    await expect(
      saveDocumentAttachment(root, {
        projectId: 'p-missing',
        documentId: 'doc-1',
        fileName: 'a.txt',
        bytes: Buffer.from('x'),
      }),
    ).rejects.toThrow(/找不到项目文件夹/);
  });

  it('refuses to follow symlinked attachment directories or files', async () => {
    const root = await makeRoot();
    const outside = await makeRoot();
    const savedWorkspace = await writeWorkspace(root, {
      data: workspace([makeProject('p-1', '项目一', 'HT-1')], 'p-1'),
    });
    const folder = savedWorkspace.storage.folders['p-1'];
    const outsideFile = join(outside, 'outside.txt');
    await writeFile(outsideFile, 'secret');
    await mkdir(join(root, folder, DOCUMENTS_DIR));
    await symlink(outsideFile, join(root, folder, DOCUMENTS_DIR, 'linked.txt'));
    await expect(
      readDocumentAttachment(root, { projectId: 'p-1', storedName: 'linked.txt' }),
    ).rejects.toThrow(/不存在/);
    await expect(
      deleteDocumentAttachment(root, { projectId: 'p-1', storedName: 'linked.txt' }),
    ).rejects.toThrow(/不是普通文件/);
    expect(await readFile(outsideFile, 'utf8')).toBe('secret');

    const secondRoot = await makeRoot();
    await writeWorkspace(secondRoot, {
      data: workspace([makeProject('p-2', '项目二', 'HT-2')], 'p-2'),
    });
    await symlink(outside, join(secondRoot, 'HT-2 项目二', DOCUMENTS_DIR));
    await expect(
      saveDocumentAttachment(secondRoot, {
        projectId: 'p-2',
        documentId: 'doc-1',
        fileName: 'x.txt',
        bytes: Buffer.from('x'),
      }),
    ).rejects.toThrow(/不是普通文件夹/);
  });

  it('keeps attachments inside the folder when an import archives the project', async () => {
    const root = await makeRoot();
    await writeWorkspace(root, { data: workspace([makeProject('p-1', '项目一', 'HT-1')], 'p-1') });
    const attachment = await saveDocumentAttachment(root, {
      projectId: 'p-1',
      documentId: 'doc-1',
      fileName: '会议纪要.txt',
      bytes: Buffer.from('minutes'),
    });
    const replace = await writeWorkspace(root, {
      data: workspace([], null),
      replaceAll: true,
    });
    expect(replace.archivedFolders).toHaveLength(1);
    const archived = join(root, ARCHIVE_DIR, replace.archivedFolders[0], DOCUMENTS_DIR, attachment.storedName);
    expect(await readFile(archived, 'utf8')).toBe('minutes');
  });
});

describe('optimistic concurrency revision', () => {
  it('returns matching revisions across write and read, rejects stale writes, and allows force overwrite', async () => {
    const root = await makeRoot();
    const initial = await readWorkspace(root);
    expect(initial.revision).toBeNull();

    const first = await writeWorkspace(root, {
      data: workspace([makeProject('p-1', '初始项目')], 'p-1'),
      expectedRevision: null,
    });
    expect(typeof first.revision).toBe('string');
    const afterFirst = await readWorkspace(root);
    expect(afterFirst.revision).toBe(first.revision);

    const second = await writeWorkspace(root, {
      data: workspace([makeProject('p-1', '更新后项目')], 'p-1'),
      expectedRevision: first.revision,
    });
    expect(second.revision).not.toBe(first.revision);

    await expect(
      writeWorkspace(root, {
        data: workspace([makeProject('p-1', '旧标签页覆盖')], 'p-1'),
        expectedRevision: first.revision,
      }),
    ).rejects.toMatchObject({ code: 'REVISION_CONFLICT', currentRevision: second.revision });

    const forced = await writeWorkspace(root, {
      data: workspace([makeProject('p-1', '强制覆盖')], 'p-1'),
      expectedRevision: first.revision,
      force: true,
    });
    expect(forced.ok).toBe(true);
    const reloaded = await readWorkspace(root);
    expect(reloaded.workspace?.projects[0].name).toBe('强制覆盖');
    expect(reloaded.revision).toBe(forced.revision);
  });
});
