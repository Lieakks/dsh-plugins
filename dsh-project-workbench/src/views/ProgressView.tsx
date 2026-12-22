import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Flag,
  Gauge,
  Minus,
  Plus,
  Target,
  TrendingUp,
} from 'lucide-react';
import { EmptyState } from '../components/EmptyState';
import { GanttChart } from '../components/GanttChart';
import { MilestoneFormModal } from '../components/MilestoneFormModal';
import { ProgressChart } from '../components/ProgressChart';
import { useToast } from '../components/Toast';
import { MILESTONE_STATUS_LABELS } from '../constants';
import { leafMilestones } from '../lib/hierarchy';
import {
  daysBetween,
  formatDateRange,
  formatDotDate,
  formatMonthDay,
  todayISO,
} from '../lib/format';
import {
  applyMilestonePatch,
  computeProgress,
  forecastCompletion,
  getProjectHealth,
  getProjectInsights,
  milestoneAttention,
  parentDateMismatch,
  plannedProgress,
} from '../lib/project';
import { useWorkspace } from '../store/WorkspaceContext';
import { useWorkbenchChrome } from '../workbench-context';
import type { Milestone } from '../types';

function TrackerRow({ milestone, parentTitle }: { milestone: Milestone; parentTitle?: string }) {
  const { updateMilestoneProgress } = useWorkspace();
  const [value, setValue] = useState(milestone.progress);
  const committedRef = useRef(milestone.progress);

  useEffect(() => {
    setValue(milestone.progress);
    committedRef.current = milestone.progress;
  }, [milestone.id, milestone.progress]);

  function commit(next: number) {
    const safe = Math.max(0, Math.min(100, Math.round(next)));
    setValue(safe);
    if (committedRef.current === safe) return;
    committedRef.current = safe;
    updateMilestoneProgress(milestone.id, safe);
  }

  const attention = milestoneAttention(milestone);

  return (
    <div className={`htw-tracker-row htw-tracker-${milestone.status}`}>
      <div className="htw-tracker-info">
        <div className="htw-tracker-title-row">
          <span className={`htw-status-dot htw-status-dot-${milestone.status}`} aria-hidden="true" />
          <h3>{milestone.title}</h3>
          <span className={`htw-badge htw-milestone-status htw-milestone-${milestone.status}`}>
            {MILESTONE_STATUS_LABELS[milestone.status]}
          </span>
          {attention.overdue ? (
            <span className="htw-badge htw-deadline-badge htw-is-overdue">逾期 {attention.overdueDays} 天</span>
          ) : null}
        </div>
        <p className="htw-tracker-meta">
          {parentTitle ? `上级：${parentTitle} · ` : ''}
          {milestone.owner} · 截止 {formatMonthDay(milestone.dueDate)} · 权重 {milestone.weight} · {milestone.category}
        </p>
      </div>
      <div className="htw-tracker-controls">
        <button
          type="button"
          className="htw-step-btn"
          aria-label={`${milestone.title} 进度减少 5%`}
          disabled={value <= 0}
          onClick={() => commit(value - 5)}
        >
          <Minus size={14} />
        </button>
        <input
          type="range"
          className="htw-range htw-tracker-range"
          min={0}
          max={100}
          step={5}
          value={value}
          aria-label={`${milestone.title} 完成进度`}
          aria-valuetext={`${value}%`}
          style={{ ['--fill' as string]: `${value}%` }}
          onChange={(event) => setValue(Number(event.target.value))}
          onPointerUp={(event) => commit(Number(event.currentTarget.value))}
          onTouchEnd={(event) => commit(Number(event.currentTarget.value))}
          onKeyUp={(event) => commit(Number(event.currentTarget.value))}
          onBlur={(event) => commit(Number(event.currentTarget.value))}
        />
        <button
          type="button"
          className="htw-step-btn"
          aria-label={`${milestone.title} 进度增加 5%`}
          disabled={value >= 100}
          onClick={() => commit(value + 5)}
        >
          <Plus size={14} />
        </button>
        <span className="htw-tracker-value">{value}%</span>
      </div>
    </div>
  );
}

const INSIGHT_ICONS = {
  danger: AlertTriangle,
  warning: Clock,
  info: TrendingUp,
  positive: CheckCircle2,
} as const;

export function ProgressView() {
  const { activeProject: project, updateMilestone, updateMilestoneProgress, alignParentMilestoneDates } =
    useWorkspace();
  const chrome = useWorkbenchChrome();
  const toast = useToast();
  const [ganttOpen, setGanttOpen] = useState(false);
  const [milestoneModal, setMilestoneModal] = useState<{
    open: boolean;
    milestone: Milestone | null;
    initialParentId: string | null;
  }>({ open: false, milestone: null, initialParentId: null });

  const derived = useMemo(() => {
    if (!project) return null;
    const health = getProjectHealth(project);
    const insights = getProjectInsights(project);
    const forecast = forecastCompletion(project);
    const titleById = new Map(project.milestones.map((milestone) => [milestone.id, milestone.title]));
    const ordered = leafMilestones(project.milestones)
      .map((milestone) => ({
        milestone,
        parentTitle: milestone.parentId ? titleById.get(milestone.parentId) : undefined,
      }))
      .sort((a, b) => {
        const doneA = a.milestone.status === 'completed' ? 1 : 0;
        const doneB = b.milestone.status === 'completed' ? 1 : 0;
        return (
          doneA - doneB ||
          a.milestone.dueDate.localeCompare(b.milestone.dueDate) ||
          a.milestone.title.localeCompare(b.milestone.title, 'zh-Hans-CN')
        );
      });
    const snapshots = [...project.snapshots]
      .sort((a, b) => a.date.localeCompare(b.date))
      .map((snapshot, index, all) => ({
        ...snapshot,
        delta: index > 0 ? snapshot.percent - all[index - 1].percent : null,
      }));
    return {
      health,
      insights,
      forecast,
      trackerMilestones: ordered,
      recentSnapshots: [...snapshots].reverse().slice(0, 6),
    };
  }, [project]);

  if (!project || !derived) return null;

  const { health, insights, forecast, trackerMilestones, recentSnapshots } = derived;
  const nodeCount = project.milestones.length;
  const progress = computeProgress(project.milestones);
  const planned = plannedProgress(project);
  const gap = progress - planned;
  const remainingDays = daysBetween(todayISO(), project.endDate);
  const isCompleted = project.status === 'completed';
  const timelineNote = isCompleted
    ? `项目已完成，计划完成日期为 ${formatDotDate(project.endDate)}。`
    : remainingDays >= 0
      ? `距离计划完成还有 ${remainingDays} 天。`
      : `已超过计划完成日期 ${Math.abs(remainingDays)} 天。`;
  const HealthIcon =
    health.key === 'risk' ? AlertTriangle : health.key === 'watch' ? Clock : health.key === 'finished' ? CheckCircle2 : Target;

  let forecastValue = '—';
  let forecastHint = '记录更多进度后可预测完成时间';
  if (project.status === 'completed') {
    forecastValue = '已完成';
    forecastHint = `计划完成 ${formatDotDate(project.endDate)}`;
  } else if (forecast) {
    forecastValue = formatMonthDay(forecast.date);
    forecastHint =
      forecast.daysDelta > 0
        ? `较计划晚 ${forecast.daysDelta} 天`
        : forecast.daysDelta < 0
          ? `较计划早 ${Math.abs(forecast.daysDelta)} 天`
          : '与计划完成日期一致';
  } else if (progress >= 100) {
    forecastValue = '已完成';
    forecastHint = '所有节点均已完成';
  }

  return (
    <div className="htw-page htw-progress-page">
      <section className="htw-summary-grid" aria-label="进度摘要">
        <article className="htw-summary-card">
          <span className="htw-summary-icon htw-tone-forest">
            <TrendingUp size={19} />
          </span>
          <div>
            <span className="htw-summary-label">综合进度</span>
            <strong className="htw-summary-value">
              {progress}
              <small>%</small>
            </strong>
            <span className="htw-summary-hint">按节点权重加权计算</span>
          </div>
        </article>
        <article className="htw-summary-card">
          <span className="htw-summary-icon htw-tone-sky">
            <Target size={19} />
          </span>
          <div>
            <span className="htw-summary-label">计划基线</span>
            <strong className="htw-summary-value">
              {planned}
              <small>%</small>
            </strong>
            <span className="htw-summary-hint">按项目周期线性折算</span>
          </div>
        </article>
        <article className="htw-summary-card">
          <span className={`htw-summary-icon ${gap < 0 ? 'htw-tone-coral' : 'htw-tone-forest'}`}>
            <Gauge size={19} />
          </span>
          <div>
            <span className="htw-summary-label">进度偏差</span>
            <strong className={`htw-summary-value ${gap < 0 ? 'htw-is-negative' : gap > 0 ? 'htw-is-positive' : ''}`}>
              {gap > 0 ? '+' : ''}
              {gap}
              <small>%</small>
            </strong>
            <span className={`htw-summary-hint ${gap < 0 ? 'htw-is-warning' : ''}`}>
              {gap < 0
                ? `落后计划 ${Math.abs(gap)} 个百分点`
                : gap > 0
                  ? `领先计划 ${gap} 个百分点`
                  : '与计划基线一致'}
            </span>
          </div>
        </article>
        <article className="htw-summary-card">
          <span className="htw-summary-icon htw-tone-amber">
            <CalendarClock size={19} />
          </span>
          <div>
            <span className="htw-summary-label">预计完成</span>
            <strong className="htw-summary-value htw-summary-value-date">{forecastValue}</strong>
            <span className={`htw-summary-hint ${forecast && forecast.daysDelta > 0 ? 'htw-is-warning' : ''}`}>
              {forecastHint}
            </span>
          </div>
        </article>
      </section>

      <section className="htw-card htw-gantt-card">
        <div className="htw-card-head htw-gantt-card-head">
          <div>
            <h2>节点甘特图</h2>
            <p>
              {ganttOpen
                ? `项目周期 ${formatDateRange(project.startDate, project.endDate)} · ${nodeCount} 个节点`
                : `展开时间轴，查看 ${nodeCount} 个节点的起止时间、状态与完成度`}
            </p>
          </div>
          <button
            type="button"
            className="htw-btn htw-btn-secondary htw-btn-sm"
            aria-expanded={ganttOpen}
            aria-controls="progress-gantt-panel"
            onClick={() => setGanttOpen((value) => !value)}
          >
            {ganttOpen ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
            {ganttOpen ? '收起甘特图' : '展开甘特图'}
          </button>
        </div>
        <div id="progress-gantt-panel" className="htw-gantt-panel" hidden={!ganttOpen}>
          {ganttOpen ? (
            nodeCount === 0 ? (
              <EmptyState
                icon={<Flag size={22} />}
                title="暂无可展示的节点"
                description="添加节点并设置起止日期后，即可在甘特图中查看节点的时间安排与完成度。"
                action={
                  <button
                    type="button"
                    className="htw-btn htw-btn-primary htw-btn-sm"
                    onClick={() => chrome.setView('milestones')}
                  >
                    去添加节点
                  </button>
                }
              />
            ) : (
              <>
                <GanttChart
                  project={project}
                  zoom={chrome.ganttZoom}
                  onZoomChange={chrome.setGanttZoom}
                  onEditMilestone={(milestone) =>
                    setMilestoneModal({ open: true, milestone, initialParentId: null })
                  }
                  onUpdateProgress={(id, nextProgress) => updateMilestoneProgress(id, nextProgress)}
                  onAlignParentDates={(id) => {
                    alignParentMilestoneDates(id);
                    toast.success('已对齐上级节点日期');
                  }}
                  onRescheduleMilestone={(id, dates) => {
                    const target = project.milestones.find((item) => item.id === id);
                    const nextMilestones = applyMilestonePatch(project.milestones, id, dates);
                    updateMilestone(id, dates);
                    const parentId = target?.parentId;
                    if (
                      parentId &&
                      parentDateMismatch({ ...project, milestones: nextMilestones }, parentId)
                    ) {
                      toast.info('节点排期已更新，已超出上级节点范围', {
                        action: {
                          label: '对齐上级日期',
                          onClick: () => {
                            alignParentMilestoneDates(parentId);
                            toast.success('已扩展上级节点日期');
                          },
                        },
                      });
                    } else {
                      toast.success('节点排期已更新');
                    }
                  }}
                  onAddMilestone={(parentId) =>
                    setMilestoneModal({ open: true, milestone: null, initialParentId: parentId ?? null })
                  }
                />
                <div className="htw-card-footnote">
                  条形范围表示节点的起止时间，填充比例表示完成度；颜色对应当前状态。
                </div>
              </>
            )
          ) : null}
        </div>
      </section>

      <div className="htw-progress-grid">
        <section className="htw-card htw-progress-chart-card">
          <div className="htw-card-head">
            <div>
              <h2>实际进度 vs 计划基线</h2>
              <p>从 {formatDotDate(project.startDate)} 到 {formatDotDate(project.endDate)}</p>
            </div>
            <div className="htw-chart-legend">
              <span>
                <i className="htw-legend-line htw-legend-actual" />
                实际进度
              </span>
              <span>
                <i className="htw-legend-line htw-legend-planned" />
                计划基线
              </span>
            </div>
          </div>
          <ProgressChart project={project} />
          <div className="htw-card-footnote">
            计划进度按项目周期线性折算；实际进度按节点权重加权计算。{timelineNote}
          </div>
        </section>

        <section className="htw-card htw-health-card">
          <div className="htw-card-head">
            <div>
              <h2>健康诊断</h2>
              <p>基于节点节奏、风险与基线的综合分析</p>
            </div>
            <span className={`htw-health-pill htw-health-${health.key}`}>
              <HealthIcon size={14} strokeWidth={2.2} />
              {health.label}
            </span>
          </div>
          <p className="htw-health-summary">{health.summary}</p>
          <ul className="htw-health-insights">
            {insights.map((insight, index) => {
              const Icon = INSIGHT_ICONS[insight.tone];
              return (
                <li key={`${insight.text}-${index}`} className={`htw-insight htw-insight-${insight.tone}`}>
                  <span className="htw-insight-icon">
                    <Icon size={15} />
                  </span>
                  <span>{insight.text}</span>
                </li>
              );
            })}
          </ul>
          <div className="htw-health-card-foot">
            <span>进度基线</span>
            <strong>{formatDateRange(project.startDate, project.endDate)}</strong>
          </div>
        </section>
      </div>

      <div className="htw-progress-lower">
        <section className="htw-card htw-tracker-card">
          <div className="htw-card-head">
            <div>
              <h2>节点进度更新</h2>
              <p>更新末级节点的完成度；含子节点的父节点会按子节点权重自动汇总</p>
            </div>
          </div>
          {trackerMilestones.length === 0 ? (
            <EmptyState
              icon={<Flag size={22} />}
              title="还没有可追踪的节点"
              description="先在项目节点中拆分关键交付，再回到这里更新进度。"
              action={
                <button type="button" className="htw-btn htw-btn-primary htw-btn-sm" onClick={() => chrome.setView('milestones')}>
                  去添加节点
                </button>
              }
            />
          ) : (
            <div className="htw-tracker-list">
              {trackerMilestones.map(({ milestone, parentTitle }) => (
                <TrackerRow key={milestone.id} milestone={milestone} parentTitle={parentTitle} />
              ))}
            </div>
          )}
          <div className="htw-card-footnote">
            这里只直接更新末级节点；父节点按子节点权重自动汇总。完成度达到 100% 后会自动标记为“已完成”，并同步更新上方走势与摘要。
          </div>
        </section>

        <section className="htw-card htw-snapshot-card">
          <div className="htw-card-head">
            <div>
              <h2>进度留痕</h2>
              <p>最近记录的进度快照</p>
            </div>
          </div>
          {recentSnapshots.length === 0 ? (
            <EmptyState
              compact
              icon={<TrendingUp size={20} />}
              title="暂无进度快照"
              description="更新任一节点进度后，这里会自动记录当日快照。"
            />
          ) : (
            <ol className="htw-snapshot-list">
              {recentSnapshots.map((snapshot, index) => (
                <li key={`${snapshot.date}-${index}`}>
                  <span className={`htw-snapshot-dot ${index === 0 ? 'htw-is-current' : ''}`} />
                  <div className="htw-snapshot-copy">
                    <strong>{formatMonthDay(snapshot.date)}</strong>
                    <span>{snapshot.date}</span>
                  </div>
                  <div className="htw-snapshot-right">
                    <strong>{snapshot.percent}%</strong>
                    {snapshot.delta !== null ? (
                      <span
                        className={`htw-delta-chip ${snapshot.delta > 0 ? 'htw-is-up' : snapshot.delta < 0 ? 'htw-is-down' : ''}`}
                      >
                        {snapshot.delta > 0 ? '+' : ''}
                        {snapshot.delta}
                      </span>
                    ) : null}
                  </div>
                </li>
              ))}
            </ol>
          )}
          <div className="htw-card-footnote">进度快照按日记录，同日多次更新只保留最新值。</div>
        </section>
      </div>

      <MilestoneFormModal
        open={milestoneModal.open}
        milestone={milestoneModal.milestone}
        initialParentId={milestoneModal.initialParentId}
        onClose={() => setMilestoneModal({ open: false, milestone: null, initialParentId: null })}
      />
    </div>
  );
}
