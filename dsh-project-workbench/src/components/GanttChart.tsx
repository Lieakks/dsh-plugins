import { Fragment, useMemo, type CSSProperties } from 'react';
import { MILESTONE_STATUS_LABELS } from '../constants';
import { formatDotDate } from '../lib/format';
import { buildGanttModel } from '../lib/gantt';
import type { Project } from '../types';

interface GanttChartProps {
  project: Project;
}

/**
 * Time-scaled Gantt view of the project's milestones.
 *
 * Each milestone is a bar from its (resolved) start date to its due date, filled
 * according to progress. Row labels remain sticky while the timeline scrolls
 * horizontally; the timeline visuals are hidden from assistive technology because
 * the same dates, status, and progress are written in the row labels.
 */
export function GanttChart({ project }: GanttChartProps) {
  const model = useMemo(() => buildGanttModel(project), [project]);
  const style = { '--gantt-timeline-w': `${model.timelineWidth}px` } as CSSProperties;
  const todayAlign =
    model.todayPct === null ? null : model.todayPct <= 5 ? 'start' : model.todayPct >= 95 ? 'end' : 'center';

  return (
    <div className="htw-gantt" role="group" aria-label="节点甘特图：按时间轴展示节点起止日期与完成度">
      <div
        className="htw-gantt-scroll"
        role="region"
        aria-label="甘特图时间轴，可横向滚动"
        tabIndex={0}
      >
        <div className="htw-gantt-board" style={style}>
          <div className="htw-gantt-corner" aria-hidden="true">
            节点 / 时间
          </div>
          <div className="htw-gantt-scale" aria-hidden="true">
            {model.ticks.map((tick) => (
              <span
                key={`${tick.date}-${tick.pct}`}
                className={`htw-gantt-tick htw-gantt-tick-${tick.align}`}
                style={{ left: `${tick.pct}%` }}
              >
                {tick.label}
              </span>
            ))}
            {model.todayPct !== null && todayAlign !== null ? (
              <span
                className={`htw-gantt-today-tag htw-gantt-today-tag-${todayAlign}`}
                style={{ left: `${model.todayPct}%` }}
              >
                今天
              </span>
            ) : null}
          </div>

          {model.rows.map((row) => {
            const { milestone, startDate, endDate, depth, hasChildren, childCount } = row;
            const status = milestone.status;
            const period = `${formatDotDate(startDate)} 至 ${formatDotDate(endDate)}`;
            return (
              <Fragment key={milestone.id}>
                <div
                  className={`htw-gantt-label${hasChildren ? ' htw-gantt-label-parent' : ''}`}
                  style={{ '--gantt-depth': Math.min(depth, 5) } as CSSProperties}
                  title={`${milestone.title}${hasChildren ? `（含 ${childCount} 个子节点）` : ''}｜${period}｜${MILESTONE_STATUS_LABELS[status]}｜进度 ${milestone.progress}%${
                    row.overdue ? `｜逾期 ${row.overdueDays} 天` : ''
                  }`}
                >
                  <div className="htw-gantt-label-top">
                    <span
                      className={`htw-status-dot htw-status-dot-${status}`}
                      aria-hidden="true"
                    />
                    <strong className="htw-gantt-title">{milestone.title}</strong>
                    <span className="htw-gantt-percent">
                      <span className="htw-sr-only">进度 </span>
                      {milestone.progress}%
                    </span>
                  </div>
                  <div className="htw-gantt-label-meta">
                    <span>{MILESTONE_STATUS_LABELS[status]}</span>
                    <span className="htw-gantt-range">
                      {formatDotDate(startDate)} – {formatDotDate(endDate)}
                    </span>
                    {hasChildren ? (
                      <span className="htw-gantt-rollup">含 {childCount} 个子节点 · 自动汇总</span>
                    ) : null}
                    {row.overdue ? (
                      <span className="htw-gantt-overdue">逾期 {row.overdueDays} 天</span>
                    ) : null}
                  </div>
                </div>

                <div className="htw-gantt-timeline" aria-hidden="true">
                  {model.ticks.map((tick) => (
                    <span
                      key={`${tick.date}-${tick.pct}`}
                      className="htw-gantt-line"
                      style={{ left: `${tick.pct}%` }}
                    />
                  ))}
                  {model.todayPct !== null ? (
                    <span
                      className="htw-gantt-today-line"
                      style={{ left: `min(${model.todayPct}%, calc(100% - 1px))` }}
                    />
                  ) : null}
                  <span
                    className={`htw-gantt-bar htw-gantt-bar-${status}`}
                    style={{
                      left: `min(${row.left}%, calc(100% - 14px))`,
                      width: `${row.width}%`,
                    }}
                    title={`${milestone.title}｜${period}｜${MILESTONE_STATUS_LABELS[status]}｜进度 ${milestone.progress}%`}
                  >
                    <span className="htw-gantt-fill" style={{ width: `${milestone.progress}%` }} />
                  </span>
                </div>
              </Fragment>
            );
          })}
        </div>
      </div>
      <p className="htw-sr-only">
        {model.todayPct !== null
          ? '时间轴上的高亮竖线标记今天。'
          : '今天不在此甘特图展示的时间范围内。'}
      </p>
    </div>
  );
}
