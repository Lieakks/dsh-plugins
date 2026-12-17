import type { Milestone, Project } from '../types';
import {
  addDays,
  clamp,
  daysBetween,
  formatDotDate,
  formatShortDot,
  todayISO,
} from './format';
import { milestoneAttention, resolveMilestoneRanges } from './project';

export interface GanttTick {
  date: string;
  pct: number;
  label: string;
  align: 'start' | 'center' | 'end';
}

export interface GanttRow {
  milestone: Milestone;
  startDate: string;
  endDate: string;
  /** Hierarchy depth; top-level nodes are 0. */
  depth: number;
  /** Whether this node has child nodes and therefore shows a rolled-up bar. */
  hasChildren: boolean;
  childCount: number;
  /** Percentage offset of the bar start inside the timeline track. */
  left: number;
  /** Percentage width of the bar inside the timeline track. */
  width: number;
  overdue: boolean;
  overdueDays: number;
}

export interface GanttModel {
  domainStart: string;
  domainEnd: string;
  totalDays: number;
  rows: GanttRow[];
  ticks: GanttTick[];
  todayPct: number | null;
  timelineWidth: number;
}

const DAY_STEPS = [1, 2, 3, 5, 7, 14, 30, 60, 90, 180, 365];
const MAX_TICKS = 12;

function roundPct(value: number): number {
  return Math.round(clamp(value, 0, 100) * 100) / 100;
}

function tickLabel(iso: string, step: number): string {
  return step <= 30 ? formatShortDot(iso) : formatDotDate(iso);
}

/**
 * Build everything the Gantt view needs from a project: a shared date domain,
 * bar offsets/widths, readable ticks, a today marker, and a minimum drawing
 * width that keeps short projects legible while long projects stay scrollable.
 */
export function buildGanttModel(project: Project, reference = todayISO()): GanttModel {
  const ranges = resolveMilestoneRanges(project);
  const dates = [
    project.startDate,
    project.endDate,
    ...ranges.flatMap((range) => [range.startDate, range.milestone.dueDate]),
  ].filter(Boolean);
  const domainStart = dates.reduce((earliest, date) => (date < earliest ? date : earliest), dates[0]);
  const domainEnd = dates.reduce((latest, date) => (date > latest ? date : latest), dates[0]);
  const spanDays = Math.max(0, daysBetween(domainStart, domainEnd));
  const totalDays = Math.max(1, spanDays);

  const pctOf = (date: string) => (daysBetween(domainStart, date) / totalDays) * 100;

  const rows: GanttRow[] = ranges.map(({ milestone, startDate, depth, hasChildren, childCount }) => {
    const startPct = pctOf(startDate);
    const duePct = pctOf(milestone.dueDate);
    const attention = milestoneAttention(milestone, reference);
    return {
      milestone,
      startDate,
      endDate: milestone.dueDate,
      depth,
      hasChildren,
      childCount,
      left: roundPct(startPct),
      width: roundPct(Math.max(0, duePct - startPct)),
      overdue: attention.overdue,
      overdueDays: attention.overdueDays,
    };
  });

  let step = DAY_STEPS.find((candidate) => Math.ceil(spanDays / candidate) <= MAX_TICKS) ?? DAY_STEPS[DAY_STEPS.length - 1];
  // Very long or extreme date ranges keep growing the step until the tick cap holds.
  while (spanDays > 0 && Math.ceil(spanDays / step) > MAX_TICKS) step *= 2;
  const ticks: GanttTick[] = [];
  if (spanDays === 0) {
    ticks.push({ date: domainStart, pct: 0, label: tickLabel(domainStart, step), align: 'start' });
  } else {
    for (let offset = 0; offset <= spanDays; offset += step) {
      const date = addDays(domainStart, offset);
      const pct = roundPct(pctOf(date));
      ticks.push({
        date,
        pct,
        label: tickLabel(date, step),
        align: pct <= 5 ? 'start' : pct >= 95 ? 'end' : 'center',
      });
    }
  }

  const todayPct =
    reference >= domainStart && reference <= domainEnd ? roundPct(pctOf(reference)) : null;

  return {
    domainStart,
    domainEnd,
    totalDays,
    rows,
    ticks,
    todayPct,
    timelineWidth: Math.max(560, Math.min(2400, Math.round(totalDays * 4.5))),
  };
}
