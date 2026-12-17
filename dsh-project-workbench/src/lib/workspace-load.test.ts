import { describe, expect, it } from 'vitest';
import { parseLoadedWorkspace } from './workspace-load';
import { createSeedData } from '../data/seed';

describe('tolerant folder-workspace loading', () => {
  it('returns the strict parse result when every project is valid', () => {
    const seed = createSeedData();
    const loaded = parseLoadedWorkspace(seed, {});
    expect(loaded.warnings).toEqual([]);
    expect(loaded.workspace.projects).toHaveLength(seed.projects.length);
  });

  it('keeps valid projects when another folder project fails validation', () => {
    const seed = createSeedData();
    const broken = { ...seed.projects[0], id: 'p-broken', milestones: [{ id: 'bad' }] };
    const raw = {
      version: 1,
      projects: [seed.projects[1], broken],
      activeProjectId: 'p-broken',
    };
    const loaded = parseLoadedWorkspace(raw, { 'p-broken': 'HT 损坏项目' });
    expect(loaded.workspace.projects.map((project) => project.id)).toEqual([seed.projects[1].id]);
    expect(loaded.workspace.activeProjectId).toBe(seed.projects[1].id);
    expect(loaded.warnings).toHaveLength(1);
    expect(loaded.warnings[0]).toContain('HT 损坏项目');
  });

  it('does not apply v1 per-project parsing to a newer workspace format', () => {
    const seed = createSeedData();
    const raw = {
      version: 2,
      projects: [seed.projects[0], { id: 'p-bad', milestones: 'bad' }],
      activeProjectId: seed.projects[0].id,
    };
    expect(() => parseLoadedWorkspace(raw)).toThrow(/version/);
  });

  it('throws when no project can be read at all', () => {
    expect(() =>
      parseLoadedWorkspace({
        version: 1,
        projects: [{ id: 'p-bad', name: '坏项目', milestones: 'bad' }],
        activeProjectId: 'p-bad',
      }),
    ).toThrow();
  });

  it('skips duplicate ids in the fallback path', () => {
    const seed = createSeedData();
    const broken = { ...seed.projects[0], milestones: [{ id: 'bad' }] };
    const loaded = parseLoadedWorkspace({
      version: 1,
      projects: [seed.projects[0], seed.projects[0], broken],
      activeProjectId: seed.projects[0].id,
    });
    expect(loaded.workspace.projects).toHaveLength(1);
    expect(loaded.warnings.some((warning) => warning.includes('重复'))).toBe(true);
  });
});
