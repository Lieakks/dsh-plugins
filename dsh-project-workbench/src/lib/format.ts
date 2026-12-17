const MS_PER_DAY = 24 * 60 * 60 * 1000;

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

/** Convert a Date to a local YYYY-MM-DD string (never through UTC, to avoid date shifts). */
export function toISODate(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function parseUTC(iso: string): number {
  const [year, month, day] = iso.split('-').map(Number);
  if (!year || !month || !day) return Number.NaN;
  return Date.UTC(year, month - 1, day);
}

export function parseISODate(iso: string): Date {
  const [year, month, day] = iso.split('-').map(Number);
  return new Date(year, (month || 1) - 1, day || 1);
}

export function todayISO(): string {
  return toISODate(new Date());
}

export function addDays(iso: string, days: number): string {
  const [year, month, day] = iso.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day + days));
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
}

export function addDaysToDate(date: Date, days: number): Date {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
}

/** Whole days from `from` to `to`. Positive when `to` is later. */
export function daysBetween(from: string, to: string): number {
  return Math.round((parseUTC(to) - parseUTC(from)) / MS_PER_DAY);
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

export function formatMonthDay(iso: string): string {
  if (!iso) return '—';
  const date = parseISODate(iso);
  return `${date.getMonth() + 1}月${date.getDate()}日`;
}

export function formatFullDate(iso: string): string {
  if (!iso) return '—';
  const date = parseISODate(iso);
  return `${date.getMonth() + 1}月${date.getDate()}日`;
}

export function formatYearDate(iso: string): string {
  if (!iso) return '—';
  const date = parseISODate(iso);
  return `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日`;
}

/** Compact dotted date: 2026.12.20 */
export function formatDotDate(iso: string): string {
  if (!iso) return '—';
  const date = parseISODate(iso);
  return `${date.getFullYear()}.${pad(date.getMonth() + 1)}.${pad(date.getDate())}`;
}

/** Short dotted date without year: 12.20 */
export function formatShortDot(iso: string): string {
  if (!iso) return '—';
  const date = parseISODate(iso);
  return `${pad(date.getMonth() + 1)}.${pad(date.getDate())}`;
}

export function formatDateRange(start: string, end: string): string {
  return `${formatDotDate(start)} — ${formatDotDate(end)}`;
}

export function weekdayLabel(date: Date): string {
  const names = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  return names[date.getDay()];
}

export function formatTopbarDate(date = new Date()): string {
  return `${date.getMonth() + 1}月${date.getDate()}日 · ${weekdayLabel(date)}`;
}

export interface DeadlineInfo {
  days: number;
  label: string;
  tone: 'overdue' | 'today' | 'soon' | 'normal' | 'done';
}

/** Human-friendly deadline relative to today. */
export function getDeadlineInfo(iso: string, completed = false, reference = todayISO()): DeadlineInfo {
  if (completed) return { days: 0, label: '已完成', tone: 'done' };
  const days = daysBetween(reference, iso);
  if (days < 0) return { days, label: `逾期 ${Math.abs(days)} 天`, tone: 'overdue' };
  if (days === 0) return { days, label: '今天到期', tone: 'today' };
  if (days <= 7) return { days, label: `还有 ${days} 天`, tone: 'soon' };
  return { days, label: `还有 ${days} 天`, tone: 'normal' };
}

/** "12.20" for chart axes. */
export function formatAxisDate(iso: string): string {
  return formatShortDot(iso);
}

export function formatRelativeUpdate(iso: string): string {
  const days = daysBetween(iso, todayISO());
  if (days <= 0) return '今天更新';
  if (days === 1) return '昨天更新';
  if (days < 7) return `${days} 天前更新`;
  return `${formatMonthDay(iso)}更新`;
}
