import {
  CADENCE_LABELS,
  DOCUMENT_STATUS_LABELS,
  DOCUMENT_TYPE_LABELS,
  MILESTONE_STATUS_LABELS,
  PROJECT_COLORS,
  PROJECT_STATUS_LABELS,
  RISK_CATEGORY_LABELS,
  RISK_STATUS_LABELS,
  RISK_STRATEGY_LABELS,
  STAKEHOLDER_STANCE_LABELS,
  STAKEHOLDER_TYPE_LABELS,
  TODO_PRIORITY_LABELS,
} from '../constants';
import type {
  CommunicationCadence,
  DocumentAttachment,
  DocumentStatus,
  DocumentType,
  Milestone,
  MilestoneStatus,
  Project,
  ProjectDocument,
  ProjectStatus,
  Risk,
  RiskCategory,
  RiskStatus,
  RiskStrategy,
  Stakeholder,
  StakeholderStance,
  StakeholderType,
  TodoItem,
  TodoPriority,
  WorkspaceData,
} from '../types';
import { clamp } from './format';
import { normalizeMilestone, normalizeMilestoneTree } from './project';

function fail(message: string): never {
  throw new Error(message);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function uniqueIds<T extends { id: string }>(items: T[], path: string, label: string): void {
  const seen = new Set<string>();
  for (const item of items) {
    if (seen.has(item.id)) fail(`${path}的${label} id「${item.id}」重复`);
    seen.add(item.id);
  }
}

function recordAt(value: unknown, path: string): Record<string, unknown> {
  if (!isRecord(value)) fail(`${path} 的格式不正确`);
  return value;
}

function stringAt(value: unknown, path: string, fallback?: string): string {
  if (typeof value === 'string') return value;
  if (fallback !== undefined) return fallback;
  return fail(`${path} 缺少文本内容`);
}

function numberAt(value: unknown, path: string): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  return fail(`${path} 应为数字`);
}

/** Accept only empty or absolute http(s) links; imported documents never become executable link targets. */
function httpUrlAt(value: unknown, path: string): string {
  const text = stringAt(value, path, '').trim();
  if (!text) return '';
  try {
    const parsed = new URL(text);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') return text;
  } catch {
    // Fall through to the readable validation error.
  }
  return fail(`${path} 需为空，或以 http:// 或 https:// 开头`);
}

/** Validate an optional calendar date: missing, null and empty values mean "not recorded". */
function optionalDateAt(value: unknown, path: string): string | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  return dateAt(value, path);
}

/** Validate a calendar date in YYYY-MM-DD form, rejecting rolled-over dates such as 2026-02-31. */
function dateAt(value: unknown, path: string): string {
  const text = stringAt(value, path);
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!match) return fail(`${path} 应为 YYYY-MM-DD 格式的日期`);
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    fail(`${path} 不是有效的日历日期`);
  }
  return text;
}

function oneOfAt<T extends string>(value: unknown, options: Record<T, string>, path: string): T {
  if (typeof value === 'string' && value in options) return value as T;
  return fail(`${path} 的取值不在允许范围内`);
}

function arrayAt(value: unknown, path: string): unknown[] {
  if (!Array.isArray(value)) fail(`${path} 应为列表`);
  return value;
}

function validateMilestoneHierarchy(milestones: Milestone[], path: string): void {
  const byId = new Map(milestones.map((milestone) => [milestone.id, milestone]));
  for (const milestone of milestones) {
    if (!milestone.parentId) continue;
    if (milestone.parentId === milestone.id) {
      fail(`${path}的节点「${milestone.title}」不能把自己设为上级节点`);
    }
    if (!byId.has(milestone.parentId)) {
      fail(`${path}的节点「${milestone.title}」的上级节点不存在`);
    }
    const seen = new Set<string>([milestone.id]);
    let current: string | undefined = milestone.parentId;
    while (current) {
      if (seen.has(current)) {
        fail(`${path}的节点「${milestone.title}」的上下级关系形成了循环`);
      }
      seen.add(current);
      current = byId.get(current)?.parentId;
    }
  }
}

function parseProject(raw: unknown, index: number): Project {
  const path = `第 ${index + 1} 个项目`;
  const record = recordAt(raw, path);
  const milestones = arrayAt(record.milestones, `${path}的节点`).map((item, itemIndex) =>
    parseMilestone(item, `${path}的第 ${itemIndex + 1} 个节点`),
  );
  const risks = arrayAt(record.risks, `${path}的风险`).map((item, itemIndex) =>
    parseRisk(item, `${path}的第 ${itemIndex + 1} 项风险`),
  );
  const documents = arrayAt(record.documents, `${path}的文档`).map((item, itemIndex) =>
    parseDocument(item, `${path}的第 ${itemIndex + 1} 份文档`),
  );
  const stakeholders = arrayAt(record.stakeholders, `${path}的周边关系`).map((item, itemIndex) =>
    parseStakeholder(item, `${path}的第 ${itemIndex + 1} 条周边关系`),
  );
  // Existing workspaces saved before todos support omit `todos`; default cleanly to [].
  const todos =
    record.todos === undefined || record.todos === null
      ? []
      : arrayAt(record.todos, `${path}的待办`).map((item, itemIndex) =>
          parseTodo(item, `${path}的第 ${itemIndex + 1} 条待办`),
        );
  uniqueIds(milestones, path, '节点');
  validateMilestoneHierarchy(milestones, path);
  const normalizedMilestones = normalizeMilestoneTree(milestones);
  uniqueIds(risks, path, '风险');
  uniqueIds(documents, path, '文档');
  uniqueIds(stakeholders, path, '周边关系');
  uniqueIds(todos, path, '待办');

  const snapshotByDate = new Map<string, number>();
  for (const [itemIndex, item] of arrayAt(record.snapshots, `${path}的进度记录`).entries()) {
    const entry = recordAt(item, `${path}的第 ${itemIndex + 1} 条进度记录`);
    const date = dateAt(entry.date, `${path}的进度记录日期`);
    snapshotByDate.set(date, clamp(numberAt(entry.percent, `${path}的进度记录百分比`), 0, 100));
  }
  const snapshots = Array.from(snapshotByDate, ([date, percent]) => ({ date, percent })).sort((a, b) =>
    a.date.localeCompare(b.date),
  );

  const startDate = dateAt(record.startDate, `${path}的开始日期`);
  const endDate = dateAt(record.endDate, `${path}的结束日期`);
  if (endDate < startDate) fail(`${path}的结束日期不能早于开始日期`);

  return {
    id: stringAt(record.id, `${path}的 id`),
    name: stringAt(record.name, `${path}的名称`),
    code: stringAt(record.code, `${path}的编号`),
    description: stringAt(record.description, `${path}的描述`, ''),
    owner: stringAt(record.owner, `${path}的负责人`),
    status: oneOfAt<ProjectStatus>(record.status, PROJECT_STATUS_LABELS, `${path}的状态`),
    startDate,
    endDate,
    color: typeof record.color === 'string' && (PROJECT_COLORS as readonly string[]).includes(record.color)
      ? record.color
      : 'brand',
    milestones: normalizedMilestones,
    risks,
    documents,
    stakeholders,
    todos,
    snapshots,
    createdAt: stringAt(record.createdAt, `${path}的创建时间`, new Date().toISOString()),
    updatedAt: stringAt(record.updatedAt, `${path}的更新时间`, new Date().toISOString()),
  };
}

function parseMilestone(raw: unknown, path: string): Milestone {
  const record = recordAt(raw, path);
  const status = oneOfAt<MilestoneStatus>(record.status, MILESTONE_STATUS_LABELS, `${path}的状态`);
  const progress = clamp(numberAt(record.progress, `${path}的进度`), 0, 100);
  const normalized = normalizeMilestone(status, progress);
  const dueDate = dateAt(record.dueDate, `${path}的截止日期`);
  const startDate = optionalDateAt(record.startDate, `${path}的开始日期`);
  if (startDate && startDate > dueDate) fail(`${path}的开始日期不能晚于截止日期`);
  let parentId: string | undefined;
  if (record.parentId !== undefined && record.parentId !== null && record.parentId !== '') {
    if (typeof record.parentId !== 'string') fail(`${path}的上级节点 id 应为文本`);
    const trimmedParent = record.parentId.trim();
    if (trimmedParent) parentId = trimmedParent;
  }
  return {
    id: stringAt(record.id, `${path}的 id`),
    title: stringAt(record.title, `${path}的名称`),
    description: stringAt(record.description, `${path}的描述`, ''),
    owner: stringAt(record.owner, `${path}的负责人`),
    ...(parentId ? { parentId } : {}),
    ...(startDate ? { startDate } : {}),
    dueDate,
    status: normalized.status,
    progress: normalized.progress,
    weight: clamp(Math.round(numberAt(record.weight, `${path}的权重`)), 1, 5),
    category: stringAt(record.category, `${path}的分类`, '其他'),
    updatedAt: stringAt(record.updatedAt, `${path}的更新时间`, new Date().toISOString()),
  };
}

function parseRisk(raw: unknown, path: string): Risk {
  const record = recordAt(raw, path);
  const milestoneId =
    typeof record.milestoneId === 'string' && record.milestoneId.trim() ? record.milestoneId : undefined;
  return {
    id: stringAt(record.id, `${path}的 id`),
    title: stringAt(record.title, `${path}的名称`),
    description: stringAt(record.description, `${path}的描述`, ''),
    category: oneOfAt<RiskCategory>(record.category, RISK_CATEGORY_LABELS, `${path}的类别`),
    probability: clamp(Math.round(numberAt(record.probability, `${path}的发生概率`)), 1, 5),
    impact: clamp(Math.round(numberAt(record.impact, `${path}的影响程度`)), 1, 5),
    status: oneOfAt<RiskStatus>(record.status, RISK_STATUS_LABELS, `${path}的状态`),
    strategy: oneOfAt<RiskStrategy>(record.strategy, RISK_STRATEGY_LABELS, `${path}的应对策略`),
    owner: stringAt(record.owner, `${path}的负责人`),
    dueDate: dateAt(record.dueDate, `${path}的跟踪截止日期`),
    response: stringAt(record.response, `${path}的应对措施`, ''),
    milestoneId,
    createdAt: stringAt(record.createdAt, `${path}的创建日期`, new Date().toISOString().slice(0, 10)),
    updatedAt: stringAt(record.updatedAt, `${path}的更新日期`, new Date().toISOString().slice(0, 10)),
  };
}

/** Attachment names are generated by the Host and live inside the project's documents/ directory. */
const STORED_DOCUMENT_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

function attachmentAt(value: unknown, path: string): DocumentAttachment | undefined {
  if (value === undefined || value === null) return undefined;
  const record = recordAt(value, path);
  const fileName = stringAt(record.fileName, `${path}的文件名`).trim();
  if (!fileName) fail(`${path}的文件名不能为空`);
  const storedName = stringAt(record.storedName, `${path}的存储文件名`);
  if (!STORED_DOCUMENT_NAME_PATTERN.test(storedName)) {
    fail(`${path}的存储文件名格式不正确`);
  }
  const mimeType = stringAt(record.mimeType, `${path}的文件类型`).trim();
  if (!mimeType) fail(`${path}的文件类型不能为空`);
  const size = numberAt(record.size, `${path}的文件大小`);
  if (size < 0) fail(`${path}的文件大小不能为负数`);
  const uploadedAt = stringAt(record.uploadedAt, `${path}的上传时间`);
  if (Number.isNaN(Date.parse(uploadedAt))) fail(`${path}的上传时间格式不正确`);
  return { fileName, storedName, mimeType, size: Math.round(size), uploadedAt };
}

function parseDocument(raw: unknown, path: string): ProjectDocument {
  const record = recordAt(raw, path);
  const attachment = attachmentAt(record.attachment, `${path}的附件`);
  return {
    id: stringAt(record.id, `${path}的 id`),
    title: stringAt(record.title, `${path}的名称`),
    description: stringAt(record.description, `${path}的描述`, ''),
    type: oneOfAt<DocumentType>(record.type, DOCUMENT_TYPE_LABELS, `${path}的类型`),
    status: oneOfAt<DocumentStatus>(record.status, DOCUMENT_STATUS_LABELS, `${path}的状态`),
    version: stringAt(record.version, `${path}的版本`, 'v1.0'),
    owner: stringAt(record.owner, `${path}的负责人`),
    updatedAt: dateAt(record.updatedAt, `${path}的更新日期`),
    url: httpUrlAt(record.url, `${path}的链接`),
    tags: Array.from(
      new Set(
        arrayAt(record.tags, `${path}的标签`)
          .filter((tag): tag is string => typeof tag === 'string')
          .map((tag) => tag.trim())
          .filter(Boolean),
      ),
    ).slice(0, 8),
    ...(attachment ? { attachment } : {}),
  };
}

function parseStakeholder(raw: unknown, path: string): Stakeholder {
  const record = recordAt(raw, path);
  return {
    id: stringAt(record.id, `${path}的 id`),
    name: stringAt(record.name, `${path}的姓名或名称`),
    organization: stringAt(record.organization, `${path}的所属组织`, ''),
    role: stringAt(record.role, `${path}的角色`, ''),
    type: oneOfAt<StakeholderType>(record.type, STAKEHOLDER_TYPE_LABELS, `${path}的关系类型`),
    influence: clamp(Math.round(numberAt(record.influence, `${path}的影响力`)), 1, 5),
    interest: clamp(Math.round(numberAt(record.interest, `${path}的关注度`)), 1, 5),
    stance: oneOfAt<StakeholderStance>(record.stance, STAKEHOLDER_STANCE_LABELS, `${path}的立场`),
    contact: stringAt(record.contact, `${path}的联系方式`, ''),
    cadence: oneOfAt<CommunicationCadence>(record.cadence, CADENCE_LABELS, `${path}的沟通节奏`),
    strategy: stringAt(record.strategy, `${path}的沟通策略`, ''),
    notes: stringAt(record.notes, `${path}的备注`, ''),
    updatedAt: stringAt(record.updatedAt, `${path}的更新日期`, new Date().toISOString().slice(0, 10)),
  };
}

function parseTodo(raw: unknown, path: string): TodoItem {
  const record = recordAt(raw, path);
  const title = stringAt(record.title, `${path}的标题`).trim();
  if (!title) fail(`${path}的标题不能为空`);
  if (typeof record.completed !== 'boolean') fail(`${path}的完成状态格式不正确`);
  const dueDate = optionalDateAt(record.dueDate, `${path}的截止日期`);
  const milestoneId =
    typeof record.milestoneId === 'string' && record.milestoneId.trim()
      ? record.milestoneId.trim()
      : undefined;
  const note = stringAt(record.note, `${path}的备注`, '').trim();
  const fallbackIso = new Date().toISOString();
  const completedAt =
    typeof record.completedAt === 'string' && !Number.isNaN(Date.parse(record.completedAt))
      ? record.completedAt
      : undefined;
  return {
    id: stringAt(record.id, `${path}的 id`),
    title,
    completed: record.completed,
    priority: oneOfAt<TodoPriority>(record.priority, TODO_PRIORITY_LABELS, `${path}的优先级`),
    owner: stringAt(record.owner, `${path}的负责人`, '').trim(),
    ...(dueDate ? { dueDate } : {}),
    ...(milestoneId ? { milestoneId } : {}),
    ...(note ? { note } : {}),
    createdAt: stringAt(record.createdAt, `${path}的创建时间`, fallbackIso),
    updatedAt: stringAt(record.updatedAt, `${path}的更新时间`, fallbackIso),
    ...(completedAt ? { completedAt } : {}),
  };
}

/** Project ids become folder-name fallbacks and URL-safe storage keys; keep them path-safe. */
const PROJECT_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

/** Validate and normalise arbitrary JSON into workspace data. Throws a readable Chinese error. */
export function parseWorkspace(value: unknown): WorkspaceData {
  const record = recordAt(value, '工作区数据');
  if (record.version !== undefined && record.version !== 1) {
    fail('仅支持导入 version 为 1 的项目工作台导出文件');
  }
  const projects = arrayAt(record.projects, '项目列表').map((item, index) => parseProject(item, index));
  const ids = new Set<string>();
  for (const project of projects) {
    if (!PROJECT_ID_PATTERN.test(project.id)) {
      fail(`项目 id「${project.id}」格式不正确：仅支持字母、数字、点、下划线和连字符，最长 64 个字符`);
    }
    if (ids.has(project.id)) fail(`项目 id「${project.id}」重复`);
    ids.add(project.id);
  }
  const activeId =
    typeof record.activeProjectId === 'string' && ids.has(record.activeProjectId)
      ? record.activeProjectId
      : (projects[0]?.id ?? null);

  return { version: 1, projects, activeProjectId: activeId };
}

export function safeParseWorkspace(raw: string): WorkspaceData | null {
  try {
    return parseWorkspace(JSON.parse(raw));
  } catch {
    return null;
  }
}
