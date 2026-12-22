import { describe, expect, it } from 'vitest';
import { createSeedData } from '../data/seed';
import type { Milestone, Project } from '../types';
import { buildGanttModel, shiftGanttDates } from './gantt';
import { normalizeMilestoneTree, resolveMilestoneRanges } from './project';

function milestone(overrides: Partial<Milestone> = {}): Milestone {
  return {
    id: 'ms-1',
    title: '节点',
    description: '',
    owner: '负责人',
    dueDate: '2026-01-31',
    status: 'in_progress',
    progress: 50,
    weight: 1,
    category: '规划',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

function project(overrides: Partial<Project> = {}): Project {
  return {
    id: 'p-1',
    name: '测试项目',
    code: 'HT-1',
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
    todos: [],
    snapshots: [],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('resolveMilestoneRanges', () => {
  it('uses explicit start dates when present', () => {
    const ranges = resolveMilestoneRanges(
      project({
        milestones: [
          milestone({ id: 'a', startDate: '2026-01-05', dueDate: '2026-01-20' }),
          milestone({ id: 'b', title: '第二节点', startDate: '2026-01-21', dueDate: '2026-02-10' }),
        ],
      }),
    );
    expect(ranges.map((range) => [range.milestone.id, range.startDate])).toEqual([
      ['a', '2026-01-05'],
      ['b', '2026-01-21'],
    ]);
  });

  it('derives sequential start dates for legacy milestones without startDate', () => {
    const ranges = resolveMilestoneRanges(
      project({
        milestones: [
          milestone({ id: 'late', title: '后节点', dueDate: '2026-02-20' }),
          milestone({ id: 'first', title: '前节点', dueDate: '2026-01-15' }),
          milestone({ id: 'third', title: '中节点', dueDate: '2026-02-01' }),
        ],
      }),
    );
    expect(ranges.map((range) => [range.milestone.id, range.startDate])).toEqual([
      ['first', '2026-01-01'],
      ['third', '2026-01-15'],
      ['late', '2026-02-01'],
    ]);
  });

  it('ignores an explicit start date that falls after the due date', () => {
    const [range] = resolveMilestoneRanges(
      project({ milestones: [milestone({ startDate: '2026-02-20', dueDate: '2026-02-01' })] }),
    );
    expect(range.startDate).toBe('2026-01-01');
  });
});

describe('buildGanttModel', () => {
  const sample = project({
    milestones: [
      milestone({ id: 'a', startDate: '2026-01-01', dueDate: '2026-01-31' }),
      milestone({ id: 'b', title: '第二节点', startDate: '2026-02-01', dueDate: '2026-03-15', progress: 100, status: 'completed' }),
    ],
  });

  it('builds a shared domain and proportional bars', () => {
    const model = buildGanttModel(sample, '2026-02-10');
    expect(model.domainStart).toBe('2026-01-01');
    expect(model.domainEnd).toBe('2026-03-31');
    expect(model.rows).toHaveLength(2);
    expect(model.rows[0]).toMatchObject({ left: 0, width: 33.71, overdue: true });
    expect(model.rows[1].left).toBeGreaterThan(model.rows[0].left);
    expect(model.rows[1].left + model.rows[1].width).toBeCloseTo(82.02, 1);
  });

  it('creates a readable set of ticks and a today marker inside the domain', () => {
    const model = buildGanttModel(sample, '2026-02-10');
    expect(model.ticks.length).toBeGreaterThan(2);
    expect(model.ticks.length).toBeLessThanOrEqual(13);
    expect(model.ticks[0].pct).toBe(0);
    expect(model.ticks[model.ticks.length - 1].pct).toBeLessThanOrEqual(100);
    expect(model.todayPct).not.toBeNull();
    expect(model.todayPct!).toBeGreaterThan(0);
  });

  it('expands the domain when a milestone falls outside the project period', () => {
    const expanded = project({
      milestones: [milestone({ id: 'edge', startDate: '2025-12-20', dueDate: '2026-04-15' })],
    });
    const model = buildGanttModel(expanded, '2026-02-01');
    expect(model.domainStart).toBe('2025-12-20');
    expect(model.domainEnd).toBe('2026-04-15');
  });

  it('omits the today marker when today is outside the project period', () => {
    const model = buildGanttModel(sample, '2027-01-01');
    expect(model.todayPct).toBeNull();
  });

  it('marks overdue in-progress milestones', () => {
    const model = buildGanttModel(sample, '2026-02-10');
    expect(model.rows[0].overdue).toBe(true);
    expect(model.rows[0].overdueDays).toBeGreaterThan(0);
  });
});

describe('Gantt model on bundled demo projects', () => {
  it('covers every milestone of both demo projects with valid geometry', () => {
    const [active, planning] = createSeedData().projects;
    for (const demo of [active, planning]) {
      const model = buildGanttModel(demo);
      expect(model.rows).toHaveLength(demo.milestones.length);
      expect(model.ticks.length).toBeGreaterThan(1);
      for (const row of model.rows) {
        expect(row.left).toBeGreaterThanOrEqual(0);
        expect(row.width).toBeGreaterThanOrEqual(0);
        expect(row.left + row.width).toBeLessThanOrEqual(100.001);
      }
    }
    expect(buildGanttModel(planning).todayPct).toBeNull();
  });
});

describe('Gantt model edge cases', () => {
  it('keeps a same-day milestone at the right edge representable', () => {
    const edge = project({
      startDate: '2026-01-01',
      endDate: '2026-12-31',
      milestones: [milestone({ id: 'last', startDate: '2026-12-31', dueDate: '2026-12-31' })],
    });
    const model = buildGanttModel(edge, '2026-12-31');
    expect(model.rows[0]).toMatchObject({ left: 100, width: 0 });
    expect(model.todayPct).toBe(100);
  });

  it('keeps ticks bounded for very long project periods', () => {
    const long = project({
      startDate: '2000-01-01',
      endDate: '2021-01-01',
      milestones: [],
    });
    const model = buildGanttModel(long, '2010-01-01');
    expect(model.ticks.length).toBeLessThanOrEqual(13);
    expect(model.ticks.length).toBeGreaterThan(1);
  });

  it('handles a single-day project', () => {
    const day = project({
      startDate: '2026-06-01',
      endDate: '2026-06-01',
      milestones: [milestone({ id: 'one', startDate: '2026-06-01', dueDate: '2026-06-01' })],
    });
    const model = buildGanttModel(day, '2026-06-01');
    expect(model.totalDays).toBe(1);
    expect(model.ticks).toHaveLength(1);
    expect(model.rows[0]).toMatchObject({ left: 0, width: 0 });
  });
});


describe('Gantt hierarchy', () => {
  it('lists children under their parent with depth and rolled-up progress', () => {
    const parent = milestone({ id: 'p', title: '父节点', startDate: '2026-01-01', dueDate: '2026-02-28', progress: 0 });
    const c1 = milestone({ id: 'c1', title: '子一', parentId: 'p', startDate: '2026-01-01', dueDate: '2026-01-31', progress: 100, status: 'completed' });
    const c2 = milestone({ id: 'c2', title: '子二', parentId: 'p', startDate: '2026-02-01', dueDate: '2026-02-20', progress: 20, status: 'in_progress' });
    const tree = project({ milestones: normalizeMilestoneTree([parent, c1, c2, milestone({ id: 'next', title: '后续', startDate: '2026-03-01', dueDate: '2026-03-15' })]) });
    const model = buildGanttModel(tree, '2026-02-10');
    expect(model.rows.map((row) => [row.milestone.id, row.depth, row.childCount])).toEqual([
      ['p', 0, 2],
      ['c1', 1, 0],
      ['c2', 1, 0],
      ['next', 0, 0],
    ]);
    expect(model.rows[0].milestone.progress).toBe(60);
    expect(model.rows[0].hasChildren).toBe(true);
  });

  it('derives a child start from its parent when a legacy child has no start date', () => {
    const legacy = project({
      milestones: [
        milestone({ id: 'p', title: '父节点', startDate: '2026-01-01', dueDate: '2026-02-28' }),
        milestone({ id: 'c', title: '子节点', parentId: 'p', dueDate: '2026-01-31' }),
      ],
    });
    const ranges = resolveMilestoneRanges(legacy);
    expect(ranges.find((range) => range.milestone.id === 'c')?.startDate).toBe('2026-01-01');
  });
});

describe('Gantt groups, weekends, zoom presets, and date shifting', () => {
  const sample = project({
    startDate: '2026-01-01',
    endDate: '2026-03-31',
    milestones: [
      milestone({ id: 'p', title: '父节点', startDate: '2026-01-01', dueDate: '2026-02-28' }),
      milestone({ id: 'c', title: '子节点', parentId: 'p', startDate: '2026-01-05', dueDate: '2026-01-19' }),
    ],
  });

  it('builds month groups, ancestorIds, and inclusive durationDays', () => {
    const model = buildGanttModel(sample, '2026-01-10', { zoom: 'fit' });
    expect(model.zoom).toBe('fit');
    expect(model.groups.map((group) => group.key)).toEqual(['2026-01', '2026-02', '2026-03']);
    const child = model.rows.find((row) => row.milestone.id === 'c');
    expect(child?.ancestorIds).toEqual(['p']);
    expect(child?.durationDays).toBe(15);
    expect(model.weekends).toEqual([]);
  });

  it('groups multi-year spans by year to stay bounded', () => {
    const multiYear = project({ startDate: '2024-01-01', endDate: '2027-06-30' });
    const model = buildGanttModel(multiYear, '2025-01-01');
    expect(model.groups.map((group) => group.key)).toEqual(['2024', '2025', '2026', '2027']);
  });

  it('scales timelineWidth and emits weekend shading for week/day zoom', () => {
    const fitModel = buildGanttModel(sample, '2026-01-10', { zoom: 'fit' });
    const monthModel = buildGanttModel(sample, '2026-01-10', { zoom: 'month' });
    const weekModel = buildGanttModel(sample, '2026-01-10', { zoom: 'week' });
    const dayModel = buildGanttModel(sample, '2026-01-10', { zoom: 'day' });
    expect(monthModel.timelineWidth).toBeGreaterThan(fitModel.timelineWidth);
    expect(weekModel.timelineWidth).toBeGreaterThan(monthModel.timelineWidth);
    expect(dayModel.timelineWidth).toBeGreaterThan(weekModel.timelineWidth);
    expect(weekModel.weekends.length).toBeGreaterThan(0);
    expect(dayModel.weekends.length).toBeGreaterThan(0);
    expect(dayModel.ticks.length).toBeGreaterThan(weekModel.ticks.length);
  });

  it('shifts and resizes dates while clamping startDate <= dueDate', () => {
    expect(shiftGanttDates('2026-01-10', '2026-01-20', 'move', 3)).toEqual({
      startDate: '2026-01-13',
      dueDate: '2026-01-23',
    });
    expect(shiftGanttDates('2026-01-10', '2026-01-20', 'resize-start', 20)).toEqual({
      startDate: '2026-01-20',
      dueDate: '2026-01-20',
    });
    expect(shiftGanttDates('2026-01-10', '2026-01-20', 'resize-end', -20)).toEqual({
      startDate: '2026-01-10',
      dueDate: '2026-01-10',
    });
  });
});
