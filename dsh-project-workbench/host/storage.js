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
import { lstat, mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, parse, resolve } from 'node:path';

export const WORKSPACE_FILE = 'workspace.json';
export const PROJECT_FILE = 'project.json';
export const ARCHIVE_DIR = '_archive';
export const WORKSPACE_FORMAT = 1;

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

/** Whether a project id is safe to embed in a folder name and usable in a URL path. */
export function isValidProjectId(value) {
  return typeof value === 'string' && PROJECT_ID_PATTERN.test(value);
}

/** Only ASCII id fragments ever enter generated folder names. */
function safeIdFragment(value) {
  const text = String(value ?? '')
    .replace(/[^A-Za-z0-9_-]/g, '')
    .replace(/^[^A-Za-z0-9]+/, '');
  return text.slice(-8) || 'project';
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

/** Load the workspace from disk. Returns initialized=false when nothing has been stored yet. */
export async function readWorkspace(root) {
  const scan = await scanRoot(root);
  if (!scan.rootExists) {
    return {
      initialized: false,
      workspace: null,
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
  const folders = {};
  const warnings = [...scan.warnings];
  const existingById = new Map(scan.entries.map((entry) => [entry.project.id, entry]));
  const incomingIds = new Set(data.projects.map((project) => project.id));
  const archivedFolders = [];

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
  }

  const updatedAt = new Date().toISOString();
  await atomicWriteJson(join(root, WORKSPACE_FILE), {
    format: WORKSPACE_FORMAT,
    updatedAt,
    activeProjectId: data.activeProjectId,
    projectOrder: data.projects.map((project) => project.id),
  });

  return {
    ok: true,
    storage: { root, folders, warnings },
    archivedFolders,
    updatedAt,
  };
}
