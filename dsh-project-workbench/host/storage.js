/**
 * Folder-per-project persistence for the project workbench.
 *
 * Layout under the configured projects root:
 *   workspace.json                 workspace-level order + active project id
 *   <project folder>/project.json  one self-contained project record per folder
 *   _archive/<stamp>-<folder>/     folders removed from the workbench are archived, never deleted
 *
 * The browser sends the whole workspace snapshot; this module writes each project
 * atomically, keeps existing project folders stable, and archives only projects
 * the client explicitly removed. Unknown folders are never deleted.
 */
import { createHash, randomBytes } from 'node:crypto';
import { lstat, mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, extname, isAbsolute, join, parse, resolve } from 'node:path';

export const WORKSPACE_FILE = 'workspace.json';
export const PROJECT_FILE = 'project.json';
export const ARCHIVE_DIR = '_archive';
export const DOCUMENTS_DIR = 'documents';
export const WORKSPACE_FORMAT = 1;
export const MAX_DOCUMENT_BYTES = 25 * 1024 * 1024;
export const STORED_DOCUMENT_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

/** Project ids appear in folder-name fallbacks and must stay a single safe segment. */
export const PROJECT_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

const MAX_FOLDER_BYTES = 120;
const MAX_ARCHIVE_BYTES = 200;

const RESERVED_FOLDER_NAMES = new Set([
  WORKSPACE_FILE.toLowerCase(),
  ARCHIVE_DIR.toLowerCase(),
  '.',
  '..',
]);

let tempCounter = 0;

function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function codedError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

/** Whether a project id is safe to embed in a folder name and usable in a URL path. */
export function isValidProjectId(value) {
  return typeof value === 'string' && PROJECT_ID_PATTERN.test(value);
}

/** Only ASCII id fragments ever enter generated folder names. */
function safeIdFragment(value, fallback = 'project') {
  const text = String(value ?? '').replace(/[^A-Za-z0-9_-]/g, '');
  // Sanitize again after taking the tail: an id such as "d--------" would
  // otherwise yield a fragment made only of dashes.
  const tail = text.slice(-8).replace(/^[^A-Za-z0-9]+/, '');
  return tail || fallback;
}

/** Truncate to a UTF-8 byte budget without splitting a code point. */
function truncateUtf8(value, maxBytes) {
  if (Buffer.byteLength(value, 'utf8') <= maxBytes) return value;
  let result = '';
  for (const character of value) {
    if (Buffer.byteLength(result + character, 'utf8') > maxBytes) break;
    result += character;
  }
  return result.replace(/[.\s]+$/g, '');
}

/** Resolve one folder name and prove it is a direct child of the configured root. */
function resolveProjectFolder(root, folderName) {
  if (
    typeof folderName !== 'string' ||
    folderName === '' ||
    folderName === '.' ||
    folderName === '..' ||
    folderName.includes('/') ||
    folderName.includes('\\') ||
    folderName.includes('\u0000')
  ) {
    throw new Error(`项目文件夹名不安全：${String(folderName)}`);
  }
  const rootPath = resolve(root);
  const folderPath = resolve(rootPath, folderName);
  if (dirname(folderPath) !== rootPath) {
    throw new Error(`项目文件夹超出存储根目录：${folderName}`);
  }
  return folderPath;
}

const MIME_BY_EXTENSION = new Map([
  ['pdf', 'application/pdf'],
  ['png', 'image/png'],
  ['jpg', 'image/jpeg'],
  ['jpeg', 'image/jpeg'],
  ['gif', 'image/gif'],
  ['webp', 'image/webp'],
  ['bmp', 'image/bmp'],
  ['avif', 'image/avif'],
  ['svg', 'image/svg+xml'],
  ['txt', 'text/plain'],
  ['md', 'text/markdown'],
  ['markdown', 'text/markdown'],
  ['csv', 'text/csv'],
  ['json', 'application/json'],
  ['xml', 'application/xml'],
  ['yaml', 'application/yaml'],
  ['yml', 'application/yaml'],
  ['log', 'text/plain'],
  ['html', 'text/html'],
  ['htm', 'text/html'],
  ['css', 'text/css'],
  ['js', 'text/javascript'],
  ['ts', 'text/plain'],
  ['doc', 'application/msword'],
  ['docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
  ['xls', 'application/vnd.ms-excel'],
  ['xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
  ['ppt', 'application/vnd.ms-powerpoint'],
  ['pptx', 'application/vnd.openxmlformats-officedocument.presentationml.presentation'],
  ['zip', 'application/zip'],
  ['rar', 'application/vnd.rar'],
  ['7z', 'application/x-7z-compressed'],
  ['tar', 'application/x-tar'],
  ['gz', 'application/gzip'],
]);

/** Keep human-facing attachment names readable while removing path/control hazards. */
export function sanitizeAttachmentName(value) {
  let name = typeof value === 'string' ? value.normalize('NFC') : '';
  name = name.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/[\\/]/g, '_').trim();
  name = name.replace(/^\.+/, '').trim();
  if (!name) name = 'document';
  const extension = extname(name);
  const characters = Array.from(name);
  if (characters.length > 180) {
    const stem = extension ? name.slice(0, name.length - extension.length) : name;
    const keep = Math.max(1, 180 - Array.from(extension).length);
    name = `${Array.from(stem).slice(0, keep).join('')}${extension}`;
  }
  return name || 'document';
}

function safeExtension(fileName) {
  const extension = extname(fileName).toLowerCase();
  return /^\.[a-z0-9]{1,10}$/.test(extension) ? extension : '';
}

export function mimeTypeForFileName(fileName) {
  return MIME_BY_EXTENSION.get(safeExtension(fileName).slice(1)) ?? 'application/octet-stream';
}

function validateStoredDocumentName(storedName) {
  if (typeof storedName !== 'string' || !STORED_DOCUMENT_PATTERN.test(storedName)) {
    throw codedError('INVALID_DOCUMENT_NAME', '附件文件名无效');
  }
  return storedName;
}

/** Locate a project folder by project id through the same scan used for reads. */
async function findProjectFolder(root, projectId) {
  if (!isValidProjectId(projectId)) {
    throw codedError('INVALID_PROJECT_ID', '项目 id 格式不正确');
  }
  const scan = await scanRoot(root);
  const entry = scan.entries.find((candidate) => candidate.project.id === projectId);
  if (!entry) {
    throw codedError('PROJECT_NOT_FOUND', '找不到项目文件夹，请等待项目保存后重试');
  }
  const folderPath = resolveProjectFolder(root, entry.folder);
  const info = await lstat(folderPath);
  if (info.isSymbolicLink() || !info.isDirectory()) {
    throw codedError('PROJECT_NOT_FOUND', '项目文件夹不可用或不是普通文件夹');
  }
  return folderPath;
}

async function documentsDirectory(projectFolder, { create }) {
  try {
    const directory = resolveProjectFolder(projectFolder, DOCUMENTS_DIR);
    if (create) {
      await mkdir(directory, { recursive: true });
    }
    const info = await lstat(directory);
    if (info.isSymbolicLink() || !info.isDirectory()) {
      throw codedError('DOCUMENTS_DIR_UNSAFE', '附件目录不是普通文件夹');
    }
    return directory;
  } catch (error) {
    if (error && error.code === 'ENOENT') {
      throw codedError('DOCUMENTS_DIR_MISSING', '附件目录不存在');
    }
    throw error;
  }
}

async function atomicWriteBytes(filePath, bytes) {
  const tempPath = join(
    dirname(filePath),
    `.${basename(filePath)}.${process.pid}.${++tempCounter}.tmp`,
  );
  try {
    await writeFile(tempPath, bytes, { flag: 'wx' });
    await rename(tempPath, filePath);
  } catch (error) {
    await rm(tempPath, { force: true }).catch(() => undefined);
    throw error;
  }
}

/**
 * Store one uploaded document inside <project folder>/documents/. The stored name
 * is generated from safe ASCII fragments, so the original file name never becomes
 * a path segment. Returns the metadata recorded in project.json.
 */
export async function saveDocumentAttachment(root, input) {
  const projectId = input?.projectId;
  if (!isValidProjectId(projectId)) {
    throw codedError('INVALID_PROJECT_ID', '项目 id 格式不正确');
  }
  const documentId = typeof input?.documentId === 'string' ? input.documentId : '';
  if (!documentId) throw codedError('INVALID_DOCUMENT_ID', '缺少文档 id');
  const bytes = input?.bytes;
  if (!Buffer.isBuffer(bytes)) throw codedError('INVALID_DOCUMENT_BODY', '附件内容格式不正确');
  if (bytes.length === 0) throw codedError('DOCUMENT_EMPTY', '不能上传空文件');
  if (bytes.length > MAX_DOCUMENT_BYTES) {
    throw codedError(
      'DOCUMENT_TOO_LARGE',
      `附件超过 ${Math.round(MAX_DOCUMENT_BYTES / (1024 * 1024))} MB 限制`,
    );
  }
  const fileName = sanitizeAttachmentName(input?.fileName);
  const projectFolder = await findProjectFolder(root, projectId);
  const documentsDir = await documentsDirectory(projectFolder, { create: true });
  const extension = safeExtension(fileName);
  const fragment = safeIdFragment(documentId, 'document');
  let storedName = '';
  let targetPath = '';
  for (let attempt = 0; attempt < 5; attempt += 1) {
    storedName = `${fragment}-${Date.now().toString(36)}-${randomBytes(4).toString('hex')}${extension}`;
    if (!STORED_DOCUMENT_PATTERN.test(storedName)) {
      throw codedError('DOCUMENT_NAME_INVALID', '无法生成安全的附件文件名');
    }
    targetPath = resolveProjectFolder(documentsDir, storedName);
    if (!(await pathExists(targetPath))) break;
    if (attempt === 4) throw codedError('DOCUMENT_NAME_COLLISION', '无法生成唯一的附件文件名');
  }
  await atomicWriteBytes(targetPath, bytes);
  return {
    fileName,
    storedName,
    mimeType: mimeTypeForFileName(fileName),
    size: bytes.length,
    uploadedAt: new Date().toISOString(),
  };
}

/** Read one stored attachment. Symlinks and non-regular files are never followed. */
export async function readDocumentAttachment(root, input) {
  const projectId = input?.projectId;
  if (!isValidProjectId(projectId)) {
    throw codedError('INVALID_PROJECT_ID', '项目 id 格式不正确');
  }
  const storedName = validateStoredDocumentName(input?.storedName);
  const projectFolder = await findProjectFolder(root, projectId);
  let documentsDir;
  try {
    documentsDir = await documentsDirectory(projectFolder, { create: false });
  } catch (error) {
    if (error?.code === 'DOCUMENTS_DIR_MISSING') {
      throw codedError('DOCUMENT_NOT_FOUND', '附件文件不存在或已被删除');
    }
    throw error;
  }
  const filePath = resolveProjectFolder(documentsDir, storedName);
  const info = await lstat(filePath).catch((error) => {
    if (error?.code === 'ENOENT') return null;
    throw error;
  });
  if (info === null || info.isSymbolicLink() || !info.isFile()) {
    throw codedError('DOCUMENT_NOT_FOUND', '附件文件不存在或已被删除');
  }
  const bytes = await readFile(filePath);
  return { bytes, mimeType: mimeTypeForFileName(storedName), size: bytes.length };
}

/** Remove one stored attachment. Missing projects/files are reported separately. */
export async function deleteDocumentAttachment(root, input) {
  const projectId = input?.projectId;
  if (!isValidProjectId(projectId)) {
    throw codedError('INVALID_PROJECT_ID', '项目 id 格式不正确');
  }
  const storedName = validateStoredDocumentName(input?.storedName);
  const projectFolder = await findProjectFolder(root, projectId);
  let documentsDir;
  try {
    documentsDir = await documentsDirectory(projectFolder, { create: false });
  } catch (error) {
    if (error?.code === 'DOCUMENTS_DIR_MISSING') return { deleted: false };
    throw error;
  }
  const filePath = resolveProjectFolder(documentsDir, storedName);
  const info = await lstat(filePath).catch((error) => {
    if (error?.code === 'ENOENT') return null;
    throw error;
  });
  if (info === null) return { deleted: false };
  if (info.isSymbolicLink() || !info.isFile()) {
    throw codedError('DOCUMENT_NOT_FOUND', '附件不存在或不是普通文件');
  }
  await rm(filePath, { force: true });
  return { deleted: true };
}

/** Resolve the Harness data home the same way DSH does: $DSH_HOME, else ~/.dsh. */
export function resolveDshHome() {
  const configured = (process.env.DSH_HOME ?? '').trim();
  return configured ? resolve(configured) : resolve(homedir(), '.dsh');
}

/** Resolve the absolute directory that holds one folder per project. */
export function resolveProjectsRoot(configured) {
  const raw = typeof configured === 'string' ? configured.trim() : '';
  if (!raw) return resolve(resolveDshHome(), 'project-workbench');
  let expanded = raw;
  if (raw === '~') expanded = homedir();
  else if (raw.startsWith('~/') || raw.startsWith('~\\')) expanded = resolve(homedir(), raw.slice(2));
  if (!isAbsolute(expanded)) {
    throw new Error('projectsRoot 必须是绝对路径（支持 ~/ 开头）');
  }
  const absolute = resolve(expanded);
  if (absolute === parse(absolute).root) {
    throw new Error('projectsRoot 不能是文件系统根目录');
  }
  return absolute;
}

/** Make a project name safe as a single folder name on common filesystems. */
export function sanitizeFolderName(value, fallbackId = '') {
  const fallback = safeIdFragment(fallbackId);
  let name = typeof value === 'string' ? value : '';
  // Control characters and characters rejected by Windows/POSIX path rules.
  name = name.replace(/[<>:"/\\|?*\u0000-\u001f\u007f]/g, ' ');
  name = name.replace(/\s+/g, ' ').trim();
  name = name.replace(/^[.\s]+|[.\s]+$/g, '');
  if (!name || name === '.' || name === '..') name = `project-${fallback}`;
  // Windows reserved device names (even with an extension) must be avoided.
  const stem = name.split('.')[0].toUpperCase();
  if (/^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/.test(stem)) name = `project-${name}`;
  // Leading dots/underscores are reserved for hidden folders and _archive.
  if (name.startsWith('.') || name.startsWith('_')) {
    name = `project-${name.replace(/^[._]+/, '') || fallback}`;
  }
  name = truncateUtf8(name, MAX_FOLDER_BYTES);
  if (!name) name = `project-${fallback}`;
  return name;
}

/** Base folder name derived from a project's code and title; names stay stable once created. */
export function projectFolderBaseName(project) {
  const code = typeof project?.code === 'string' ? project.code.trim() : '';
  const name = typeof project?.name === 'string' ? project.name.trim() : '';
  const combined = [code, name].filter(Boolean).join(' ');
  return sanitizeFolderName(combined || name || code, project?.id);
}

function uniqueFolderName(base, projectId, usedNames) {
  const suffix = safeIdFragment(projectId);
  let candidate = base;
  if (!usedNames.has(candidate.toLowerCase()) && !RESERVED_FOLDER_NAMES.has(candidate.toLowerCase())) {
    return candidate;
  }
  const append = `-${suffix}`;
  const baseMax = MAX_FOLDER_BYTES - Buffer.byteLength(append, 'utf8');
  const trimmedBase = truncateUtf8(base, baseMax) || 'project';
  candidate = `${trimmedBase}${append}`;
  let index = 2;
  while (usedNames.has(candidate.toLowerCase()) || RESERVED_FOLDER_NAMES.has(candidate.toLowerCase())) {
    const extra = `-${index}`;
    const extraMax = MAX_FOLDER_BYTES - Buffer.byteLength(append, 'utf8') - Buffer.byteLength(extra, 'utf8');
    candidate = `${truncateUtf8(trimmedBase, extraMax) || 'project'}${append}${extra}`;
    index += 1;
  }
  return candidate;
}

async function atomicWriteJson(filePath, value) {
  await mkdir(dirname(filePath), { recursive: true });
  tempCounter += 1;
  const tempPath = join(
    dirname(filePath),
    `.${basename(filePath)}.${process.pid}.${Date.now()}.${tempCounter}.tmp`,
  );
  try {
    await writeFile(tempPath, `${JSON.stringify(value, null, 2)}\n`, { encoding: 'utf8', flag: 'wx' });
    await rename(tempPath, filePath);
  } catch (error) {
    await rm(tempPath, { force: true }).catch(() => {});
    throw error;
  }
}

function looksLikeProject(value) {
  return (
    isRecord(value) &&
    isValidProjectId(value.id) &&
    typeof value.name === 'string' &&
    Array.isArray(value.milestones) &&
    Array.isArray(value.risks) &&
    Array.isArray(value.documents) &&
    Array.isArray(value.stakeholders) &&
    Array.isArray(value.snapshots)
  );
}

async function ensureDirectory(path, label) {
  let info;
  try {
    info = await stat(path);
  } catch (error) {
    if (error && error.code === 'ENOENT') return false;
    throw error;
  }
  if (!info.isDirectory()) throw new Error(`${label}不是目录：${path}`);
  return true;
}

/** Read the workspace index and every project folder. Missing roots are not an error. */
async function scanRoot(root) {
  const rootExists = await ensureDirectory(root, '项目存储路径');
  if (!rootExists) {
    return {
      rootExists: false,
      indexExists: false,
      index: null,
      entries: [],
      allEntryNames: new Set(),
      warnings: [],
    };
  }

  const warnings = [];
  let indexExists = false;
  let index = null;
  const indexPath = join(root, WORKSPACE_FILE);
  let indexLstat = null;
  try {
    indexLstat = await lstat(indexPath);
  } catch (error) {
    if (!error || error.code !== 'ENOENT') warnings.push('无法检查 workspace.json，已按项目文件夹恢复顺序');
  }
  if (indexLstat !== null) {
    indexExists = true;
    if (indexLstat.isSymbolicLink() || !indexLstat.isFile()) {
      warnings.push('workspace.json 不是普通文件，已按项目文件夹恢复顺序');
    } else {
      try {
        const parsed = JSON.parse(await readFile(indexPath, 'utf8'));
        if (isRecord(parsed) && parsed.format === WORKSPACE_FORMAT) index = parsed;
        else warnings.push('workspace.json 格式不受支持，已按项目文件夹恢复顺序');
      } catch {
        warnings.push('workspace.json 无法解析，已按项目文件夹恢复顺序');
      }
    }
  }

  const rootEntries = await readdir(root, { withFileTypes: true });
  const allEntryNames = new Set(rootEntries.map((entry) => entry.name.toLowerCase()));
  const entries = [];
  const seenIds = new Set();
  const directories = rootEntries
    .filter((entry) => entry.isDirectory())
    .sort((a, b) => a.name.localeCompare(b.name, 'zh-Hans-CN'));

  for (const directory of directories) {
    if (directory.name.startsWith('.') || directory.name.startsWith('_')) continue;
    const folderPath = join(root, directory.name);
    const projectPath = join(folderPath, PROJECT_FILE);
    let info;
    try {
      info = await lstat(projectPath);
    } catch (error) {
      if (error && error.code === 'ENOENT') continue;
      warnings.push(`无法检查项目文件夹「${directory.name}」，已跳过`);
      continue;
    }
    if (info.isSymbolicLink() || !info.isFile()) {
      warnings.push(`项目文件夹「${directory.name}」的 project.json 不是普通文件，已跳过`);
      continue;
    }
    let parsed;
    try {
      parsed = JSON.parse(await readFile(projectPath, 'utf8'));
    } catch {
      warnings.push(`项目文件夹「${directory.name}」的 project.json 无法解析，已跳过`);
      continue;
    }
    if (!looksLikeProject(parsed)) {
      warnings.push(`项目文件夹「${directory.name}」的 project.json 结构不完整，已跳过`);
      continue;
    }
    if (seenIds.has(parsed.id)) {
      warnings.push(`发现重复的项目 id「${parsed.id}」，已跳过文件夹「${directory.name}」`);
      continue;
    }
    seenIds.add(parsed.id);
    entries.push({ folder: directory.name, project: parsed });
  }

  return { rootExists: true, indexExists, index, entries, allEntryNames, warnings };
}

function orderEntries(entries, index) {
  const ordered = [];
  const usedIds = new Set();
  const byId = new Map(entries.map((entry) => [entry.project.id, entry]));
  const order = Array.isArray(index?.projectOrder) ? index.projectOrder : [];
  for (const id of order) {
    if (typeof id !== 'string' || usedIds.has(id)) continue;
    const entry = byId.get(id);
    if (entry) {
      ordered.push(entry);
      usedIds.add(id);
    }
  }
  const rest = entries
    .filter((entry) => !usedIds.has(entry.project.id))
    .sort((a, b) => a.folder.localeCompare(b.folder, 'zh-Hans-CN'));
  return [...ordered, ...rest];
}

function computeWorkspaceRevision(index, entries) {
  const hash = createHash('sha256');
  hash.update(JSON.stringify(index ?? null));
  const sorted = [...entries].sort((a, b) => a.folder.localeCompare(b.folder));
  for (const entry of sorted) {
    hash.update('\0');
    hash.update(entry.folder);
    hash.update('\0');
    hash.update(JSON.stringify(entry.project));
  }
  return hash.digest('hex').slice(0, 16);
}

/** Load the workspace from disk. Returns initialized=false when nothing has been stored yet. */
export async function readWorkspace(root) {
  const scan = await scanRoot(root);
  if (!scan.rootExists) {
    return {
      initialized: false,
      workspace: null,
      revision: null,
      storage: { root, folders: {}, warnings: [] },
    };
  }

  const ordered = orderEntries(scan.entries, scan.index);
  const folders = Object.fromEntries(ordered.map((entry) => [entry.project.id, entry.folder]));
  const ids = new Set(ordered.map((entry) => entry.project.id));
  let activeProjectId = null;
  if (typeof scan.index?.activeProjectId === 'string' && ids.has(scan.index.activeProjectId)) {
    activeProjectId = scan.index.activeProjectId;
  } else if (ordered.length > 0) {
    activeProjectId = ordered[0].project.id;
  }
  const initialized = scan.indexExists || ordered.length > 0;
  return {
    initialized,
    workspace: initialized
      ? {
          version: 1,
          projects: ordered.map((entry) => entry.project),
          activeProjectId,
        }
      : null,
    revision: initialized ? computeWorkspaceRevision(scan.index, ordered) : null,
    storage: { root, folders, warnings: scan.warnings },
  };
}

function validateIncomingWorkspace(data) {
  if (!isRecord(data)) throw new Error('工作区数据格式不正确');
  if (!Array.isArray(data.projects)) throw new Error('工作区缺少项目列表');
  const ids = new Set();
  const projects = data.projects.map((project, index) => {
    if (!isRecord(project)) throw new Error(`第 ${index + 1} 个项目格式不正确`);
    if (!isValidProjectId(project.id)) {
      throw new Error(`第 ${index + 1} 个项目的 id 格式不正确：仅支持字母、数字、点、下划线和连字符，最长 64 个字符`);
    }
    if (typeof project.name !== 'string') throw new Error(`第 ${index + 1} 个项目缺少名称`);
    if (ids.has(project.id)) throw new Error(`项目 id「${project.id}」重复`);
    ids.add(project.id);
    return project;
  });
  const activeProjectId =
    typeof data.activeProjectId === 'string' && ids.has(data.activeProjectId)
      ? data.activeProjectId
      : (projects[0]?.id ?? null);
  return { version: 1, projects, activeProjectId };
}

async function pathExists(path) {
  try {
    await lstat(path);
    return true;
  } catch (error) {
    if (error && error.code === 'ENOENT') return false;
    throw error;
  }
}

async function archiveFolder(root, folderName) {
  resolveProjectFolder(root, folderName);
  const archiveRoot = join(root, ARCHIVE_DIR);
  await mkdir(archiveRoot, { recursive: true });
  const archiveInfo = await lstat(archiveRoot).catch(() => null);
  if (archiveInfo === null || archiveInfo.isSymbolicLink() || !archiveInfo.isDirectory()) {
    throw new Error('归档目录不可用或不是普通目录');
  }
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const base = truncateUtf8(`${stamp}-${folderName}`, MAX_ARCHIVE_BYTES) || stamp;
  let targetName = base;
  let index = 2;
  while (await pathExists(join(archiveRoot, targetName))) {
    targetName = `${base}-${index}`;
    index += 1;
  }
  await rename(join(root, folderName), join(archiveRoot, targetName));
  return targetName;
}

/**
 * Persist a complete workspace snapshot.
 *
 * @param {string} root absolute projects root
 * @param {{ data: unknown, removedProjectIds?: unknown }} input
 */
export async function writeWorkspace(root, input) {
  const data = validateIncomingWorkspace(input?.data);
  const replaceAll = input?.replaceAll === true;
  const removed = new Set(
    Array.isArray(input?.removedProjectIds)
      ? input.removedProjectIds.filter((id) => typeof id === 'string' && id !== '')
      : [],
  );

  await mkdir(root, { recursive: true });
  const scan = await scanRoot(root);
  const force = input?.force === true;
  if (input?.expectedRevision !== undefined && !force) {
    const currentInitialized = scan.indexExists || scan.entries.length > 0;
    const currentRevision = currentInitialized
      ? computeWorkspaceRevision(scan.index, orderEntries(scan.entries, scan.index))
      : null;
    if (currentRevision !== input.expectedRevision) {
      const conflict = codedError(
        'REVISION_CONFLICT',
        '项目文件夹已在其他窗口或外部被修改，请先重新加载或选择覆盖保存',
      );
      conflict.currentRevision = currentRevision;
      throw conflict;
    }
  }
  const folders = {};
  const warnings = [...scan.warnings];
  const existingById = new Map(scan.entries.map((entry) => [entry.project.id, entry]));
  const incomingIds = new Set(data.projects.map((project) => project.id));
  const archivedFolders = [];
  const writtenEntries = [];

  // Archive before choosing names for new folders. Import/reset replaces the whole
  // workspace, so replaceAll archives every existing project folder (even when an
  // incoming project reuses the same id) instead of overwriting it in place.
  for (const entry of scan.entries) {
    if (!replaceAll && (incomingIds.has(entry.project.id) || !removed.has(entry.project.id))) continue;
    archivedFolders.push(await archiveFolder(root, entry.folder));
    scan.allEntryNames.delete(entry.folder.toLowerCase());
    existingById.delete(entry.project.id);
  }

  const usedNames = new Set(scan.allEntryNames);
  for (const project of data.projects) {
    const existing = existingById.get(project.id);
    if (existing) usedNames.add(existing.folder.toLowerCase());
  }

  for (const project of data.projects) {
    const existing = existingById.get(project.id);
    let folder = existing?.folder;
    if (!folder) {
      const base = projectFolderBaseName(project);
      folder = uniqueFolderName(base, project.id, usedNames);
      usedNames.add(folder.toLowerCase());
    }
    const folderPath = resolveProjectFolder(root, folder);
    await mkdir(folderPath, { recursive: true });
    // Do not follow a symlink that may have appeared at the generated target.
    const info = await lstat(folderPath);
    if (!info.isDirectory() || info.isSymbolicLink()) {
      throw new Error(`项目文件夹不可用：${folder}`);
    }
    await atomicWriteJson(join(folderPath, PROJECT_FILE), project);
    folders[project.id] = folder;
    writtenEntries.push({ folder, project });
  }

  const updatedAt = new Date().toISOString();
  const nextIndex = {
    format: WORKSPACE_FORMAT,
    updatedAt,
    activeProjectId: data.activeProjectId,
    projectOrder: data.projects.map((project) => project.id),
  };
  await atomicWriteJson(join(root, WORKSPACE_FILE), nextIndex);
  const revision = computeWorkspaceRevision(nextIndex, writtenEntries);

  return {
    ok: true,
    revision,
    storage: { root, folders, warnings },
    archivedFolders,
    updatedAt,
  };
}
