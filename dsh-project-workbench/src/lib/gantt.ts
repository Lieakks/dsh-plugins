import type { Milestone, Project } from '../types';
import {
  addDays,
  clamp,
  daysBetween,
  formatDotDate,
  formatShortDot,
  parseISODate,
  todayISO,
} from './format';
import { milestoneAttention, resolveMilestoneRanges } from './project';

export type GanttZoom = 'fit' | 'month' | 'week' | 'day';

export interface GanttBuildOptions {
  zoom?: GanttZoom;
}

export interface GanttTick {
  date: string;
  pct: number;
  label: string;
  align: 'start' | 'center' | 'end';
}

export interface GanttGroup {
  key: string;
  label: string;
  left: number;
  width: number;
}

export interface GanttWeekendBand {
  left: number;
  width: number;
}

export interface GanttRow {
  milestone: Milestone;
  startDate: string;
  endDate: string;
  /** Inclusive calendar day count from startDate through endDate. */
  durationDays: number;
  /** Hierarchy depth; top-level nodes are 0. */
  depth: number;
  /** Parent ids from the root to the immediate parent. */
  ancestorIds: string[];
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
  zoom: GanttZoom;
  domainStart: string;
  domainEnd: string;
  totalDays: number;
  rows: GanttRow[];
  ticks: GanttTick[];
  groups: GanttGroup[];
  weekends: GanttWeekendBand[];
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

function buildGroups(
  domainStart: string,
  domainEnd: string,
  totalDays: number,
  pctOf: (date: string) => number,
): GanttGroup[] {
  const groups: GanttGroup[] = [];
  const start = parseISODate(domainStart);
  const end = parseISODate(domainEnd);

  if (totalDays > 730) {
    let year = start.getFullYear();
    const endYear = end.getFullYear();
    while (year <= endYear) {
      const bandStart = `${year}-01-01` < domainStart ? domainStart : `${year}-01-01`;
      const nextYearStart = `${year + 1}-01-01`;
      const bandEnd = nextYearStart > domainEnd ? domainEnd : nextYearStart;
      const left = roundPct(pctOf(bandStart));
      const right = roundPct(pctOf(bandEnd));
      groups.push({
        key: String(year),
        label: `${year}年`,
        left,
        width: roundPct(Math.max(0, right - left)),
      });
      year += 1;
    }
    return groups;
  }

  let year = start.getFullYear();
  let month = start.getMonth();
  const endYear = end.getFullYear();
  const endMonth = end.getMonth();
  const pad2 = (value: number) => String(value).padStart(2, '0');

  while (year < endYear || (year === endYear && month <= endMonth)) {
    const monthStart = `${year}-${pad2(month + 1)}-01`;
    const nextMonth = month === 11 ? 0 : month + 1;
    const nextYear = month === 11 ? year + 1 : year;
    const nextMonthStart = `${nextYear}-${pad2(nextMonth + 1)}-01`;
    const bandStart = monthStart < domainStart ? domainStart : monthStart;
    const bandEnd = nextMonthStart > domainEnd ? domainEnd : nextMonthStart;
    const left = roundPct(pctOf(bandStart));
    const right = roundPct(pctOf(bandEnd));
    groups.push({
      key: `${year}-${pad2(month + 1)}`,
      label: `${year}年${month + 1}月`,
      left,
      width: roundPct(Math.max(0, right - left)),
    });
    year = nextYear;
    month = nextMonth;
  }
  return groups;
}

function buildWeekends(
  domainStart: string,
  spanDays: number,
  totalDays: number,
  zoom: GanttZoom,
  pctOf: (date: string) => number,
): GanttWeekendBand[] {
  if ((zoom !== 'day' && zoom !== 'week') || totalDays > 180) return [];
  const bands: GanttWeekendBand[] = [];
  let offset = 0;
  while (offset <= spanDays) {
    const date = addDays(domainStart, offset);
    const day = parseISODate(date).getDay();
    if (day === 6 || day === 0) {
      const startOffset = offset;
      let endOffset = offset + 1;
      if (day === 6 && endOffset <= spanDays) {
        const nextDay = parseISODate(addDays(domainStart, endOffset)).getDay();
        if (nextDay === 0) endOffset += 1;
      }
      const left = roundPct(pctOf(addDays(domainStart, startOffset)));
      const right = roundPct(pctOf(addDays(domainStart, Math.min(endOffset, totalDays))));
      const width = roundPct(Math.max(0, right - left));
      if (width > 0) bands.push({ left, width });
      offset = endOffset;
      continue;
    }
    offset += 1;
  }
  return bands;
}

function buildFitTicks(
  domainStart: string,
  spanDays: number,
  pctOf: (date: string) => number,
): GanttTick[] {
  let step =
    DAY_STEPS.find((candidate) => Math.ceil(spanDays / candidate) <= MAX_TICKS) ??
    DAY_STEPS[DAY_STEPS.length - 1];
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
  return ticks;
}

function buildZoomTicks(
  domainStart: string,
  domainEnd: string,
  spanDays: number,
  zoom: GanttZoom,
  pctOf: (date: string) => number,
): GanttTick[] {
  if (zoom === 'fit' || spanDays === 0) {
    return buildFitTicks(domainStart, spanDays, pctOf);
  }
  const ticks: GanttTick[] = [];
  const push = (date: string, label: string) => {
    const pct = roundPct(pctOf(date));
    ticks.push({
      date,
      pct,
      label,
      align: pct <= 3 ? 'start' : pct >= 97 ? 'end' : 'center',
    });
  };

  if (zoom === 'day') {
    const step = spanDays > 140 ? 3 : spanDays > 90 ? 2 : 1;
    for (let offset = 0; offset <= spanDays; offset += step) {
      const date = addDays(domainStart, offset);
      const parsed = parseISODate(date);
      const label =
        parsed.getDate() === 1 || offset === 0
          ? formatShortDot(date)
          : String(parsed.getDate()).padStart(2, '0');
      push(date, label);
    }
    return ticks;
  }

  if (zoom === 'week') {
    const step = spanDays > 365 ? 14 : 7;
    const startDate = parseISODate(domainStart);
    const dayOfWeek = startDate.getDay(); // 0=Sun..6=Sat
    const daysToMonday = dayOfWeek === 1 ? 0 : dayOfWeek === 0 ? 1 : 8 - dayOfWeek;
    if (daysToMonday > 0) {
      push(domainStart, formatShortDot(domainStart));
    }
    for (let offset = daysToMonday; offset <= spanDays; offset += step) {
      const date = addDays(domainStart, offset);
      push(date, formatShortDot(date));
    }
    return ticks;
  }

  // Month zoom: 1st and 15th of each month (or 1st only for > 300 days).
  const dense = spanDays <= 300;
  const start = parseISODate(domainStart);
  const end = parseISODate(domainEnd);
  const pad2 = (value: number) => String(value).padStart(2, '0');
  let year = start.getFullYear();
  let month = start.getMonth();
  const endYear = end.getFullYear();
  const endMonth = end.getMonth();
  let addedFirst = false;

  while (year < endYear || (year === endYear && month <= endMonth)) {
    const first = `${year}-${pad2(month + 1)}-01`;
    const mid = `${year}-${pad2(month + 1)}-15`;
    if (first >= domainStart && first <= domainEnd) {
      push(first, `${month + 1}月`);
      addedFirst = true;
    } else if (!addedFirst && month === start.getMonth() && year === start.getFullYear()) {
      push(domainStart, formatShortDot(domainStart));
      addedFirst = true;
    }
    if (dense && mid >= domainStart && mid <= domainEnd) {
      push(mid, `${month + 1}.15`);
    }
    if (month === 11) {
      month = 0;
      year += 1;
    } else {
      month += 1;
    }
  }
  if (ticks.length === 0) return buildFitTicks(domainStart, spanDays, pctOf);
  return ticks;
}

function timelineWidthForZoom(totalDays: number, zoom: GanttZoom): number {
  switch (zoom) {
    case 'day':
      return Math.max(880, Math.min(6400, Math.round(totalDays * 30)));
    case 'week':
      return Math.max(760, Math.min(4800, Math.round(totalDays * 16)));
    case 'month':
      return Math.max(680, Math.min(3600, Math.round(totalDays * 7)));
    case 'fit':
    default:
      return Math.max(560, Math.min(2400, Math.round(totalDays * 4.5)));
  }
}

/**
 * Shift or resize a milestone date range in days, keeping startDate <= dueDate.
 */
export function shiftGanttDates(
  startDate: string,
  endDate: string,
  mode: 'move' | 'resize-start' | 'resize-end',
  deltaDays: number,
): { startDate: string; dueDate: string } {
  const safeDelta = Math.round(deltaDays);
  if (safeDelta === 0) return { startDate, dueDate: endDate };
  if (mode === 'move') {
    return {
      startDate: addDays(startDate, safeDelta),
      dueDate: addDays(endDate, safeDelta),
    };
  }
  if (mode === 'resize-start') {
    const nextStart = addDays(startDate, safeDelta);
    return {
      startDate: nextStart > endDate ? endDate : nextStart,
      dueDate: endDate,
    };
  }
  const nextEnd = addDays(endDate, safeDelta);
  return {
    startDate,
    dueDate: nextEnd < startDate ? startDate : nextEnd,
  };
}

/**
 * Build everything the Gantt view needs from a project: a shared date domain,
 * bar offsets/widths, calendar group headers, readable ticks, optional weekend
 * shading, a today marker, and a drawing width matched to the active zoom mode.
 */
export function buildGanttModel(
  project: Project,
  reference = todayISO(),
  options: GanttBuildOptions = {},
): GanttModel {
  const zoom: GanttZoom = options.zoom ?? 'fit';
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

  const rows: GanttRow[] = ranges.map(
    ({ milestone, startDate, depth, ancestorIds, hasChildren, childCount }) => {
      const startPct = pctOf(startDate);
      const duePct = pctOf(milestone.dueDate);
      const attention = milestoneAttention(milestone, reference);
      return {
        milestone,
        startDate,
        endDate: milestone.dueDate,
        durationDays: Math.max(1, daysBetween(startDate, milestone.dueDate) + 1),
        depth,
        ancestorIds,
        hasChildren,
        childCount,
        left: roundPct(startPct),
        width: roundPct(Math.max(0, duePct - startPct)),
        overdue: attention.overdue,
        overdueDays: attention.overdueDays,
      };
    },
  );

  const ticks = buildZoomTicks(domainStart, domainEnd, spanDays, zoom, pctOf);
  const groups = buildGroups(domainStart, domainEnd, totalDays, pctOf);
  const weekends = buildWeekends(domainStart, spanDays, totalDays, zoom, pctOf);

  const todayPct =
    reference >= domainStart && reference <= domainEnd ? roundPct(pctOf(reference)) : null;

  return {
    zoom,
    domainStart,
    domainEnd,
    totalDays,
    rows,
    ticks,
    groups,
    weekends,
    todayPct,
    timelineWidth: timelineWidthForZoom(totalDays, zoom),
  };
}
