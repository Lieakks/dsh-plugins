import type { Milestone } from '../types';

/** A milestone in depth-first tree order, with the context the views need. */
export interface MilestoneTreeItem {
  milestone: Milestone;
  /** Zero for top-level nodes. */
  depth: number;
  /** Parent ids from the root to the immediate parent. */
  ancestorIds: string[];
  hasChildren: boolean;
  childCount: number;
}

export interface MilestoneGroups {
  byId: Map<string, Milestone>;
  childrenByParent: Map<string, Milestone[]>;
  roots: Milestone[];
}

/** A usable parent id: non-empty, known in this project, and not the node itself. */
export function parentIdOf(milestone: Milestone, byId: ReadonlyMap<string, Milestone>): string | undefined {
  const parentId = typeof milestone.parentId === 'string' ? milestone.parentId.trim() : '';
  if (!parentId || parentId === milestone.id || !byId.has(parentId)) return undefined;
  return parentId;
}

export function compareMilestones(a: Milestone, b: Milestone): number {
  const byDue = a.dueDate.localeCompare(b.dueDate);
  if (byDue !== 0) return byDue;
  const byTitle = a.title.localeCompare(b.title, 'zh-Hans-CN');
  if (byTitle !== 0) return byTitle;
  return a.id.localeCompare(b.id);
}

/** Index milestones by their direct parent; invalid and self parent links count as top-level. */
export function groupMilestonesByParent(milestones: Milestone[]): MilestoneGroups {
  const byId = new Map(milestones.map((milestone) => [milestone.id, milestone]));
  const childrenByParent = new Map<string, Milestone[]>();
  const roots: Milestone[] = [];
  for (const milestone of milestones) {
    const parentId = parentIdOf(milestone, byId);
    if (parentId === undefined) {
      roots.push(milestone);
      continue;
    }
    const siblings = childrenByParent.get(parentId);
    if (siblings) siblings.push(milestone);
    else childrenByParent.set(parentId, [milestone]);
  }
  for (const siblings of childrenByParent.values()) siblings.sort(compareMilestones);
  roots.sort(compareMilestones);
  return { byId, childrenByParent, roots };
}

/**
 * Flatten the hierarchy depth-first for lists and Gantt rows. Siblings are ordered by
 * due date, so a flat project keeps its previous chronological order. Cyclic or
 * orphaned data still reaches every node, but validated workspaces never need that
 * fallback.
 */
export function flattenMilestoneTree(milestones: Milestone[]): MilestoneTreeItem[] {
  const { byId, childrenByParent, roots } = groupMilestonesByParent(milestones);
  const items: MilestoneTreeItem[] = [];
  const visited = new Set<string>();

  function visit(milestone: Milestone, depth: number, ancestorIds: string[]): void {
    if (visited.has(milestone.id)) return;
    visited.add(milestone.id);
    const children = childrenByParent.get(milestone.id) ?? [];
    items.push({
      milestone,
      depth,
      ancestorIds,
      hasChildren: children.length > 0,
      childCount: children.length,
    });
    for (const child of children) visit(child, depth + 1, [...ancestorIds, milestone.id]);
  }

  for (const root of roots) visit(root, 0, []);
  // Recover nodes left out of the tree by a malformed cycle without hiding them.
  for (const milestone of [...byId.values()].sort(compareMilestones)) visit(milestone, 0, []);
  return items;
}

/** Every descendant id of one node (not including the node itself). */
export function descendantIds(milestones: Milestone[], milestoneId: string): Set<string> {
  const { byId, childrenByParent } = groupMilestonesByParent(milestones);
  const result = new Set<string>();
  if (!byId.has(milestoneId)) return result;
  const stack = [...(childrenByParent.get(milestoneId) ?? [])];
  while (stack.length > 0) {
    const current = stack.pop()!;
    if (result.has(current.id) || current.id === milestoneId) continue;
    result.add(current.id);
    stack.push(...(childrenByParent.get(current.id) ?? []));
  }
  return result;
}

export function leafMilestones(milestones: Milestone[]): Milestone[] {
  return flattenMilestoneTree(milestones)
    .filter((item) => !item.hasChildren)
    .map((item) => item.milestone);
}

export function rootMilestones(milestones: Milestone[]): Milestone[] {
  return flattenMilestoneTree(milestones)
    .filter((item) => item.depth === 0)
    .map((item) => item.milestone);
}

/**
 * Whether `parentId` can be assigned to `milestoneId` without creating a cycle.
 * A missing parent id clears the parent and is always valid; a missing node id
 * (a new node) only needs the parent to exist.
 */
export function canAssignParent(
  milestones: Milestone[],
  milestoneId: string | undefined,
  parentId: string | undefined,
): boolean {
  if (!parentId) return true;
  const byId = new Map(milestones.map((milestone) => [milestone.id, milestone]));
  if (!byId.has(parentId)) return false;
  if (!milestoneId) return true;
  if (parentId === milestoneId) return false;
  return !descendantIds(milestones, milestoneId).has(parentId);
}
