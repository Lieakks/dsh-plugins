import { RISK_LEVEL_ORDER } from '../constants';
import type {
  Milestone,
  MilestoneInput,
  MilestoneStatus,
  Project,
  ProgressSnapshot,
  Risk,
  RiskLevel,
  TodoItem,
  TodoPriority,
} from '../types';
import { addDays, clamp, daysBetween, formatMonthDay, todayISO } from './format';
import {
  canAssignParent,
  descendantIds,
  flattenMilestoneTree,
  groupMilestonesByParent,
  leafMilestones,
  rootMilestones,
} from './hierarchy';

export function riskLevelForScore(score: number): RiskLevel {
  if (score >= 15) return 'critical';
  if (score >= 10) return 'high';
  if (score >= 5) return 'medium';
  return 'low';
}

export function riskScore(risk: Pick<Risk, 'probability' | 'impact'>): number {
  return risk.probability * risk.impact;
}

export function riskLevel(risk: Pick<Risk, 'probability' | 'impact'>): RiskLevel {
  return riskLevelForScore(riskScore(risk));
}

export function activeRisks(project: Project): Risk[] {
  return project.risks.filter((risk) => risk.status !== 'closed');
}

export function risksByLevel(risks: Risk[], level: RiskLevel): Risk[] {
  return risks.filter((risk) => riskLevel(risk) === level);
}

export function sortedActiveRisks(project: Project): Risk[] {
  return [...activeRisks(project)].sort((a, b) => {
    const byScore = riskScore(b) - riskScore(a);
    if (byScore !== 0) return byScore;
    return (a.dueDate || '9999').localeCompare(b.dueDate || '9999');
  });
}

/** Weighted average of a set of node progress values, rounded to a whole percent. */
function weightedAverage(nodes: Array<Pick<Milestone, 'progress' | 'weight'>>): number {
  if (nodes.length === 0) return 0;
  const totalWeight = nodes.reduce((sum, node) => sum + Math.max(node.weight, 0.01), 0);
  const weighted = nodes.reduce(
    (sum, node) => sum + clamp(node.progress, 0, 100) * Math.max(node.weight, 0.01),
    0,
  );
  return Math.round(weighted / totalWeight);
}

function derivedParentStatus(children: Milestone[]): MilestoneStatus {
  if (children.every((child) => child.status === 'completed')) return 'completed';
  if (children.some((child) => child.status === 'delayed')) return 'delayed';
  if (children.every((child) => child.status === 'not_started')) return 'not_started';
  return 'in_progress';
}

/**
 * Recompute every node's coherent state, rolling child progress and status up into
 * any node that has children. Parent weights scale their child group at the next
 * level up, so project progress only counts top-level nodes and never double-counts
 * a parent and its children. Flat projects are unchanged.
 */
export function normalizeMilestoneTree(milestones: Milestone[]): Milestone[] {
  const { byId, childrenByParent } = groupMilestonesByParent(milestones);
  const resolved = new Map<string, Milestone>();
  const visiting = new Set<string>();

  function resolve(milestone: Milestone): Milestone {
    const cached = resolved.get(milestone.id);
    if (cached) return cached;
    if (visiting.has(milestone.id)) {
      // Defensive fallback for malformed cyclic data; validated workspaces never hit this.
      const leaf = { ...milestone, ...normalizeMilestone(milestone.status, milestone.progress) };
      resolved.set(milestone.id, leaf);
      return leaf;
    }
    visiting.add(milestone.id);
    const children = (childrenByParent.get(milestone.id) ?? [])
      .filter((child) => child.id !== milestone.id)
      .map(resolve);
    let next: Milestone;
    if (children.length === 0) {
      next = { ...milestone, ...normalizeMilestone(milestone.status, milestone.progress) };
    } else {
      const progress = weightedAverage(children);
      next = { ...milestone, progress, status: derivedParentStatus(children) };
    }
    visiting.delete(milestone.id);
    resolved.set(milestone.id, next);
    return next;
  }

  // Resolve through children first for every node, even when the caller asks for a child.
  return milestones.map((milestone) => resolve(byId.get(milestone.id) ?? milestone));
}

/**
 * Weight-normalised project progress. Only top-level nodes carry weight here;
 * a parent node's progress is the weighted roll-up of its children, so a parent
 * and its children are never counted twice. A flat project keeps its old result.
 */
export function computeProgress(milestones: Milestone[]): number {
  if (milestones.length === 0) return 0;
  const normalized = normalizeMilestoneTree(milestones);
  const roots = rootMilestones(normalized);
  return weightedAverage(roots.length > 0 ? roots : normalized);
}

/** Linear schedule baseline from project start to project end. */
export function plannedProgress(project: Project, reference = todayISO()): number {
  const totalDays = daysBetween(project.startDate, project.endDate);
  if (totalDays <= 0) return reference >= project.endDate ? 100 : 0;
  const elapsed = daysBetween(project.startDate, reference);
  return Math.round(clamp(elapsed / totalDays, 0, 1) * 100);
}

export function progressGap(project: Project, reference = todayISO()): number {
  return computeProgress(project.milestones) - plannedProgress(project, reference);
}

export interface MilestoneAttention {
  overdue: boolean;
  overdueDays: number;
}

export function milestoneAttention(milestone: Milestone, reference = todayISO()): MilestoneAttention {
  if (milestone.status === 'completed') return { overdue: false, overdueDays: 0 };
  const days = daysBetween(milestone.dueDate, reference);
  if (days > 0) return { overdue: true, overdueDays: days };
  return { overdue: false, overdueDays: 0 };
}

export function overdueMilestones(project: Project, reference = todayISO()): Milestone[] {
  return project.milestones.filter((milestone) => milestoneAttention(milestone, reference).overdue);
}

/** Keep status and progress coherent when either one is edited. */
export function normalizeMilestone(status: MilestoneStatus, progress: number): Pick<Milestone, 'status' | 'progress'> {
  const safeProgress = Math.round(clamp(progress, 0, 100));
  // A fully complete milestone is never "delayed", and an unfinished one is never "completed".
  if (status === 'completed' || safeProgress >= 100) return { status: 'completed', progress: 100 };
  if (status === 'not_started') return { status: 'not_started', progress: 0 };
  return { status, progress: safeProgress };
}

/** When a progress slider moves, infer the natural milestone status. */
export function statusForProgress(previous: MilestoneStatus, progress: number): MilestoneStatus {
  const safeProgress = Math.round(clamp(progress, 0, 100));
  if (safeProgress >= 100) return 'completed';
  if (safeProgress <= 0) return previous === 'delayed' ? 'delayed' : 'not_started';
  if (previous === 'completed' || previous === 'not_started') return 'in_progress';
  return previous;
}

export type HealthKey = 'healthy' | 'watch' | 'risk' | 'finished';

export interface ProjectHealth {
  key: HealthKey;
  label: string;
  summary: string;
}

export interface ProjectInsight {
  tone: 'danger' | 'warning' | 'info' | 'positive';
  text: string;
}

export function getProjectHealth(project: Project, reference = todayISO()): ProjectHealth {
  const progress = computeProgress(project.milestones);
  const planned = plannedProgress(project, reference);
  const gap = progress - planned;
  const overdue = overdueMilestones(project, reference);
  const risks = activeRisks(project);
  const highPlus = risks.filter((risk) => riskScore(risk) >= 10).length;
  const critical = risks.filter((risk) => riskScore(risk) >= 15).length;

  let pressure = 0;
  if (gap <= -5) pressure += 1;
  if (overdue.length > 0) pressure += 1;
  if (highPlus > 0) pressure += 1;
  if (critical > 0) pressure = Math.max(pressure, 3);

  if (project.status === 'completed') {
    return { key: 'finished', label: '已完成', summary: '项目已交付，可回顾全过程数据并沉淀复盘文档。' };
  }
  if (project.status === 'paused') {
    return { key: 'watch', label: '已暂停', summary: '项目当前处于暂停状态，恢复前请确认范围与资源安排。' };
  }
  if (pressure >= 3) {
    return {
      key: 'risk',
      label: '需重点关注',
      summary: buildHealthSummary(overdue.length, highPlus, gap),
    };
  }
  if (pressure >= 1) {
    return {
      key: 'watch',
      label: '需关注',
      summary: buildHealthSummary(overdue.length, highPlus, gap),
    };
  }
  return {
    key: 'healthy',
    label: project.status === 'planning' ? '筹备顺利' : '推进稳健',
    summary: '节点节奏与计划基本一致，暂未识别需要立即处置的风险。',
  };
}

function buildHealthSummary(overdueCount: number, highRiskCount: number, gap: number): string {
  const parts: string[] = [];
  if (gap < 0) parts.push(`实际进度较基线落后 ${Math.abs(gap)} 个百分点`);
  if (gap > 0) parts.push(`实际进度较基线领先 ${gap} 个百分点`);
  if (overdueCount > 0) parts.push(`${overdueCount} 个节点已逾期`);
  if (highRiskCount > 0) parts.push(`${highRiskCount} 项高等级风险尚未关闭`);
  return parts.length > 0 ? `${parts.join('，')}。` : '项目基本按计划推进，请继续保持节奏。';
}

export function getProjectInsights(project: Project, reference = todayISO()): ProjectInsight[] {
  const insights: ProjectInsight[] = [];
  const progress = computeProgress(project.milestones);
  const gap = progress - plannedProgress(project, reference);
  const overdue = overdueMilestones(project, reference);
  const risks = activeRisks(project);
  const critical = risks.filter((risk) => riskScore(risk) >= 15);
  const high = risks.filter((risk) => {
    const score = riskScore(risk);
    return score >= 10 && score < 15;
  });

  if (overdue.length > 0) {
    const first = overdue[0];
    const extra = overdue.length > 1 ? `，另有 ${overdue.length - 1} 个节点逾期` : '';
    insights.push({
      tone: 'danger',
      text: `「${first.title}」已逾期 ${milestoneAttention(first, reference).overdueDays} 天${extra}`,
    });
  }
  if (critical.length > 0) {
    insights.push({
      tone: 'danger',
      text: `${critical.length} 项严重风险尚未关闭，建议优先组织专项应对`,
    });
  } else if (high.length > 0) {
    insights.push({
      tone: 'warning',
      text: `${high.length} 项高风险仍在跟踪，请确认应对措施与责任人`,
    });
  }
  if (gap < 0) {
    insights.push({ tone: 'warning', text: `实际进度较基线落后 ${Math.abs(gap)} 个百分点` });
  } else if (gap > 0) {
    insights.push({ tone: 'info', text: `实际进度较基线领先 ${gap} 个百分点` });
  }

  const forecast = forecastCompletion(project, reference);
  if (forecast) {
    if (forecast.daysDelta > 0) {
      insights.push({
        tone: 'warning',
        text: `按当前推进速度，预计较计划晚 ${forecast.daysDelta} 天（${formatMonthDay(forecast.date)}）完成`,
      });
    } else if (forecast.daysDelta < 0) {
      insights.push({
        tone: 'info',
        text: `按当前推进速度，预计较计划早 ${Math.abs(forecast.daysDelta)} 天（${formatMonthDay(forecast.date)}）完成`,
      });
    }
  }

  if (insights.length === 0) {
    insights.push({ tone: 'positive', text: '节点节奏与基线一致，暂未识别需要立即处置的风险' });
  }

  return insights;
}

export interface Forecast {
  date: string;
  daysDelta: number;
  ratePerDay: number;
}

/**
 * Forecast completion date from the historical average rate.
 * Returns null when there is not enough movement to project a date.
 */
export function forecastCompletion(project: Project, reference = todayISO()): Forecast | null {
  const progress = computeProgress(project.milestones);
  if (project.status === 'completed' || progress >= 100) return null;
  const snapshots = [...project.snapshots]
    .filter((snapshot) => snapshot.date)
    .sort((a, b) => a.date.localeCompare(b.date));
  if (snapshots.length < 2) return null;
  const first = snapshots[0];
  const last = snapshots[snapshots.length - 1];
  const span = daysBetween(first.date, last.date);
  const gained = last.percent - first.percent;
  if (span <= 0 || gained <= 0) return null;
  const ratePerDay = gained / span;
  const remaining = 100 - progress;
  if (remaining <= 0) return null;
  const daysNeeded = Math.max(1, Math.ceil(remaining / ratePerDay));
  const date = addDays(reference, daysNeeded);
  return {
    date,
    daysDelta: daysBetween(project.endDate, date),
    ratePerDay,
  };
}

/** Upsert today's snapshot, skipping redundant points. */
export function recordSnapshot(
  snapshots: ProgressSnapshot[],
  percent: number,
  date = todayISO(),
): ProgressSnapshot[] {
  const sorted = [...snapshots].sort((a, b) => a.date.localeCompare(b.date));
  const existingIndex = sorted.findIndex((snapshot) => snapshot.date === date);
  if (existingIndex >= 0) {
    const next = [...sorted];
    next[existingIndex] = { date, percent };
    return next;
  }
  const last = sorted[sorted.length - 1];
  if (last && last.percent === percent) return sorted;
  return [...sorted, { date, percent }].sort((a, b) => a.date.localeCompare(b.date));
}

export function sortMilestones(milestones: Milestone[]): Milestone[] {
  return [...milestones].sort((a, b) => a.dueDate.localeCompare(b.dueDate));
}

export interface MilestoneRange {
  milestone: Milestone;
  /** Resolved start date. Uses startDate when present, or a sequential fallback for older records. */
  startDate: string;
  depth: number;
  parentId?: string;
  ancestorIds: string[];
  hasChildren: boolean;
  childCount: number;
}

/**
 * Resolve each milestone's effective start date in tree order.
 *
 * Stored records from before Gantt support have no startDate. For those, start dates
 * fall back to the previous sibling's due date, then the parent's start date (or the
 * project start), so they become visually meaningful bars without rewriting user data.
 */
export function resolveMilestoneRanges(project: Project): MilestoneRange[] {
  const items = flattenMilestoneTree(project.milestones);
  const startById = new Map<string, string>();
  const previousSiblingDue = new Map<string | undefined, string>();
  const ranges: MilestoneRange[] = [];

  for (const item of items) {
    const { milestone } = item;
    const parentId = item.depth > 0 ? item.ancestorIds[item.ancestorIds.length - 1] : undefined;
    const explicit =
      milestone.startDate && milestone.startDate <= milestone.dueDate ? milestone.startDate : undefined;
    let fallback: string;
    if (parentId) {
      const previous = previousSiblingDue.get(parentId);
      const parentStart = startById.get(parentId) ?? project.startDate;
      const candidates = [previous, parentStart, project.startDate, milestone.dueDate].filter(
        (value): value is string => typeof value === 'string',
      );
      fallback = candidates.find((value) => value <= milestone.dueDate) ?? milestone.dueDate;
    } else {
      const previous = previousSiblingDue.get(undefined);
      fallback =
        previous && previous <= milestone.dueDate
          ? previous
          : project.startDate <= milestone.dueDate
            ? project.startDate
            : milestone.dueDate;
    }
    const startDate = explicit ?? fallback;
    startById.set(milestone.id, startDate);
    previousSiblingDue.set(parentId, milestone.dueDate);
    ranges.push({
      milestone,
      startDate,
      depth: item.depth,
      parentId,
      ancestorIds: item.ancestorIds,
      hasChildren: item.hasChildren,
      childCount: item.childCount,
    });
  }
  return ranges;
}

export interface NewMilestoneDates {
  startDate: string;
  dueDate: string;
}

/**
 * Default dates for a newly created node. The start date chains from the previous
 * node's end date: the latest sibling's due date for a child, the latest node's due
 * date for a top-level node. A first child starts at its parent's start, and a first
 * top-level node falls back to the project start or today. The user can always edit
 * both dates in the form.
 */
export function defaultNewMilestoneDates(
  project: Project,
  parentId?: string | null,
): NewMilestoneDates {
  const parent = parentId ? project.milestones.find((milestone) => milestone.id === parentId) : undefined;
  let startDate: string;

  if (parent) {
    const siblings = project.milestones.filter(
      (milestone) => milestone.id !== parent.id && milestone.parentId === parent.id,
    );
    const latestSiblingDue = siblings.reduce<string | undefined>(
      (latest, milestone) =>
        latest === undefined || milestone.dueDate > latest ? milestone.dueDate : latest,
      undefined,
    );
    if (latestSiblingDue !== undefined) {
      startDate = latestSiblingDue;
    } else {
      const resolvedParent = resolveMilestoneRanges(project).find(
        (range) => range.milestone.id === parent.id,
      );
      startDate = resolvedParent?.startDate ?? project.startDate;
    }
  } else {
    const latestDue = project.milestones.reduce<string | undefined>(
      (latest, milestone) =>
        latest === undefined || milestone.dueDate > latest ? milestone.dueDate : latest,
      undefined,
    );
    const today = todayISO();
    startDate = latestDue ?? (project.startDate > today ? project.startDate : today);
  }

  let dueDate = addDays(startDate, 14);
  if (parent && startDate < parent.dueDate && dueDate > parent.dueDate) dueDate = parent.dueDate;
  if (project.endDate >= startDate && dueDate > project.endDate) dueDate = project.endDate;
  if (dueDate < startDate) dueDate = startDate;
  return { startDate, dueDate };
}

/** Whether a milestone may use `parentId` without becoming its own ancestor. */
export function milestoneCanUseParent(
  milestones: Milestone[],
  milestoneId: string | undefined,
  parentId: string | undefined,
): boolean {
  return canAssignParent(milestones, milestoneId, parentId);
}

/** All ids removed when deleting a node, including its descendants. */
export function milestoneSubtreeIds(milestones: Milestone[], milestoneId: string): Set<string> {
  const ids = descendantIds(milestones, milestoneId);
  ids.add(milestoneId);
  return ids;
}

/**
 * Merge an edit into one milestone. An explicit `parentId: undefined` clears the
 * parent; an invalid parent assignment (self, descendant, or missing node) leaves
 * the existing relationship intact. Tree-level progress roll-up happens separately
 * through `normalizeMilestoneTree`.
 */
export function applyMilestonePatch(
  milestones: Milestone[],
  milestoneId: string,
  patch: Partial<MilestoneInput>,
  updatedAt = new Date().toISOString(),
): Milestone[] {
  const existing = milestones.find((milestone) => milestone.id === milestoneId);
  if (!existing) return milestones;
  const requestedParent = 'parentId' in patch ? (patch.parentId || undefined) : existing.parentId;
  let parentId: string | undefined;
  if (requestedParent === undefined) parentId = undefined;
  else if (milestoneCanUseParent(milestones, milestoneId, requestedParent)) parentId = requestedParent;
  else parentId = existing.parentId;
  return milestones.map((milestone) => {
    if (milestone.id !== milestoneId) return milestone;
    const next: Milestone = { ...milestone, ...patch, updatedAt };
    if (parentId) next.parentId = parentId;
    else delete next.parentId;
    return next;
  });
}

export function projectCounts(project: Project) {
  const normalized = normalizeMilestoneTree(project.milestones);
  const roots = rootMilestones(normalized);
  const totalWeight = roots.reduce((sum, milestone) => sum + Math.max(milestone.weight, 0.01), 0);
  const progress = computeProgress(project.milestones);
  const planned = plannedProgress(project);
  const overdue = overdueMilestones(project).length;
  const risks = activeRisks(project);
  const levelCounts = Object.fromEntries(
    RISK_LEVEL_ORDER.map((level) => [level, risksByLevel(risks, level).length]),
  ) as Record<RiskLevel, number>;
  return {
    progress,
    planned,
    gap: progress - planned,
    totalWeight,
    rootCount: roots.length,
    leafCount: leafMilestones(project.milestones).length,
    overdue,
    completedMilestones: project.milestones.filter((m) => m.status === 'completed').length,
    inProgressMilestones: project.milestones.filter((m) => m.status === 'in_progress').length,
    notStartedMilestones: project.milestones.filter((m) => m.status === 'not_started').length,
    delayedMilestones: project.milestones.filter((m) => m.status === 'delayed').length,
    activeRisks: risks,
    levelCounts,
    highRiskCount: levelCounts.high + levelCounts.critical,
    criticalRiskCount: levelCounts.critical,
    pendingDocs: project.documents.filter((doc) => doc.status === 'draft' || doc.status === 'review').length,
    reviewingDocs: project.documents.filter((doc) => doc.status === 'review').length,
    keyRelations: project.stakeholders.filter((person) => person.influence >= 4).length,
    needAttentionRelations: project.stakeholders.filter(
      (person) => person.influence >= 4 && (person.stance === 'neutral' || person.stance === 'resistant' || person.stance === 'unknown'),
    ).length,
    pendingTodos: (project.todos ?? []).filter((todo) => !todo.completed).length,
    overdueTodos: (project.todos ?? []).filter((todo) => todoAttention(todo).overdue).length,
    completedTodos: (project.todos ?? []).filter((todo) => todo.completed).length,
  };
}

export interface TodoAttention {
  overdue: boolean;
  overdueDays: number;
  dueToday: boolean;
}

export function todoAttention(todo: TodoItem, reference = todayISO()): TodoAttention {
  if (todo.completed || !todo.dueDate) return { overdue: false, overdueDays: 0, dueToday: false };
  const days = daysBetween(todo.dueDate, reference);
  if (days > 0) return { overdue: true, overdueDays: days, dueToday: false };
  return { overdue: false, overdueDays: 0, dueToday: days === 0 };
}

const TODO_PRIORITY_RANK: Record<TodoPriority, number> = {
  high: 0,
  medium: 1,
  low: 2,
};

export function sortTodos(todos: TodoItem[]): TodoItem[] {
  return [...todos].sort((a, b) => {
    if (a.completed !== b.completed) return a.completed ? 1 : -1;
    if (a.completed) {
      return (b.completedAt ?? b.updatedAt).localeCompare(a.completedAt ?? a.updatedAt);
    }
    const byPriority = TODO_PRIORITY_RANK[a.priority] - TODO_PRIORITY_RANK[b.priority];
    if (byPriority !== 0) return byPriority;
    const dueA = a.dueDate || '9999-99-99';
    const dueB = b.dueDate || '9999-99-99';
    const byDue = dueA.localeCompare(dueB);
    if (byDue !== 0) return byDue;
    return b.createdAt.localeCompare(a.createdAt);
  });
}

export interface SubtreeDateBounds {
  minStart: string;
  maxDue: string;
}

export interface ParentDateMismatch {
  minStart: string;
  maxDue: string;
  needsStart: boolean;
  needsEnd: boolean;
}

/** Earliest start date and latest due date across all descendants of a parent node. */
export function computeSubtreeDateBounds(project: Project, parentId: string): SubtreeDateBounds | null {
  const descendants = descendantIds(project.milestones, parentId);
  if (descendants.size === 0) return null;
  const ranges = resolveMilestoneRanges(project);
  let minStart: string | null = null;
  let maxDue: string | null = null;
  for (const range of ranges) {
    if (!descendants.has(range.milestone.id)) continue;
    if (minStart === null || range.startDate < minStart) minStart = range.startDate;
    if (maxDue === null || range.milestone.dueDate > maxDue) maxDue = range.milestone.dueDate;
  }
  return minStart !== null && maxDue !== null ? { minStart, maxDue } : null;
}

/** Check whether a parent node's effective date range fully encloses its descendants. */
export function parentDateMismatch(project: Project, parentId: string): ParentDateMismatch | null {
  const bounds = computeSubtreeDateBounds(project, parentId);
  if (!bounds) return null;
  const parentRange = resolveMilestoneRanges(project).find((range) => range.milestone.id === parentId);
  if (!parentRange) return null;
  const needsStart = bounds.minStart < parentRange.startDate;
  const needsEnd = bounds.maxDue > parentRange.milestone.dueDate;
  if (!needsStart && !needsEnd) return null;
  return { minStart: bounds.minStart, maxDue: bounds.maxDue, needsStart, needsEnd };
}

export function priorityRelations(project: Project) {
  const stanceWeight = { resistant: 3, unknown: 2, neutral: 1, supportive: 0 } as const;
  return [...project.stakeholders].sort((a, b) => {
    const priorityA = a.influence * 2 + a.interest + stanceWeight[a.stance] * 2;
    const priorityB = b.influence * 2 + b.interest + stanceWeight[b.stance] * 2;
    return priorityB - priorityA;
  });
}
