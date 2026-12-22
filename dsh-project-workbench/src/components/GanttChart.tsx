import {
  Fragment,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import {
  ArrowLeftRight,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Crosshair,
  ListPlus,
  Minus,
  Pencil,
  Plus,
  ShieldAlert,
} from 'lucide-react';
import { MILESTONE_STATUS_LABELS } from '../constants';
import { clamp, daysBetween, formatDotDate, formatShortDot } from '../lib/format';
import { buildGanttModel, shiftGanttDates, type GanttRow, type GanttZoom } from '../lib/gantt';
import { parentDateMismatch, riskScore, todoAttention, type ParentDateMismatch } from '../lib/project';
import type { Milestone, Project, Risk } from '../types';

export interface GanttChartProps {
  project: Project;
  zoom?: GanttZoom;
  onZoomChange?: (zoom: GanttZoom) => void;
  onEditMilestone?: (milestone: Milestone) => void;
  onRescheduleMilestone?: (id: string, dates: { startDate: string; dueDate: string }) => void;
  onUpdateProgress?: (id: string, progress: number) => void;
  onAlignParentDates?: (id: string) => void;
  onAddMilestone?: (parentId?: string | null) => void;
}

type GanttFilter = 'all' | 'active' | 'attention';
type DragMode = 'move' | 'resize-start' | 'resize-end';

interface DragState {
  milestoneId: string;
  mode: DragMode;
  pointerId: number;
  startX: number;
  trackWidth: number;
  originStart: string;
  originEnd: string;
  deltaDays: number;
  moved: boolean;
}

interface TooltipState {
  row: GanttRow;
  x: number;
  y: number;
  placeBelow: boolean;
}

interface LinkedRiskSummary {
  count: number;
  hasHigh: boolean;
  items: Risk[];
}

interface LinkedTodoSummary {
  count: number;
  hasOverdue: boolean;
}

const ZOOM_OPTIONS: Array<{ id: GanttZoom; label: string }> = [
  { id: 'fit', label: '适配' },
  { id: 'month', label: '月' },
  { id: 'week', label: '周' },
  { id: 'day', label: '日' },
];

const DRAG_THRESHOLD_PX = 4;

/**
 * Interactive, time-scaled Gantt chart for project milestones.
 *
 * Supports persisted zoom presets, two-tier calendar headers, tree collapse/expand,
 * status filters, jump-to-today, synchronized row hover, linked risk/todo badges,
 * parent child-envelope alignment, inline leaf progress quick-edit, rich tooltips,
 * click-to-edit, timeline pan, and pointer drag to move or resize bars.
 */
export function GanttChart({
  project,
  zoom: controlledZoom,
  onZoomChange,
  onEditMilestone,
  onRescheduleMilestone,
  onUpdateProgress,
  onAlignParentDates,
  onAddMilestone,
}: GanttChartProps) {
  const [internalZoom, setInternalZoom] = useState<GanttZoom>('fit');
  const zoom = controlledZoom ?? internalZoom;
  const setZoom = onZoomChange ?? setInternalZoom;

  const [filter, setFilter] = useState<GanttFilter>('all');
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [drag, setDrag] = useState<DragState | null>(null);
  const [tooltip, setTooltip] = useState<TooltipState | null>(null);
  const [progressEditId, setProgressEditId] = useState<string | null>(null);

  const rootRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<DragState | null>(null);
  const panRef = useRef<{ pointerId: number; startX: number; scrollLeft: number } | null>(null);
  const didPanRef = useRef(false);

  const model = useMemo(() => buildGanttModel(project, undefined, { zoom }), [project, zoom]);

  const titleById = useMemo(
    () => new Map(project.milestones.map((milestone) => [milestone.id, milestone.title])),
    [project.milestones],
  );

  const linkedRisksByMilestone = useMemo(() => {
    const map = new Map<string, LinkedRiskSummary>();
    for (const risk of project.risks) {
      if (risk.status === 'closed' || !risk.milestoneId) continue;
      const existing = map.get(risk.milestoneId) ?? { count: 0, hasHigh: false, items: [] };
      existing.count += 1;
      if (riskScore(risk) >= 10) existing.hasHigh = true;
      existing.items.push(risk);
      map.set(risk.milestoneId, existing);
    }
    return map;
  }, [project.risks]);

  const linkedTodosByMilestone = useMemo(() => {
    const map = new Map<string, LinkedTodoSummary>();
    for (const todo of project.todos ?? []) {
      if (todo.completed || !todo.milestoneId) continue;
      const existing = map.get(todo.milestoneId) ?? { count: 0, hasOverdue: false };
      existing.count += 1;
      if (todoAttention(todo).overdue) existing.hasOverdue = true;
      map.set(todo.milestoneId, existing);
    }
    return map;
  }, [project.todos]);

  const mismatchByParent = useMemo(() => {
    const map = new Map<string, ParentDateMismatch>();
    for (const row of model.rows) {
      if (!row.hasChildren) continue;
      const mismatch = parentDateMismatch(project, row.milestone.id);
      if (mismatch) map.set(row.milestone.id, mismatch);
    }
    return map;
  }, [model.rows, project]);

  const parentIds = useMemo(
    () => model.rows.filter((row) => row.hasChildren).map((row) => row.milestone.id),
    [model.rows],
  );
  const allCollapsed = parentIds.length > 0 && parentIds.every((id) => collapsed.has(id));

  const filterCounts = useMemo(() => {
    let active = 0;
    let attention = 0;
    for (const row of model.rows) {
      if (row.milestone.status !== 'completed') active += 1;
      if (row.overdue || row.milestone.status === 'delayed') attention += 1;
    }
    return { all: model.rows.length, active, attention };
  }, [model.rows]);

  const visibleRows = useMemo(() => {
    if (filter === 'active') {
      return model.rows.filter((row) => row.milestone.status !== 'completed');
    }
    if (filter === 'attention') {
      return model.rows.filter((row) => row.overdue || row.milestone.status === 'delayed');
    }
    if (collapsed.size === 0) return model.rows;
    return model.rows.filter((row) => !row.ancestorIds.some((id) => collapsed.has(id)));
  }, [collapsed, filter, model.rows]);

  // Cancel active drag cleanly on Escape.
  useEffect(() => {
    if (!drag) return;
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        dragRef.current = null;
        setDrag(null);
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [drag]);

  // Close inline progress popover on outside pointer down or Escape.
  useEffect(() => {
    if (!progressEditId) return;
    function handlePointerDown(event: PointerEvent) {
      const target = event.target as HTMLElement | null;
      if (target?.closest('.htw-gantt-progress-popover, .htw-gantt-percent-btn')) return;
      setProgressEditId(null);
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') setProgressEditId(null);
    }
    document.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [progressEditId]);

  useEffect(() => {
    setTooltip(null);
    setProgressEditId(null);
  }, [project.id, zoom, filter]);

  const timelineStyle = (
    zoom === 'fit'
      ? { '--gantt-timeline-w': '460px' }
      : { '--gantt-timeline-w': `${model.timelineWidth}px` }
  ) as CSSProperties;

  const todayAlign =
    model.todayPct === null ? null : model.todayPct <= 5 ? 'start' : model.todayPct >= 95 ? 'end' : 'center';

  function toggleCollapsed(id: string) {
    setCollapsed((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleCollapseAll() {
    setCollapsed(allCollapsed ? new Set() : new Set(parentIds));
  }

  function jumpToToday() {
    const container = scrollRef.current;
    if (!container || model.todayPct === null) return;
    const scale = container.querySelector('.htw-gantt-scale') as HTMLElement | null;
    if (!scale) return;
    const labelWidth = scale.offsetLeft;
    const todayX = labelWidth + (model.todayPct / 100) * scale.offsetWidth;
    const visibleTimelineCenter = labelWidth + (container.clientWidth - labelWidth) / 2;
    const targetLeft = Math.max(0, todayX - visibleTimelineCenter);
    container.scrollTo({ left: targetLeft, behavior: 'smooth' });
  }

  function updateTooltip(row: GanttRow, target: HTMLElement, rowIndex: number) {
    if (dragRef.current || progressEditId) return;
    const root = rootRef.current;
    if (!root) return;
    const rootRect = root.getBoundingClientRect();
    const barRect = target.getBoundingClientRect();
    const tooltipWidth = 276;
    const rawX = barRect.left - rootRect.left + barRect.width / 2;
    const x = clamp(
      rawX,
      tooltipWidth / 2 + 8,
      Math.max(tooltipWidth / 2 + 8, rootRect.width - tooltipWidth / 2 - 8),
    );
    const placeBelow = rowIndex < 2;
    const y = placeBelow ? barRect.bottom - rootRect.top + 8 : barRect.top - rootRect.top - 8;
    setTooltip({ row, x, y, placeBelow });
  }

  function computePreview(row: GanttRow): {
    startDate: string;
    endDate: string;
    durationDays: number;
    left: number;
    width: number;
    isDragging: boolean;
  } {
    if (!drag || drag.milestoneId !== row.milestone.id || !drag.moved) {
      return {
        startDate: row.startDate,
        endDate: row.endDate,
        durationDays: row.durationDays,
        left: row.left,
        width: row.width,
        isDragging: false,
      };
    }
    const shifted = shiftGanttDates(drag.originStart, drag.originEnd, drag.mode, drag.deltaDays);
    const startPct = (daysBetween(model.domainStart, shifted.startDate) / model.totalDays) * 100;
    const endPct = (daysBetween(model.domainStart, shifted.dueDate) / model.totalDays) * 100;
    return {
      startDate: shifted.startDate,
      endDate: shifted.dueDate,
      durationDays: Math.max(1, daysBetween(shifted.startDate, shifted.dueDate) + 1),
      left: clamp(startPct, 0, 100),
      width: Math.max(0, clamp(endPct, 0, 100) - clamp(startPct, 0, 100)),
      isDragging: true,
    };
  }

  function beginBarDrag(
    event: ReactPointerEvent<HTMLElement>,
    row: GanttRow,
    mode: DragMode,
  ) {
    if (event.button !== 0 || !onRescheduleMilestone) return;
    event.stopPropagation();
    const track = event.currentTarget.closest('.htw-gantt-timeline') as HTMLElement | null;
    if (!track) return;
    const trackWidth = track.getBoundingClientRect().width;
    if (trackWidth <= 0) return;
    const initial: DragState = {
      milestoneId: row.milestone.id,
      mode,
      pointerId: event.pointerId,
      startX: event.clientX,
      trackWidth,
      originStart: row.startDate,
      originEnd: row.endDate,
      deltaDays: 0,
      moved: false,
    };
    dragRef.current = initial;
    setDrag(initial);
    setTooltip(null);
    setProgressEditId(null);
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function moveBarDrag(event: ReactPointerEvent<HTMLElement>) {
    const active = dragRef.current;
    if (!active || active.pointerId !== event.pointerId) return;
    const dx = event.clientX - active.startX;
    const moved = active.moved || Math.abs(dx) >= DRAG_THRESHOLD_PX;
    if (!moved) return;
    const deltaDays = Math.round((dx / active.trackWidth) * model.totalDays);
    if (active.moved && deltaDays === active.deltaDays) return;
    const next: DragState = { ...active, moved: true, deltaDays };
    dragRef.current = next;
    setDrag(next);
  }

  function endBarDrag(event: ReactPointerEvent<HTMLElement>, row: GanttRow) {
    const active = dragRef.current;
    if (!active || active.pointerId !== event.pointerId) return;
    dragRef.current = null;
    setDrag(null);
    try {
      event.currentTarget.releasePointerCapture(event.pointerId);
    } catch {
      // Ignore if capture was already released.
    }
    if (!active.moved) {
      onEditMilestone?.(row.milestone);
      return;
    }
    if (active.deltaDays !== 0 && onRescheduleMilestone) {
      const nextDates = shiftGanttDates(
        active.originStart,
        active.originEnd,
        active.mode,
        active.deltaDays,
      );
      if (nextDates.startDate !== active.originStart || nextDates.dueDate !== active.originEnd) {
        onRescheduleMilestone(row.milestone.id, nextDates);
      }
    }
  }

  function cancelBarDrag() {
    if (!dragRef.current) return;
    dragRef.current = null;
    setDrag(null);
  }

  function beginPan(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || dragRef.current) return;
    const container = scrollRef.current;
    if (!container || container.scrollWidth <= container.clientWidth + 2) return;
    const target = event.target as HTMLElement;
    if (target.closest('.htw-gantt-bar, button, a, .htw-gantt-progress-popover')) return;
    panRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      scrollLeft: container.scrollLeft,
    };
    didPanRef.current = false;
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function movePan(event: ReactPointerEvent<HTMLDivElement>) {
    const active = panRef.current;
    const container = scrollRef.current;
    if (!active || !container || active.pointerId !== event.pointerId) return;
    const dx = event.clientX - active.startX;
    if (Math.abs(dx) >= 3) didPanRef.current = true;
    container.scrollLeft = active.scrollLeft - dx;
  }

  function endPan(event: ReactPointerEvent<HTMLDivElement>) {
    const active = panRef.current;
    if (!active || active.pointerId !== event.pointerId) return;
    panRef.current = null;
    try {
      event.currentTarget.releasePointerCapture(event.pointerId);
    } catch {
      // Ignore if capture was already released.
    }
  }

  const interactive = Boolean(onEditMilestone || onRescheduleMilestone);
  const canDrag = Boolean(onRescheduleMilestone);
  const tooltipRisk = tooltip ? linkedRisksByMilestone.get(tooltip.row.milestone.id) : undefined;
  const tooltipTodo = tooltip ? linkedTodosByMilestone.get(tooltip.row.milestone.id) : undefined;

  return (
    <div
      ref={rootRef}
      className={`htw-gantt htw-gantt-zoom-${zoom}${drag?.moved ? ' htw-is-dragging' : ''}`}
      role="group"
      aria-label="节点甘特图：按时间轴展示节点起止日期与完成度"
    >
      <div className="htw-gantt-toolbar">
        <div className="htw-gantt-toolbar-left">
          <div className="htw-gantt-filters" role="group" aria-label="筛选甘特图节点">
            <button
              type="button"
              className={`htw-gantt-chip${filter === 'all' ? ' htw-is-active' : ''}`}
              aria-pressed={filter === 'all'}
              onClick={() => setFilter('all')}
            >
              全部 <span>{filterCounts.all}</span>
            </button>
            <button
              type="button"
              className={`htw-gantt-chip${filter === 'active' ? ' htw-is-active' : ''}`}
              aria-pressed={filter === 'active'}
              onClick={() => setFilter('active')}
            >
              未完成 <span>{filterCounts.active}</span>
            </button>
            <button
              type="button"
              className={`htw-gantt-chip${filter === 'attention' ? ' htw-is-active' : ''}`}
              aria-pressed={filter === 'attention'}
              onClick={() => setFilter('attention')}
            >
              需关注 <span>{filterCounts.attention}</span>
            </button>
          </div>
          {parentIds.length > 0 && filter === 'all' ? (
            <button
              type="button"
              className="htw-gantt-tool-btn"
              onClick={toggleCollapseAll}
              title={allCollapsed ? '展开全部子节点' : '收起全部子节点'}
            >
              {allCollapsed ? <ChevronsUpDown size={13} /> : <ChevronsDownUp size={13} />}
              <span>{allCollapsed ? '展开全部' : '收起全部'}</span>
            </button>
          ) : null}
        </div>

        <div className="htw-gantt-toolbar-right">
          <div className="htw-gantt-zoom" role="group" aria-label="时间轴缩放">
            {ZOOM_OPTIONS.map((option) => (
              <button
                key={option.id}
                type="button"
                className={`htw-gantt-zoom-btn${zoom === option.id ? ' htw-is-active' : ''}`}
                aria-pressed={zoom === option.id}
                onClick={() => setZoom(option.id)}
              >
                {option.label}
              </button>
            ))}
          </div>
          {model.todayPct !== null ? (
            <button
              type="button"
              className="htw-gantt-tool-btn"
              onClick={jumpToToday}
              title="将时间轴定位到今天"
            >
              <Crosshair size={13} />
              <span>今天</span>
            </button>
          ) : null}
          {onAddMilestone ? (
            <button
              type="button"
              className="htw-gantt-tool-btn htw-gantt-add-btn"
              onClick={() => onAddMilestone(null)}
            >
              <Plus size={13} />
              <span>节点</span>
            </button>
          ) : null}
        </div>
      </div>

      <div
        ref={scrollRef}
        className="htw-gantt-scroll"
        role="region"
        aria-label="甘特图时间轴，可横向滚动"
        tabIndex={0}
      >
        <div className="htw-gantt-board" style={timelineStyle}>
          <div className="htw-gantt-corner" aria-hidden="true">
            <span>节点</span>
            <span className="htw-gantt-corner-right">进度</span>
          </div>
          <div className="htw-gantt-header-track" aria-hidden="true">
            <div className="htw-gantt-groups">
              {model.groups.map((group, index) => (
                <span
                  key={group.key}
                  className={`htw-gantt-group${index % 2 === 1 ? ' htw-is-alt' : ''}`}
                  style={{ left: `${group.left}%`, width: `${group.width}%` }}
                  title={group.label}
                >
                  {group.width >= 5 ? group.label : ''}
                </span>
              ))}
            </div>
            <div className="htw-gantt-scale">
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
          </div>

          {visibleRows.length === 0 ? (
            <div className="htw-gantt-empty">
              <span>当前筛选条件下没有节点</span>
              <button
                type="button"
                className="htw-gantt-tool-btn"
                onClick={() => setFilter('all')}
              >
                显示全部节点
              </button>
            </div>
          ) : (
            visibleRows.map((row, rowIndex) => {
              const { milestone, depth, hasChildren, childCount } = row;
              const status = milestone.status;
              const isCollapsed = collapsed.has(milestone.id);
              const isHovered = hoveredId === milestone.id;
              const isEditingProgress = progressEditId === milestone.id;
              const preview = computePreview(row);
              const isPoint = preview.width === 0 && !hasChildren;
              const showLabelInside = !isPoint && !hasChildren && preview.width >= 16;
              const inlineText = hasChildren
                ? ''
                : preview.width >= 26
                  ? `${milestone.title} · ${milestone.progress}%`
                  : `${milestone.progress}%`;
              const parentTitle =
                filter !== 'all' && milestone.parentId ? titleById.get(milestone.parentId) : undefined;
              const linkedRisk = linkedRisksByMilestone.get(milestone.id);
              const linkedTodo = linkedTodosByMilestone.get(milestone.id);
              const mismatch = mismatchByParent.get(milestone.id);
              const envelopeLeft = mismatch
                ? clamp((daysBetween(model.domainStart, mismatch.minStart) / model.totalDays) * 100, 0, 100)
                : 0;
              const envelopeRight = mismatch
                ? clamp((daysBetween(model.domainStart, mismatch.maxDue) / model.totalDays) * 100, 0, 100)
                : 0;
              const period = `${formatDotDate(preview.startDate)} 至 ${formatDotDate(preview.endDate)}`;
              const barLeftExpr = isPoint
                ? `min(${preview.left}%, calc(100% - 7px))`
                : `min(${preview.left}%, calc(100% - 14px))`;
              const barClassNames = [
                'htw-gantt-bar',
                `htw-gantt-bar-${status}`,
                hasChildren ? 'htw-gantt-bar-summary' : '',
                isPoint ? 'htw-gantt-bar-point' : '',
                row.overdue && status !== 'completed' ? 'htw-is-overdue' : '',
                canDrag ? 'htw-is-draggable' : '',
                interactive ? 'htw-is-interactive' : '',
                preview.isDragging ? 'htw-is-dragging' : '',
              ]
                .filter(Boolean)
                .join(' ');

              return (
                <Fragment key={milestone.id}>
                  <div
                    className={[
                      'htw-gantt-label',
                      hasChildren ? 'htw-gantt-label-parent' : '',
                      isHovered ? 'htw-is-hovered' : '',
                      isEditingProgress ? 'htw-is-popover-open' : '',
                    ]
                      .filter(Boolean)
                      .join(' ')}
                    style={{ '--gantt-depth': Math.min(depth, 5) } as CSSProperties}
                    onMouseEnter={() => setHoveredId(milestone.id)}
                    onMouseLeave={() => setHoveredId((current) => (current === milestone.id ? null : current))}
                    title={`${milestone.title}${hasChildren ? `（含 ${childCount} 个子节点）` : ''}｜${period}｜${MILESTONE_STATUS_LABELS[status]}｜进度 ${milestone.progress}%${
                      row.overdue ? `｜逾期 ${row.overdueDays} 天` : ''
                    }`}
                  >
                    <div className="htw-gantt-label-top">
                      {filter === 'all' && hasChildren ? (
                        <button
                          type="button"
                          className="htw-gantt-chevron"
                          aria-expanded={!isCollapsed}
                          aria-label={`${isCollapsed ? '展开' : '收起'}「${milestone.title}」的子节点`}
                          onClick={() => toggleCollapsed(milestone.id)}
                        >
                          {isCollapsed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
                        </button>
                      ) : (
                        <span className="htw-gantt-chevron-spacer" aria-hidden="true" />
                      )}
                      <span
                        className={`htw-status-dot htw-status-dot-${status}`}
                        aria-hidden="true"
                      />
                      {onEditMilestone ? (
                        <button
                          type="button"
                          className="htw-gantt-title-btn"
                          onClick={() => onEditMilestone(milestone)}
                        >
                          {milestone.title}
                        </button>
                      ) : (
                        <strong className="htw-gantt-title">{milestone.title}</strong>
                      )}
                      {onUpdateProgress && !hasChildren ? (
                        <button
                          type="button"
                          className={`htw-gantt-percent-btn${isEditingProgress ? ' htw-is-active' : ''}`}
                          aria-expanded={isEditingProgress}
                          aria-label={`调整「${milestone.title}」进度，当前 ${milestone.progress}%`}
                          title="点击快捷调整进度"
                          onClick={() => {
                            setTooltip(null);
                            setProgressEditId((current) =>
                              current === milestone.id ? null : milestone.id,
                            );
                          }}
                        >
                          {milestone.progress}%
                        </button>
                      ) : (
                        <span className="htw-gantt-percent">
                          <span className="htw-sr-only">进度 </span>
                          {milestone.progress}%
                        </span>
                      )}
                    </div>

                    {isEditingProgress && onUpdateProgress ? (
                      <div
                        className={`htw-gantt-progress-popover${rowIndex >= visibleRows.length - 1 ? ' htw-is-above' : ''}`}
                        role="dialog"
                        aria-label={`快捷调整进度：${milestone.title}`}
                      >
                        <div className="htw-gantt-popover-row">
                          <button
                            type="button"
                            className="htw-gantt-step-btn"
                            aria-label="减少 5%"
                            disabled={milestone.progress <= 0}
                            onClick={() => onUpdateProgress(milestone.id, Math.max(0, milestone.progress - 5))}
                          >
                            <Minus size={12} />
                          </button>
                          <input
                            type="range"
                            className="htw-range htw-gantt-popover-range"
                            min={0}
                            max={100}
                            step={5}
                            value={milestone.progress}
                            aria-label={`${milestone.title} 完成进度`}
                            style={{ ['--fill' as string]: `${milestone.progress}%` }}
                            onChange={(event) => onUpdateProgress(milestone.id, Number(event.target.value))}
                          />
                          <button
                            type="button"
                            className="htw-gantt-step-btn"
                            aria-label="增加 5%"
                            disabled={milestone.progress >= 100}
                            onClick={() => onUpdateProgress(milestone.id, Math.min(100, milestone.progress + 5))}
                          >
                            <Plus size={12} />
                          </button>
                          <strong>{milestone.progress}%</strong>
                        </div>
                        <div className="htw-gantt-popover-presets">
                          {[0, 50, 100].map((preset) => (
                            <button
                              key={preset}
                              type="button"
                              className={`htw-gantt-preset-btn${milestone.progress === preset ? ' htw-is-active' : ''}`}
                              onClick={() => onUpdateProgress(milestone.id, preset)}
                            >
                              {preset}%
                            </button>
                          ))}
                        </div>
                      </div>
                    ) : null}

                    <div className="htw-gantt-label-meta">
                      <span className="htw-gantt-owner">{milestone.owner}</span>
                      <span className="htw-gantt-range">
                        {formatShortDot(preview.startDate)}–{formatShortDot(preview.endDate)}
                      </span>
                      {hasChildren ? (
                        <span className="htw-gantt-rollup">{childCount} 子项</span>
                      ) : null}
                      {row.overdue ? (
                        <span className="htw-gantt-overdue">逾期{row.overdueDays}天</span>
                      ) : null}
                      {linkedRisk ? (
                        <span
                          className={`htw-gantt-micro-badge htw-gantt-badge-risk${linkedRisk.hasHigh ? ' htw-is-high' : ''}`}
                          title={`关联 ${linkedRisk.count} 项未关闭风险`}
                        >
                          <ShieldAlert size={10} aria-hidden="true" />
                          {linkedRisk.count}
                        </span>
                      ) : null}
                      {linkedTodo ? (
                        <span
                          className={`htw-gantt-micro-badge htw-gantt-badge-todo${linkedTodo.hasOverdue ? ' htw-is-overdue' : ''}`}
                          title={`关联 ${linkedTodo.count} 项未完成待办`}
                        >
                          <CheckSquare size={10} aria-hidden="true" />
                          {linkedTodo.count}
                        </span>
                      ) : null}
                      {mismatch && onAlignParentDates ? (
                        <button
                          type="button"
                          className="htw-gantt-align-btn"
                          title="子节点日期超出当前父节点范围，点击一键扩展对齐"
                          onClick={() => onAlignParentDates(milestone.id)}
                        >
                          <ArrowLeftRight size={10} aria-hidden="true" />
                          对齐
                        </button>
                      ) : null}
                      {parentTitle ? (
                        <span className="htw-gantt-parent-hint">上级：{parentTitle}</span>
                      ) : null}
                      {onAddMilestone || onEditMilestone ? (
                        <span className="htw-gantt-row-actions">
                          {onAddMilestone ? (
                            <button
                              type="button"
                              className="htw-gantt-row-btn"
                              aria-label={`为「${milestone.title}」添加子节点`}
                              title="添加子节点"
                              onClick={() => onAddMilestone(milestone.id)}
                            >
                              <ListPlus size={12} />
                            </button>
                          ) : null}
                          {onEditMilestone ? (
                            <button
                              type="button"
                              className="htw-gantt-row-btn"
                              aria-label={`编辑节点：${milestone.title}`}
                              title="编辑节点"
                              onClick={() => onEditMilestone(milestone)}
                            >
                              <Pencil size={11} />
                            </button>
                          ) : null}
                        </span>
                      ) : null}
                    </div>
                  </div>

                  <div
                    className={`htw-gantt-timeline${isHovered ? ' htw-is-hovered' : ''}`}
                    aria-hidden="true"
                    onMouseEnter={() => setHoveredId(milestone.id)}
                    onMouseLeave={() => {
                      setHoveredId((current) => (current === milestone.id ? null : current));
                      if (!dragRef.current) setTooltip(null);
                    }}
                    onPointerDown={beginPan}
                    onPointerMove={movePan}
                    onPointerUp={endPan}
                    onPointerCancel={endPan}
                  >
                    {model.weekends.map((band, index) => (
                      <span
                        key={`${band.left}-${index}`}
                        className="htw-gantt-weekend"
                        style={{ left: `${band.left}%`, width: `${band.width}%` }}
                      />
                    ))}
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

                    {mismatch ? (
                      <span
                        className="htw-gantt-envelope"
                        style={{
                          left: `${envelopeLeft}%`,
                          width: `${Math.max(1, envelopeRight - envelopeLeft)}%`,
                        }}
                      />
                    ) : null}

                    {preview.isDragging ? (
                      <span
                        className="htw-gantt-drag-pill"
                        style={{
                          left: `clamp(64px, ${clamp(preview.left + preview.width / 2, 0, 100)}%, calc(100% - 64px))`,
                        }}
                      >
                        {formatShortDot(preview.startDate)} – {formatShortDot(preview.endDate)} · {preview.durationDays}天
                      </span>
                    ) : null}

                    <div
                      className={barClassNames}
                      style={{
                        left: barLeftExpr,
                        width: isPoint ? undefined : `${preview.width}%`,
                      }}
                      onDragStart={(event) => event.preventDefault()}
                      onMouseEnter={(event) => updateTooltip(row, event.currentTarget, rowIndex)}
                      onMouseLeave={() => {
                        if (!dragRef.current) setTooltip(null);
                      }}
                      onPointerDown={
                        canDrag ? (event) => beginBarDrag(event, row, 'move') : undefined
                      }
                      onPointerMove={canDrag ? moveBarDrag : undefined}
                      onPointerUp={canDrag ? (event) => endBarDrag(event, row) : undefined}
                      onPointerCancel={canDrag ? cancelBarDrag : undefined}
                      onClick={
                        !canDrag && onEditMilestone
                          ? () => {
                              if (!didPanRef.current) onEditMilestone(milestone);
                            }
                          : undefined
                      }
                    >
                      {!isPoint ? (
                        <span className="htw-gantt-fill" style={{ width: `${milestone.progress}%` }} />
                      ) : null}
                      {showLabelInside ? (
                        <span className="htw-gantt-bar-label">{inlineText}</span>
                      ) : null}
                      {canDrag && !isPoint ? (
                        <>
                          <span
                            className="htw-gantt-handle htw-gantt-handle-start"
                            onPointerDown={(event) => beginBarDrag(event, row, 'resize-start')}
                            onPointerMove={moveBarDrag}
                            onPointerUp={(event) => endBarDrag(event, row)}
                            onPointerCancel={cancelBarDrag}
                          />
                          <span
                            className="htw-gantt-handle htw-gantt-handle-end"
                            onPointerDown={(event) => beginBarDrag(event, row, 'resize-end')}
                            onPointerMove={moveBarDrag}
                            onPointerUp={(event) => endBarDrag(event, row)}
                            onPointerCancel={cancelBarDrag}
                          />
                        </>
                      ) : null}
                    </div>

                    {!showLabelInside && !hasChildren && preview.left + preview.width < 88 ? (
                      <span
                        className="htw-gantt-bar-outside"
                        style={{
                          left: isPoint
                            ? `calc(min(${preview.left}%, calc(100% - 7px)) + 14px)`
                            : `calc(min(${preview.left}%, calc(100% - 14px)) + max(${preview.width}%, 14px) + 6px)`,
                        }}
                      >
                        {milestone.progress}%
                      </span>
                    ) : null}
                  </div>
                </Fragment>
              );
            })
          )}
        </div>
      </div>

      <div className="htw-gantt-legend">
        <div className="htw-gantt-legend-items" aria-hidden="true">
          <span>
            <i className="htw-gantt-swatch htw-swatch-completed" />
            已完成
          </span>
          <span>
            <i className="htw-gantt-swatch htw-swatch-in_progress" />
            进行中
          </span>
          <span>
            <i className="htw-gantt-swatch htw-swatch-delayed" />
            已延期
          </span>
          <span>
            <i className="htw-gantt-swatch htw-swatch-not_started" />
            未开始
          </span>
          <span>
            <i className="htw-gantt-swatch htw-swatch-summary" />
            汇总节点
          </span>
          {model.todayPct !== null ? (
            <span>
              <i className="htw-gantt-swatch htw-swatch-today" />
              今天
            </span>
          ) : null}
        </div>
        <span className="htw-gantt-legend-hint">
          {canDrag
            ? onUpdateProgress
              ? '点百分比调进度 · 点条形编辑 · 拖动条形或边缘改期'
              : '点击条形或标题编辑 · 拖动条形或左右边缘调整排期'
            : onEditMilestone
              ? '点击条形或标题编辑节点'
              : '切换缩放可查看更细粒度的时间刻度'}
        </span>
      </div>

      {tooltip && !drag?.moved && !progressEditId ? (
        <div
          className={`htw-gantt-tooltip${tooltip.placeBelow ? ' htw-is-below' : ''}`}
          style={{ left: `${tooltip.x}px`, top: `${tooltip.y}px` }}
          role="tooltip"
        >
          <div className="htw-gantt-tooltip-head">
            <strong>{tooltip.row.milestone.title}</strong>
            <span className={`htw-badge htw-milestone-status htw-milestone-${tooltip.row.milestone.status}`}>
              {MILESTONE_STATUS_LABELS[tooltip.row.milestone.status]}
            </span>
          </div>
          <div className="htw-gantt-tooltip-meta">
            <span>
              {formatDotDate(tooltip.row.startDate)} — {formatDotDate(tooltip.row.endDate)}（{tooltip.row.durationDays} 天）
            </span>
            <span>
              {tooltip.row.milestone.owner} · {tooltip.row.milestone.category} · 进度 {tooltip.row.milestone.progress}%
            </span>
          </div>
          {tooltip.row.hasChildren ? (
            <p className="htw-gantt-tooltip-note">汇总节点 · 包含 {tooltip.row.childCount} 个子节点</p>
          ) : null}
          {tooltip.row.overdue ? (
            <p className="htw-gantt-tooltip-note htw-is-overdue">已逾期 {tooltip.row.overdueDays} 天</p>
          ) : null}
          {tooltipRisk ? (
            <p className={`htw-gantt-tooltip-note${tooltipRisk.hasHigh ? ' htw-is-overdue' : ''}`}>
              关联风险 {tooltipRisk.count} 项：
              {tooltipRisk.items
                .slice(0, 2)
                .map((risk) => risk.title)
                .join('、')}
              {tooltipRisk.count > 2 ? ' 等' : ''}
            </p>
          ) : null}
          {tooltipTodo ? (
            <p className="htw-gantt-tooltip-note">
              关联待办 {tooltipTodo.count} 项{tooltipTodo.hasOverdue ? '（含逾期）' : ''}
            </p>
          ) : null}
          {canDrag ? (
            <p className="htw-gantt-tooltip-hint">点击编辑 · 拖动条形或边缘调整排期</p>
          ) : null}
        </div>
      ) : null}

      <p className="htw-sr-only">
        {model.todayPct !== null
          ? '时间轴上的高亮竖线标记今天。'
          : '今天不在此甘特图展示的时间范围内。'}
      </p>
    </div>
  );
}
