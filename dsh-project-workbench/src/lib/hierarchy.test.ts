import { describe, expect, it } from 'vitest';
import type { Milestone } from '../types';
import {
  canAssignParent,
  descendantIds,
  flattenMilestoneTree,
  leafMilestones,
  rootMilestones,
} from './hierarchy';

function milestone(overrides: Partial<Milestone> = {}): Milestone {
  return {
    id: 'ms-1',
    title: '节点',
    description: '',
    owner: '负责人',
    dueDate: '2026-01-10',
    status: 'in_progress',
    progress: 50,
    weight: 1,
    category: '规划',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('milestone hierarchy helpers', () => {
  const nodes = [
    milestone({ id: 'b', title: '后节点', dueDate: '2026-02-01' }),
    milestone({ id: 'child-2', title: '子节点二', dueDate: '2026-01-25', parentId: 'a' }),
    milestone({ id: 'a', title: '父节点', dueDate: '2026-01-31' }),
    milestone({ id: 'child-1', title: '子节点一', dueDate: '2026-01-15', parentId: 'a' }),
    milestone({ id: 'grandchild', title: '孙节点', dueDate: '2026-01-20', parentId: 'child-2' }),
  ];

  it('flattens depth-first with siblings ordered by due date', () => {
    const items = flattenMilestoneTree(nodes);
    expect(items.map((item) => [item.milestone.id, item.depth])).toEqual([
      ['a', 0],
      ['child-1', 1],
      ['child-2', 1],
      ['grandchild', 2],
      ['b', 0],
    ]);
    expect(items[0]).toMatchObject({ hasChildren: true, childCount: 2 });
    expect(items[1]).toMatchObject({ hasChildren: false, childCount: 0 });
  });

  it('returns roots and leaves without losing a node', () => {
    expect(rootMilestones(nodes).map((item) => item.id)).toEqual(['a', 'b']);
    expect(leafMilestones(nodes).map((item) => item.id)).toEqual(['child-1', 'grandchild', 'b']);
  });

  it('collects all descendants of a node', () => {
    expect([...descendantIds(nodes, 'a')].sort()).toEqual(['child-1', 'child-2', 'grandchild']);
    expect([...descendantIds(nodes, 'b')]).toEqual([]);
  });

  it('rejects assigning a descendant or self as parent', () => {
    expect(canAssignParent(nodes, 'a', 'child-1')).toBe(false);
    expect(canAssignParent(nodes, 'a', 'grandchild')).toBe(false);
    expect(canAssignParent(nodes, 'a', 'a')).toBe(false);
    expect(canAssignParent(nodes, 'a', 'b')).toBe(true);
    expect(canAssignParent(nodes, 'a', undefined)).toBe(true);
    expect(canAssignParent(nodes, undefined, 'a')).toBe(true);
    expect(canAssignParent(nodes, undefined, 'missing')).toBe(false);
  });

  it('treats orphaned parent ids as top-level instead of dropping the node', () => {
    const items = flattenMilestoneTree([milestone({ id: 'orphan', parentId: 'missing' })]);
    expect(items).toHaveLength(1);
    expect(items[0].depth).toBe(0);
  });
});
