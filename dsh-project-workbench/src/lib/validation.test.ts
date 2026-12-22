import { describe, expect, it } from 'vitest';
import { createSeedData } from '../data/seed';
import { parseWorkspace } from './validation';

function serialisedSeed() {
  return JSON.parse(JSON.stringify(createSeedData())) as Record<string, any>;
}

describe('workspace validation', () => {
  it('parses the bundled demo workspace', () => {
    const parsed = parseWorkspace(serialisedSeed());
    expect(parsed.version).toBe(1);
    expect(parsed.projects).toHaveLength(2);
    expect(parsed.activeProjectId).toBe(parsed.projects[0].id);
  });

  it('falls back to the first project when the active id is missing', () => {
    const input = serialisedSeed();
    input.activeProjectId = 'missing';
    const parsed = parseWorkspace(input);
    expect(parsed.activeProjectId).toBe(parsed.projects[0].id);
  });

  it('rejects an unknown project status with a readable message', () => {
    const input = serialisedSeed();
    input.projects[0].status = 'unknown';
    expect(() => parseWorkspace(input)).toThrow(/状态/);
  });

  it('rejects duplicate project ids', () => {
    const input = serialisedSeed();
    input.projects[1].id = input.projects[0].id;
    expect(() => parseWorkspace(input)).toThrow(/重复/);
  });

  it('normalises unsupported project colour values to the default tone', () => {
    const input = serialisedSeed();
    input.projects[0].color = '#123456';
    const parsed = parseWorkspace(input);
    expect(parsed.projects[0].color).toBe('brand');
  });

  it('rejects malformed nested collections', () => {
    const input = serialisedSeed();
    input.projects[0].milestones = 'not-an-array';
    expect(() => parseWorkspace(input)).toThrow(/节点/);
  });
});

describe('workspace validation: dates', () => {
  it('rejects a non-calendar ISO date', () => {
    const input = serialisedSeed();
    input.projects[0].milestones[0].dueDate = '2026-02-31';
    expect(() => parseWorkspace(input)).toThrow(/日历日期/);
  });

  it('rejects a project period that ends before it starts', () => {
    const input = serialisedSeed();
    input.projects[0].startDate = '2026-06-01';
    input.projects[0].endDate = '2026-05-01';
    expect(() => parseWorkspace(input)).toThrow(/结束日期/);
  });
});

describe('workspace validation: numeric fields', () => {
  it('clamps imported weights and risk ratings into the supported ranges', () => {
    const input = serialisedSeed();
    input.projects[0].milestones[0].weight = 99;
    input.projects[0].risks[0].probability = 12;
    const parsed = parseWorkspace(input);
    expect(parsed.projects[0].milestones[0].weight).toBe(5);
    expect(parsed.projects[0].risks[0].probability).toBe(5);
  });
});

describe('workspace validation: links', () => {
  it('rejects executable or malformed document URLs', () => {
    const input = serialisedSeed();
    input.projects[0].documents[0].url = 'javascript:alert(1)';
    expect(() => parseWorkspace(input)).toThrow(/http/);
    input.projects[0].documents[0].url = 'https://docs.example.com/spec';
    expect(parseWorkspace(input).projects[0].documents[0].url).toBe('https://docs.example.com/spec');
  });
});

describe('workspace validation: collection hygiene', () => {
  it('normalises inconsistent milestone state/progress pairs', () => {
    const input = serialisedSeed();
    input.projects[0].milestones[0].status = 'completed';
    input.projects[0].milestones[0].progress = 40;
    const parsed = parseWorkspace(input);
    expect(parsed.projects[0].milestones[0]).toMatchObject({ status: 'completed', progress: 100 });

    input.projects[0].milestones[0].status = 'delayed';
    input.projects[0].milestones[0].progress = 100;
    expect(parseWorkspace(input).projects[0].milestones[0]).toMatchObject({
      status: 'completed',
      progress: 100,
    });
  });

  it('rejects duplicate child ids', () => {
    const input = serialisedSeed();
    input.projects[0].milestones[1].id = input.projects[0].milestones[0].id;
    expect(() => parseWorkspace(input)).toThrow(/重复/);
  });

  it('collapses duplicate snapshot dates, trims tags, and caps tag count', () => {
    const input = serialisedSeed();
    input.projects[0].snapshots = [
      { date: '2026-01-01', percent: 10 },
      { date: '2026-01-01', percent: 30 },
    ];
    input.projects[0].documents[0].tags = [' 需求 ', '需求', '', 'a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i'];
    const parsed = parseWorkspace(input);
    expect(parsed.projects[0].snapshots).toEqual([{ date: '2026-01-01', percent: 30 }]);
    expect(parsed.projects[0].documents[0].tags).toEqual(['需求', 'a', 'b', 'c', 'd', 'e', 'f', 'g']);
  });
});

describe('workspace validation: milestone start dates', () => {
  it('accepts legacy milestones without startDate', () => {
    const input = serialisedSeed();
    delete input.projects[0].milestones[0].startDate;
    const parsed = parseWorkspace(input);
    expect(parsed.projects[0].milestones[0].startDate).toBeUndefined();
  });

  it('rejects a startDate after the due date', () => {
    const input = serialisedSeed();
    input.projects[0].milestones[0].startDate = '2027-12-31';
    expect(() => parseWorkspace(input)).toThrow(/开始日期不能晚于截止日期/);
  });

  it('rejects an invalid startDate', () => {
    const input = serialisedSeed();
    input.projects[0].milestones[0].startDate = 'soon';
    expect(() => parseWorkspace(input)).toThrow(/日期/);
  });
});

describe('workspace validation: milestone hierarchy', () => {
  it('normalises parent progress from its children on import', () => {
    const input = serialisedSeed();
    const milestones = input.projects[0].milestones;
    milestones[0].weight = 3;
    milestones[0].progress = 10;
    milestones[0].status = 'in_progress';
    milestones[1].parentId = milestones[0].id;
    milestones[1].weight = 2;
    milestones[1].progress = 100;
    milestones[1].status = 'completed';
    milestones[2].parentId = milestones[0].id;
    milestones[2].weight = 1;
    milestones[2].progress = 40;
    milestones[2].status = 'in_progress';
    const parsed = parseWorkspace(input);
    expect(parsed.projects[0].milestones[0]).toMatchObject({ progress: 80, status: 'in_progress' });
    expect(parsed.projects[0].milestones[1].parentId).toBe(milestones[0].id);
  });

  it('rejects a missing parent node', () => {
    const input = serialisedSeed();
    input.projects[0].milestones[1].parentId = 'missing-node';
    expect(() => parseWorkspace(input)).toThrow(/上级节点不存在/);
  });

  it('rejects a node that parents itself', () => {
    const input = serialisedSeed();
    input.projects[0].milestones[0].parentId = input.projects[0].milestones[0].id;
    expect(() => parseWorkspace(input)).toThrow(/不能把自己设为上级节点/);
  });

  it('rejects a parent cycle', () => {
    const input = serialisedSeed();
    input.projects[0].milestones[0].parentId = input.projects[0].milestones[1].id;
    input.projects[0].milestones[1].parentId = input.projects[0].milestones[0].id;
    expect(() => parseWorkspace(input)).toThrow(/循环/);
  });
});


describe('workspace validation: storage-safe project ids', () => {
  it('rejects ids that could escape a project folder name', () => {
    const input = serialisedSeed();
    input.projects[0].id = 'p/../../escape';
    expect(() => parseWorkspace(input)).toThrow(/id.*格式不正确/);
  });

  it('accepts the generated and seed id formats', () => {
    const input = serialisedSeed();
    input.projects[0].id = 'p_m9x8abc7';
    expect(parseWorkspace(input).projects[0].id).toBe('p_m9x8abc7');
  });
});


describe('workspace validation: document attachments', () => {
  it('preserves valid attachment metadata', () => {
    const input = serialisedSeed();
    input.projects[0].documents[0].attachment = {
      fileName: '需求规格.pdf',
      storedName: 'doc-xl-1-m9x8-0123abcd.pdf',
      mimeType: 'application/pdf',
      size: 12345,
      uploadedAt: '2026-12-17T15:00:00.000Z',
    };
    const parsed = parseWorkspace(input);
    expect(parsed.projects[0].documents[0].attachment).toEqual(input.projects[0].documents[0].attachment);
    expect(parsed.projects[0].documents[1].attachment).toBeUndefined();
  });

  it('rejects unsafe stored names and malformed attachment metadata', () => {
    const unsafe = serialisedSeed();
    unsafe.projects[0].documents[0].attachment = {
      fileName: 'x.pdf',
      storedName: '../project.json',
      mimeType: 'application/pdf',
      size: 1,
      uploadedAt: '2026-12-17T15:00:00.000Z',
    };
    expect(() => parseWorkspace(unsafe)).toThrow(/存储文件名/);

    const negative = serialisedSeed();
    negative.projects[0].documents[0].attachment = {
      fileName: 'x.pdf',
      storedName: 'doc-1.pdf',
      mimeType: 'application/pdf',
      size: -1,
      uploadedAt: '2026-12-17T15:00:00.000Z',
    };
    expect(() => parseWorkspace(negative)).toThrow(/文件大小/);

    const badTime = serialisedSeed();
    badTime.projects[0].documents[0].attachment = {
      fileName: 'x.pdf',
      storedName: 'doc-1.pdf',
      mimeType: 'application/pdf',
      size: 1,
      uploadedAt: 'yesterday',
    };
    expect(() => parseWorkspace(badTime)).toThrow(/上传时间/);
  });
});

describe('workspace validation: todos', () => {
  it('defaults missing todos to an empty array for backward compatibility', () => {
    const input = serialisedSeed();
    delete input.projects[0].todos;
    const parsed = parseWorkspace(input);
    expect(parsed.projects[0].todos).toEqual([]);
  });

  it('preserves valid todos and rejects invalid entries', () => {
    const valid = serialisedSeed();
    const parsed = parseWorkspace(valid);
    expect(parsed.projects[0].todos.length).toBeGreaterThan(0);

    const dup = serialisedSeed();
    dup.projects[0].todos[1].id = dup.projects[0].todos[0].id;
    expect(() => parseWorkspace(dup)).toThrow(/待办.*重复/);

    const emptyTitle = serialisedSeed();
    emptyTitle.projects[0].todos[0].title = '   ';
    expect(() => parseWorkspace(emptyTitle)).toThrow(/标题不能为空/);

    const badPriority = serialisedSeed();
    badPriority.projects[0].todos[0].priority = 'urgent';
    expect(() => parseWorkspace(badPriority)).toThrow(/优先级/);

    const badDate = serialisedSeed();
    badDate.projects[0].todos[0].dueDate = '2026-02-31';
    expect(() => parseWorkspace(badDate)).toThrow(/日历日期/);
  });
});
