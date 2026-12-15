import { useId, useMemo } from 'react';
import type { Project } from '../types';
import { clamp, daysBetween, formatAxisDate, formatMonthDay, todayISO } from '../lib/format';

interface ProgressChartProps {
  project: Project;
}

const WIDTH = 760;
const HEIGHT = 286;
const PADDING = { top: 22, right: 26, bottom: 38, left: 44 };
const PLOT_WIDTH = WIDTH - PADDING.left - PADDING.right;
const PLOT_HEIGHT = HEIGHT - PADDING.top - PADDING.bottom;

interface ChartPoint {
  date: string;
  percent: number;
}

export function ProgressChart({ project }: ProgressChartProps) {
  const gradientId = `chart-area-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const chart = useMemo(() => {
    const today = todayISO();
    const snapshots = [...project.snapshots]
      .filter((snapshot) => snapshot.date)
      .sort((a, b) => a.date.localeCompare(b.date));
    const allDates = [project.startDate, project.endDate, today, ...snapshots.map((snapshot) => snapshot.date)];
    const domainStart = allDates.reduce((earliest, date) => (date < earliest ? date : earliest), allDates[0]);
    const domainEnd = allDates.reduce((latest, date) => (date > latest ? date : latest), allDates[0]);
    const span = Math.max(daysBetween(domainStart, domainEnd), 1);
    const pointCount = snapshots.length;

    const x = (date: string) => PADDING.left + (daysBetween(domainStart, date) / span) * PLOT_WIDTH;
    const y = (percent: number) =>
      PADDING.top + (1 - clamp(percent, 0, 100) / 100) * PLOT_HEIGHT;

    const actual: ChartPoint[] = snapshots.map((snapshot) => ({
      date: snapshot.date,
      percent: snapshot.percent,
    }));

    const linePath = actual
      .map((point, index) => `${index === 0 ? 'M' : 'L'} ${x(point.date).toFixed(1)} ${y(point.percent).toFixed(1)}`)
      .join(' ');
    const baseline = y(0);
    const areaPath =
      actual.length > 1
        ? `${linePath} L ${x(actual[actual.length - 1].date).toFixed(1)} ${baseline.toFixed(1)} L ${x(actual[0].date).toFixed(1)} ${baseline.toFixed(1)} Z`
        : '';
    const plannedStart = { x: x(project.startDate), y: y(0) };
    const plannedEnd = { x: x(project.endDate), y: y(100) };

    const dateLabels: Array<{ date: string; x: number; align: 'start' | 'middle' | 'end' }> = [];
    const candidates: Array<{ date: string; align: 'start' | 'middle' | 'end' }> = [
      { date: domainStart, align: 'start' },
      { date: domainEnd, align: 'end' },
    ];
    for (const candidate of candidates) {
      const candidateX = x(candidate.date);
      const collides = dateLabels.some((label) => Math.abs(label.x - candidateX) < 58);
      if (!collides) dateLabels.push({ date: candidate.date, x: candidateX, align: candidate.align });
    }

    const last = actual[actual.length - 1] ?? null;
    const lastX = last ? x(last.date) : null;
    const lastY = last ? y(last.percent) : null;
    const lastLabel = last && lastX !== null && lastY !== null
      ? {
          x: clamp(lastX - 25, PADDING.left, WIDTH - PADDING.right - 50),
          y: lastY < PADDING.top + 42 ? lastY + 16 : lastY - 34,
          label: `${last.percent}%`,
        }
      : null;

    return {
      today,
      x,
      y,
      actual,
      linePath,
      areaPath,
      baseline,
      plannedStart,
      plannedEnd,
      dateLabels,
      todayX: x(today),
      last,
      lastX,
      lastY,
      lastLabel,
      pointCount,
    };
  }, [project.endDate, project.snapshots, project.startDate]);

  const gridValues = [0, 25, 50, 75, 100];
  const todayInDomain = chart.todayX >= PADDING.left - 1 && chart.todayX <= WIDTH - PADDING.right + 1;
  const finalPercent = chart.last?.percent ?? 0;

  return (
    <div className="htw-chart-scroll">
      <svg
        className="htw-progress-chart"
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        role="img"
        aria-label={`进度走势图：当前实际进度 ${finalPercent}%，计划基线到期为 100%，最近记录日期 ${chart.last ? formatMonthDay(chart.last.date) : '暂无'}`}
      >
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--dsw-alias-brand-primary)" stopOpacity="0.16" />
            <stop offset="100%" stopColor="var(--dsw-alias-brand-primary)" stopOpacity="0" />
          </linearGradient>
        </defs>

        {gridValues.map((value) => {
          const gridY = chart.y(value);
          return (
            <g key={value}>
              <line
                x1={PADDING.left}
                y1={gridY}
                x2={WIDTH - PADDING.right}
                y2={gridY}
                className="htw-chart-grid-line"
              />
              <text x={PADDING.left - 10} y={gridY + 4} textAnchor="end" className="htw-chart-axis-text">
                {value}%
              </text>
            </g>
          );
        })}

        {chart.dateLabels.map((label) => (
          <text
            key={`${label.date}-${label.align}`}
            x={label.x}
            y={HEIGHT - 12}
            textAnchor={label.align}
            className="htw-chart-axis-text"
          >
            {formatAxisDate(label.date)}
          </text>
        ))}

        {todayInDomain ? (
          <g>
            <line
              x1={chart.todayX}
              y1={PADDING.top}
              x2={chart.todayX}
              y2={chart.baseline}
              className="htw-chart-today-line"
            />
            <rect
              x={clamp(chart.todayX - 19, PADDING.left, WIDTH - PADDING.right - 38)}
              y={PADDING.top - 19}
              width="38"
              height="18"
              rx="9"
              className="htw-chart-today-tag"
            />
            <text
              x={clamp(chart.todayX - 19, PADDING.left, WIDTH - PADDING.right - 38) + 19}
              y={PADDING.top - 6}
              textAnchor="middle"
              className="htw-chart-today-text"
            >
              今天
            </text>
          </g>
        ) : null}

        {chart.areaPath ? <path d={chart.areaPath} fill={`url(#${gradientId})`} /> : null}

        <line
          x1={chart.plannedStart.x}
          y1={chart.plannedStart.y}
          x2={chart.plannedEnd.x}
          y2={chart.plannedEnd.y}
          className="htw-chart-planned-line"
        />

        {chart.linePath ? <path d={chart.linePath} className="htw-chart-actual-line" /> : null}

        {chart.actual.map((point, index) => {
          const isLast = index === chart.actual.length - 1;
          return (
            <g key={`${point.date}-${index}`}>
              {isLast ? (
                <circle
                  cx={chart.x(point.date)}
                  cy={chart.y(point.percent)}
                  r="9"
                  className="htw-chart-point-halo"
                />
              ) : null}
              <circle
                cx={chart.x(point.date)}
                cy={chart.y(point.percent)}
                r={isLast ? 4.6 : 3.2}
                className="htw-chart-point"
              >
                <title>{`${formatMonthDay(point.date)} · 实际进度 ${point.percent}%`}</title>
              </circle>
            </g>
          );
        })}

        {chart.lastLabel ? (
          <g className="htw-chart-last-label">
            <rect
              x={chart.lastLabel.x}
              y={chart.lastLabel.y}
              width="50"
              height="24"
              rx="12"
              className="htw-chart-last-tag"
            />
            <text
              x={chart.lastLabel.x + 25}
              y={chart.lastLabel.y + 16}
              textAnchor="middle"
              className="htw-chart-last-text"
            >
              {chart.lastLabel.label}
            </text>
          </g>
        ) : null}
      </svg>
    </div>
  );
}
