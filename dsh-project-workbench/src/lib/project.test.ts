import { describe, expect, it } from 'vitest';
import type { Milestone, Project, Risk, TodoItem } from '../types';
import {
  applyMilestonePatch,
  computeProgress,
  computeSubtreeDateBounds,
  defaultNewMilestoneDates,
  forecastCompletion,
  milestoneAttention,
  milestoneSubtreeIds,
  normalizeMilestone,
  normalizeMilestoneTree,
  parentDateMismatch,
  plannedProgress,
  projectCounts,
  recordSnapshot,
  riskLevelForScore,
  riskScore,
  sortTodos,
  statusForProgress,
  todoAttention,
} from './project';
import { addDays, todayISO } from './format';

function makeMilestone(overrides: Partial<Milestone> = {}): Milestone {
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

function makeProject(overrides: Partial<Project> = {}): Project {
  return {
    id: 'p-1',
    name: '测试项目',
    code: 'HT-1',
    description: '',
    owner: '负责人',
    status: 'active',
    startDate: '2026-01-01',
    endDate: '2026-01-11',
    color: 'brand',
    milestones: [],
    risks: [],
    documents: [],
    stakeholders: [],
    todos: [],
    snapshots: [],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('progress calculations', () => {
  it('weights milestone progress by each milestone weight', () => {
    const milestones = [
      makeMilestone({ id: 'a', weight: 2, progress: 100, status: 'completed' }),
      makeMilestone({ id: 'b', weight: 3, progress: 50, status: 'in_progress' }),
    ];
    expect(computeProgress(milestones)).toBe(70);
  });

  it('returns zero when there are no milestones', () => {
    expect(computeProgress([])).toBe(0);
  });

  it('clamps malformed progress and weights', () => {
    const milestones = [
      makeMilestone({ id: 'a', weight: 1, progress: 130, status: 'completed' }),
      makeMilestone({ id: 'b', weight: 1, progress: -20, status: 'not_started' }),
    ];
    expect(computeProgress(milestones)).toBe(50);
  });

  it('computes a linear planned baseline between start and end', () => {
    const project = makeProject();
    expect(plannedProgress(project, '2025-12-31')).toBe(0);
    expect(plannedProgress(project, '2026-01-06')).toBe(50);
    expect(plannedProgress(project, '2026-01-11')).toBe(100);
    expect(plannedProgress(project, '2026-02-01')).toBe(100);
  });

  it('handles an invalid project period without dividing by zero', () => {
    const project = makeProject({ startDate: '2026-01-11', endDate: '2026-01-01' });
    expect(plannedProgress(project, '2025-12-31')).toBe(0);
    expect(plannedProgress(project, '2026-01-12')).toBe(100);
  });
});

describe('milestone state normalisation', () => {
  it('forces completed milestones to 100% and not-started ones to 0%', () => {
    expect(normalizeMilestone('completed', 40)).toEqual({ status: 'completed', progress: 100 });
    expect(normalizeMilestone('not_started', 80)).toEqual({ status: 'not_started', progress: 0 });
    expect(normalizeMilestone('in_progress', 47.6)).toEqual({ status: 'in_progress', progress: 48 });
    expect(normalizeMilestone('delayed', 100)).toEqual({ status: 'completed', progress: 100 });
    expect(normalizeMilestone('in_progress', 100)).toEqual({ status: 'completed', progress: 100 });
  });

  it('infers natural statuses from a progress change', () => {
    expect(statusForProgress('not_started', 25)).toBe('in_progress');
    expect(statusForProgress('in_progress', 100)).toBe('completed');
    expect(statusForProgress('in_progress', 0)).toBe('not_started');
    expect(statusForProgress('delayed', 0)).toBe('delayed');
    expect(statusForProgress('completed', 60)).toBe('in_progress');
  });

  it('reports overdue days only for unfinished milestones', () => {
    const active = makeMilestone({ dueDate: '2026-01-01' });
    expect(milestoneAttention(active, '2026-01-04')).toEqual({ overdue: true, overdueDays: 3 });
    const done = makeMilestone({ dueDate: '2026-01-01', status: 'completed' });
    expect(milestoneAttention(done, '2026-01-04')).toEqual({ overdue: false, overdueDays: 0 });
  });
});

describe('risk scoring', () => {
  it('uses the documented 5x5 thresholds', () => {
    expect(riskLevelForScore(4)).toBe('low');
    expect(riskLevelForScore(5)).toBe('medium');
    expect(riskLevelForScore(9)).toBe('medium');
    expect(riskLevelForScore(10)).toBe('high');
    expect(riskLevelForScore(14)).toBe('high');
    expect(riskLevelForScore(15)).toBe('critical');
    expect(riskLevelForScore(25)).toBe('critical');
  });

  it('multiplies probability and impact', () => {
    const risk = { probability: 4, impact: 4 } as Risk;
    expect(riskScore(risk)).toBe(16);
  });
});

describe('forecast and snapshots', () => {
  it('forecasts a completion date from the average progress rate', () => {
    const project = makeProject({
      endDate: '2026-02-10',
      milestones: [makeMilestone({ progress: 20, weight: 1 })],
      snapshots: [
        { date: '2026-01-01', percent: 0 },
        { date: '2026-01-11', percent: 20 },
      ],
    });
    const forecast = forecastCompletion(project, '2026-01-11');
    expect(forecast).not.toBeNull();
    expect(forecast?.date).toBe('2026-02-20');
    expect(forecast?.daysDelta).toBe(10);
  });

  it('returns no forecast without two datapoints or movement', () => {
    expect(forecastCompletion(makeProject(), '2026-01-11')).toBeNull();
    const flat = makeProject({
      milestones: [makeMilestone({ progress: 0 })],
      snapshots: [
        { date: '2026-01-01', percent: 0 },
        { date: '2026-01-11', percent: 0 },
      ],
    });
    expect(forecastCompletion(flat, '2026-01-11')).toBeNull();
  });

  it('upserts a same-day snapshot and skips redundant values', () => {
    const snapshots = [{ date: '2026-01-01', percent: 10 }];
    expect(recordSnapshot(snapshots, 10, '2026-01-02')).toEqual(snapshots);
    expect(recordSnapshot(snapshots, 25, '2026-01-02')).toEqual([
      { date: '2026-01-01', percent: 10 },
      { date: '2026-01-02', percent: 25 },
    ]);
    expect(recordSnapshot(snapshots, 30, '2026-01-01')).toEqual([{ date: '2026-01-01', percent: 30 }]);
  });
});

describe('milestone hierarchy metrics and dates', () => {
  it('rolls child progress and status up into parent nodes', () => {
    const milestones = [
      makeMilestone({ id: 'parent', title: '父节点', weight: 3, progress: 10, status: 'in_progress' }),
      makeMilestone({ id: 'a', title: '子一', parentId: 'parent', weight: 2, progress: 100, status: 'completed' }),
      makeMilestone({ id: 'b', title: '子二', parentId: 'parent', weight: 1, progress: 40, status: 'in_progress' }),
    ];
    const normalized = normalizeMilestoneTree(milestones);
    expect(normalized.find((m) => m.id === 'parent')).toMatchObject({
      progress: 80,
      status: 'in_progress',
    });
    // The parent's weight scales the group once; child weights are relative to each other.
    expect(computeProgress(milestones)).toBe(80);
  });

  it('derives parent statuses from children', () => {
    const children = [
      makeMilestone({ id: 'a', parentId: 'p', progress: 100, status: 'completed' }),
      makeMilestone({ id: 'b', parentId: 'p', progress: 100, status: 'completed' }),
    ];
    expect(normalizeMilestoneTree([...children, makeMilestone({ id: 'p', weight: 5 })])[2]).toMatchObject({
      status: 'completed',
      progress: 100,
    });
    const delayed = normalizeMilestoneTree([
      makeMilestone({ id: 'a', parentId: 'p', progress: 30, status: 'delayed' }),
      makeMilestone({ id: 'p' }),
    ]);
    expect(delayed.find((m) => m.id === 'p')?.status).toBe('delayed');
  });

  it('weights top-level groups, not every node at once', () => {
    const milestones = [
      makeMilestone({ id: 'a', title: '甲', weight: 3, progress: 100, status: 'completed' }),
      makeMilestone({ id: 'b', title: '乙', weight: 1, progress: 0, status: 'not_started' }),
      makeMilestone({ id: 'b1', title: '乙一', parentId: 'b', weight: 1, progress: 50, status: 'in_progress' }),
      makeMilestone({ id: 'b2', title: '乙二', parentId: 'b', weight: 1, progress: 0, status: 'not_started' }),
    ];
    // a=100 (weight 3), b=25 (weight 1) -> 81, rather than counting b, b1 and b2 separately.
    expect(computeProgress(milestones)).toBe(81);
  });

  it('chains a new node start date from the previous node end date', () => {
    const project = makeProject({
      startDate: '2026-01-01',
      endDate: '2026-04-30',
      milestones: [
        makeMilestone({ id: 'a', dueDate: '2026-01-31', startDate: '2026-01-01' }),
        makeMilestone({ id: 'b', dueDate: '2026-02-28', startDate: '2026-02-01' }),
      ],
    });
    expect(defaultNewMilestoneDates(project)).toEqual({
      startDate: '2026-02-28',
      dueDate: '2026-03-14',
    });
  });

  it('uses the latest sibling end for child nodes and the parent start for a first child', () => {
    const project = makeProject({
      startDate: '2026-01-01',
      endDate: '2026-04-30',
      milestones: [
        makeMilestone({ id: 'p', dueDate: '2026-03-31', startDate: '2026-02-01' }),
        makeMilestone({ id: 'c1', parentId: 'p', dueDate: '2026-02-20', startDate: '2026-02-01' }),
        makeMilestone({ id: 'c2', parentId: 'p', dueDate: '2026-03-10', startDate: '2026-02-21' }),
      ],
    });
    expect(defaultNewMilestoneDates(project, 'p')).toEqual({
      startDate: '2026-03-10',
      dueDate: '2026-03-24',
    });
    const firstChild = makeProject({
      startDate: '2026-01-01',
      endDate: '2026-04-30',
      milestones: [
        makeMilestone({ id: 'p', dueDate: '2026-03-31', startDate: '2026-02-01' }),
      ],
    });
    expect(defaultNewMilestoneDates(firstChild, 'p')).toEqual({
      startDate: '2026-02-01',
      dueDate: '2026-02-15',
    });
  });

  it('falls back to the project start or today for the first node', () => {
    const project = makeProject({ startDate: '2026-01-01', endDate: '2026-01-20' });
    expect(defaultNewMilestoneDates(project)).toEqual({
      startDate: todayISO(),
      dueDate: addDays(todayISO(), 14),
    });
    const future = makeProject({ startDate: '2099-02-01', endDate: '2099-02-10' });
    expect(defaultNewMilestoneDates(future)).toEqual({
      startDate: '2099-02-01',
      dueDate: '2099-02-10',
    });
  });

  it('returns the whole subtree for deletion, including the node', () => {
    const milestones = [
      makeMilestone({ id: 'p' }),
      makeMilestone({ id: 'c', parentId: 'p' }),
      makeMilestone({ id: 'g', parentId: 'c' }),
      makeMilestone({ id: 'x' }),
    ];
    expect([...milestoneSubtreeIds(milestones, 'p')].sort()).toEqual(['c', 'g', 'p']);
  });
});


describe('milestone reparenting', () => {
  it('clears a parent when parentId is explicitly undefined', () => {
    const milestones = [
      makeMilestone({ id: 'p', title: '父节点' }),
      makeMilestone({ id: 'c', title: '子节点', parentId: 'p' }),
    ];
    const updated = applyMilestonePatch(milestones, 'c', { parentId: undefined, title: '新的子节点' });
    const child = updated.find((milestone) => milestone.id === 'c');
    expect(child?.parentId).toBeUndefined();
    expect(child?.title).toBe('新的子节点');
  });

  it('rejects moving a node under its own descendant and keeps the existing parent', () => {
    const milestones = [
      makeMilestone({ id: 'p', title: '父节点' }),
      makeMilestone({ id: 'c', title: '子节点', parentId: 'p' }),
      makeMilestone({ id: 'g', title: '孙节点', parentId: 'c' }),
    ];
    const updated = applyMilestonePatch(milestones, 'p', { parentId: 'g' });
    expect(updated.find((milestone) => milestone.id === 'p')?.parentId).toBeUndefined();
    const moved = applyMilestonePatch(updated, 'g', { parentId: 'p' });
    expect(moved.find((milestone) => milestone.id === 'g')?.parentId).toBe('p');
  });
});

describe('project todos helpers', () => {
  function makeTodo(overrides: Partial<TodoItem> = {}): TodoItem {
    return {
      id: 'td-1',
      title: '待办',
      completed: false,
      priority: 'medium',
      owner: '林知夏',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
      ...overrides,
    };
  }

  it('detects overdue and due-today todos only when incomplete', () => {
    expect(todoAttention(makeTodo({ dueDate: '2026-01-01' }), '2026-01-04')).toEqual({
      overdue: true,
      overdueDays: 3,
      dueToday: false,
    });
    expect(todoAttention(makeTodo({ dueDate: '2026-01-04' }), '2026-01-04')).toEqual({
      overdue: false,
      overdueDays: 0,
      dueToday: true,
    });
    expect(todoAttention(makeTodo({ dueDate: '2026-01-01', completed: true }), '2026-01-04')).toEqual({
      overdue: false,
      overdueDays: 0,
      dueToday: false,
    });
  });

  it('sorts incomplete todos by priority, due date, then newest created first', () => {
    const sorted = sortTodos([
      makeTodo({ id: 'done', completed: true, completedAt: '2026-01-02T00:00:00.000Z' }),
      makeTodo({ id: 'low', priority: 'low', dueDate: '2026-01-02' }),
      makeTodo({ id: 'high-late', priority: 'high', dueDate: '2026-01-10' }),
      makeTodo({ id: 'high-early', priority: 'high', dueDate: '2026-01-03' }),
      makeTodo({ id: 'med-new', priority: 'medium', createdAt: '2026-01-05T00:00:00.000Z' }),
      makeTodo({ id: 'med-old', priority: 'medium', createdAt: '2026-01-01T00:00:00.000Z' }),
    ]);
    expect(sorted.map((todo) => todo.id)).toEqual([
      'high-early',
      'high-late',
      'med-new',
      'med-old',
      'low',
      'done',
    ]);
  });

  it('includes todo counts in projectCounts', () => {
    const project = makeProject({
      todos: [
        makeTodo({ id: 'a', dueDate: addDays(todayISO(), -2) }),
        makeTodo({ id: 'b', dueDate: addDays(todayISO(), 2) }),
        makeTodo({ id: 'c', completed: true }),
      ],
    });
    const counts = projectCounts(project);
    expect(counts.pendingTodos).toBe(2);
    expect(counts.overdueTodos).toBe(1);
    expect(counts.completedTodos).toBe(1);
  });
});

describe('parent subtree date bounds', () => {
  it('computes child envelope and reports when parent dates do not enclose descendants', () => {
    const p = makeProject({
      startDate: '2026-01-01',
      endDate: '2026-03-31',
      milestones: [
        makeMilestone({ id: 'parent', startDate: '2026-01-10', dueDate: '2026-02-10' }),
        makeMilestone({ id: 'child-early', parentId: 'parent', startDate: '2026-01-02', dueDate: '2026-01-20' }),
        makeMilestone({ id: 'child-late', parentId: 'parent', startDate: '2026-01-15', dueDate: '2026-02-25' }),
      ],
    });
    expect(computeSubtreeDateBounds(p, 'parent')).toEqual({
      minStart: '2026-01-02',
      maxDue: '2026-02-25',
    });
    expect(parentDateMismatch(p, 'parent')).toEqual({
      minStart: '2026-01-02',
      maxDue: '2026-02-25',
      needsStart: true,
      needsEnd: true,
    });

    const enclosed = makeProject({
      startDate: '2026-01-01',
      endDate: '2026-03-31',
      milestones: [
        makeMilestone({ id: 'parent', startDate: '2026-01-01', dueDate: '2026-03-01' }),
        makeMilestone({ id: 'child', parentId: 'parent', startDate: '2026-01-05', dueDate: '2026-02-20' }),
      ],
    });
    expect(parentDateMismatch(enclosed, 'parent')).toBeNull();
  });
});
