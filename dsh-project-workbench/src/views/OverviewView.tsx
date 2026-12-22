import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CalendarDays,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  FileText,
  Flag,
  Pencil,
  ShieldAlert,
  Target,
  TrendingUp,
  UsersRound,
} from 'lucide-react';
import { Avatar } from '../components/Avatar';
import { EmptyState } from '../components/EmptyState';
import { GanttChart } from '../components/GanttChart';
import { MilestoneFormModal } from '../components/MilestoneFormModal';
import { ProgressChart } from '../components/ProgressChart';
import { ProgressRing } from '../components/ProgressRing';
import { TodoPanel } from '../components/TodoPanel';
import { useToast } from '../components/Toast';
import {
  DOCUMENT_STATUS_LABELS,
  DOCUMENT_TYPE_LABELS,
  PROJECT_STATUS_LABELS,
  RISK_LEVEL_LABELS,
  RISK_LEVEL_ORDER,
  STAKEHOLDER_STANCE_LABELS,
} from '../constants';
import {
  daysBetween,
  formatDateRange,
  formatMonthDay,
  formatRelativeUpdate,
  parseISODate,
  todayISO,
} from '../lib/format';
import {
  applyMilestonePatch,
  computeProgress,
  getProjectHealth,
  milestoneAttention,
  parentDateMismatch,
  plannedProgress,
  priorityRelations,
  projectCounts,
  riskLevel,
  riskScore,
  sortedActiveRisks,
} from '../lib/project';
import { useWorkspace } from '../store/WorkspaceContext';
import type { Milestone } from '../types';
import { useWorkbenchChrome } from '../workbench-context';

export function OverviewView() {
  const { activeProject: project, updateMilestone, updateMilestoneProgress, alignParentMilestoneDates } =
    useWorkspace();
  const chrome = useWorkbenchChrome();
  const toast = useToast();
  const ganttOpen = chrome.overviewGanttOpen;
  const [milestoneModal, setMilestoneModal] = useState<{
    open: boolean;
    milestone: Milestone | null;
    initialParentId: string | null;
  }>({ open: false, milestone: null, initialParentId: null });

  const derived = useMemo(() => {
    if (!project) return null;
    const counts = projectCounts(project);
    const health = getProjectHealth(project);
    const sortedRisks = sortedActiveRisks(project);
    const pendingMilestones = project.milestones
      .filter((milestone) => milestone.status !== 'completed')
      .sort((a, b) => a.dueDate.localeCompare(b.dueDate));
    const recentDocs = [...project.documents]
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .slice(0, 3);
    const relations = priorityRelations(project).slice(0, 4);
    return {
      counts,
      health,
      sortedRisks,
      pendingMilestones,
      upcoming: pendingMilestones.slice(0, 3),
      recentDocs,
      relations,
    };
  }, [project]);

  if (!project || !derived) return null;

  const { counts, health, sortedRisks, pendingMilestones, upcoming, recentDocs, relations } = derived;
  const progress = computeProgress(project.milestones);
  const planned = plannedProgress(project);
  const gap = progress - planned;
  const remainingDays = daysBetween(todayISO(), project.endDate);
  const isCompleted = project.status === 'completed';
  const remainingAlert = !isCompleted && remainingDays < 0;
  const remainingLabel = isCompleted ? '已交付' : remainingDays < 0 ? '超期天数' : '剩余天数';
  const totalMilestones = project.milestones.length;
  const activeRiskCount = counts.activeRisks.length;
  const highestRisk = sortedRisks[0];
  const HealthIcon = health.key === 'risk' ? AlertTriangle : health.key === 'watch' ? Clock : health.key === 'finished' ? CheckCircle2 : Target;

  return (
    <div className="htw-page htw-overview-page">
      <header className="htw-overview-hero">
        <div className="htw-hero-copy">
          <div className="htw-hero-kicker">
            <span className="htw-hero-kicker-label">项目状态</span>
            <span className={`htw-badge htw-project-status htw-status-${project.status}`}>
              {PROJECT_STATUS_LABELS[project.status]}
            </span>
          </div>
          <h2 className="htw-hero-title">{project.name}</h2>
          <p className="htw-hero-description">
            {project.description || '还没有填写项目描述。编辑项目信息，补充目标与范围，让团队对项目有共同的认知。'}
          </p>
          <div className="htw-hero-meta">
            <div className="htw-hero-meta-item">
              <Avatar name={project.owner} size="sm" />
              <div>
                <span>项目负责人</span>
                <strong>{project.owner}</strong>
              </div>
            </div>
            <div className="htw-hero-meta-item">
              <span className="htw-hero-meta-icon">
                <CalendarDays size={16} />
              </span>
              <div>
                <span>项目周期</span>
                <strong>{formatDateRange(project.startDate, project.endDate)}</strong>
              </div>
            </div>
            <div className="htw-hero-meta-item">
              <span className="htw-hero-meta-icon">
                <Flag size={16} />
              </span>
              <div>
                <span>项目编号</span>
                <strong>{project.code}</strong>
              </div>
            </div>
          </div>
          <div className="htw-hero-actions">
            <button type="button" className="htw-btn htw-btn-primary" onClick={() => chrome.setView('progress')}>
              <TrendingUp size={16} />
              追踪进度
            </button>
            <button type="button" className="htw-btn htw-btn-secondary" onClick={() => chrome.openProjectForm(project)}>
              <Pencil size={15} />
              编辑项目
            </button>
          </div>
        </div>

        <div className="htw-hero-progress">
          <div className="htw-hero-progress-head">
            <span className="htw-hero-progress-label">综合进度</span>
            <span className={`htw-health-pill htw-health-${health.key}`} title={health.summary}>
              <HealthIcon size={14} strokeWidth={2.2} />
              {health.label}
            </span>
          </div>
          <ProgressRing value={progress} />
          <p className="htw-hero-progress-note">
            {counts.rootCount === totalMilestones
              ? `按 ${totalMilestones} 个节点权重加权`
              : `按 ${counts.rootCount} 个顶层节点权重加权（子节点自动汇总）`}
            <span className="htw-hero-progress-sep">·</span>
            较基线
            <strong className={gap >= 0 ? 'htw-is-positive' : 'htw-is-negative'}>
              {gap > 0 ? '+' : ''}
              {gap} 个百分点
            </strong>
          </p>
          <div className="htw-hero-progress-stats">
            <div>
              <strong>
                {counts.completedMilestones}
                <small>/{totalMilestones}</small>
              </strong>
              <span>节点完成</span>
            </div>
            <div>
              <strong className={counts.overdue > 0 ? 'htw-is-alert' : ''}>{counts.overdue}</strong>
              <span>逾期节点</span>
            </div>
            <div>
              <strong className={remainingAlert ? 'htw-is-alert' : ''}>
                {isCompleted ? '—' : Math.abs(remainingDays)}
              </strong>
              <span>{remainingLabel}</span>
            </div>
          </div>
        </div>
      </header>

      <section className="htw-kpi-grid" aria-label="项目关键指标">
        <article className="htw-kpi-card">
          <span className="htw-kpi-icon htw-kpi-forest">
            <Flag size={19} />
          </span>
          <div className="htw-kpi-copy">
            <span className="htw-kpi-label">进行中节点</span>
            <strong className="htw-kpi-value">{counts.inProgressMilestones}</strong>
            <span className={`htw-kpi-hint ${counts.overdue > 0 ? 'htw-is-warning' : ''}`}>
              {counts.overdue > 0
                ? `${counts.overdue} 个节点已逾期`
                : `${counts.completedMilestones} 个节点已完成`}
            </span>
          </div>
        </article>
        <article className="htw-kpi-card">
          <span className="htw-kpi-icon htw-kpi-coral">
            <ShieldAlert size={19} />
          </span>
          <div className="htw-kpi-copy">
            <span className="htw-kpi-label">高等级风险</span>
            <strong className="htw-kpi-value">{counts.highRiskCount}</strong>
            <span className={`htw-kpi-hint ${counts.highRiskCount > 0 ? 'htw-is-warning' : ''}`}>
              {counts.criticalRiskCount > 0
                ? `其中 ${counts.criticalRiskCount} 项严重风险`
                : activeRiskCount > 0
                  ? `${activeRiskCount} 项风险尚未关闭`
                  : '高等级风险已清零'}
            </span>
          </div>
        </article>
        <article className="htw-kpi-card">
          <span className="htw-kpi-icon htw-kpi-amber">
            <FileText size={19} />
          </span>
          <div className="htw-kpi-copy">
            <span className="htw-kpi-label">未定稿文档</span>
            <strong className="htw-kpi-value">{counts.pendingDocs}</strong>
            <span className="htw-kpi-hint">
              {counts.reviewingDocs} 份正在评审 · 共 {project.documents.length} 份
            </span>
          </div>
        </article>
        <article className="htw-kpi-card">
          <span className="htw-kpi-icon htw-kpi-sky">
            <UsersRound size={19} />
          </span>
          <div className="htw-kpi-copy">
            <span className="htw-kpi-label">关键周边关系</span>
            <strong className="htw-kpi-value">{counts.keyRelations}</strong>
            <span className={`htw-kpi-hint ${counts.needAttentionRelations > 0 ? 'htw-is-warning' : ''}`}>
              {counts.needAttentionRelations > 0
                ? `${counts.needAttentionRelations} 位需重点沟通`
                : `${project.stakeholders.length} 条关系持续维护中`}
            </span>
          </div>
        </article>
      </section>

      <div className="htw-overview-grid">
        <section className="htw-card htw-gantt-card htw-overview-gantt">
          <div className="htw-card-head htw-gantt-card-head">
            <div>
              <h2>项目甘特图</h2>
              <p>
                {ganttOpen
                  ? `项目周期 ${formatDateRange(project.startDate, project.endDate)} · ${totalMilestones} 个节点`
                  : `展开时间轴，查看 ${totalMilestones} 个节点的排期与进度`}
              </p>
            </div>
            <div className="htw-overview-gantt-actions">
              <button type="button" className="htw-text-link" onClick={() => chrome.setView('progress')}>
                进度追踪
                <ArrowRight size={14} />
              </button>
              <button
                type="button"
                className="htw-btn htw-btn-secondary htw-btn-sm"
                aria-expanded={ganttOpen}
                aria-controls="overview-gantt-panel"
                onClick={() => chrome.setOverviewGanttOpen(!ganttOpen)}
              >
                {ganttOpen ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
                {ganttOpen ? '收起' : '展开'}
              </button>
            </div>
          </div>
          <div id="overview-gantt-panel" className="htw-gantt-panel" hidden={!ganttOpen}>
            {ganttOpen ? (
              totalMilestones === 0 ? (
                <EmptyState
                  compact
                  icon={<Flag size={20} />}
                  title="暂无可展示的节点"
                  description="添加节点并设置起止日期后，即可在甘特图中直接查看和调整排期。"
                  action={
                    <button
                      type="button"
                      className="htw-btn htw-btn-primary htw-btn-sm"
                      onClick={() => setMilestoneModal({ open: true, milestone: null, initialParentId: null })}
                    >
                      添加第一个节点
                    </button>
                  }
                />
              ) : (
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
              )
            ) : null}
          </div>
        </section>

        <TodoPanel />

        <section className="htw-card htw-overview-milestones">
          <div className="htw-card-head">
            <div>
              <h2>近期节点</h2>
              <p>
                {pendingMilestones.length === 0
                  ? totalMilestones === 0
                    ? '尚未设置项目节点'
                    : '所有节点均已完成'
                  : counts.overdue > 0
                    ? `${counts.overdue} 个节点已逾期，优先关注`
                    : `${pendingMilestones.length} 个节点待推进`}
              </p>
            </div>
            <button type="button" className="htw-text-link" onClick={() => chrome.setView('milestones')}>
              全部节点
              <ArrowRight size={14} />
            </button>
          </div>
          {upcoming.length === 0 ? (
            <EmptyState
              compact
              icon={<Flag size={20} />}
              title={totalMilestones === 0 ? '还没有项目节点' : '所有节点均已完成'}
              description={
                totalMilestones === 0
                  ? '把项目拆解成关键节点，才能看见进度、识别偏差。'
                  : '可以回顾节点数据，或为下一阶段补充新的节点。'
              }
              action={
                <button type="button" className="htw-btn htw-btn-secondary htw-btn-sm" onClick={() => chrome.setView('milestones')}>
                  {totalMilestones === 0 ? '添加第一个节点' : '查看全部节点'}
                </button>
              }
            />
          ) : (
            <div className="htw-mini-milestone-list">
              {upcoming.map((milestone) => {
                const attention = milestoneAttention(milestone);
                const date = parseISODate(milestone.dueDate);
                return (
                  <div className="htw-mini-milestone" key={milestone.id}>
                    <div className={`htw-mini-date ${attention.overdue ? 'htw-is-overdue' : ''}`}>
                      <strong>{date.getDate()}</strong>
                      <span>{date.getMonth() + 1}月</span>
                    </div>
                    <div className="htw-mini-milestone-main">
                      <div className="htw-mini-milestone-top">
                        <h3>{milestone.title}</h3>
                        <span className="htw-mini-percent">{milestone.progress}%</span>
                      </div>
                      <p className="htw-mini-milestone-meta">
                        {milestone.owner} · {milestone.category} ·{' '}
                        {attention.overdue ? `逾期 ${attention.overdueDays} 天` : `${formatMonthDay(milestone.dueDate)}截止`}
                      </p>
                      <div className="htw-progress-track">
                        <span
                          className={attention.overdue || milestone.status === 'delayed' ? 'htw-is-alert' : ''}
                          style={{ width: `${milestone.progress}%` }}
                        />
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        <section className="htw-card htw-overview-chart">
          <div className="htw-card-head">
            <div>
              <h2>进度走势</h2>
              <p>实际进度与计划基线对照</p>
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
          <div className="htw-overview-chart-body">
            <ProgressChart project={project} />
          </div>
          <div className="htw-card-footnote">
            当前实际 {progress}% · 计划 {planned}% · {gap >= 0 ? '领先或符合基线' : '低于基线'} {Math.abs(gap)} 个百分点
          </div>
        </section>

        <section className="htw-card htw-overview-risk">
          <div className="htw-card-head">
            <div>
              <h2>风险概览</h2>
              <p>
                {activeRiskCount} 项未关闭 · {counts.highRiskCount} 项高等级
              </p>
            </div>
            <button type="button" className="htw-text-link" onClick={() => chrome.setView('risks')}>
              风险管理
              <ArrowRight size={14} />
            </button>
          </div>
          {activeRiskCount === 0 ? (
            <EmptyState
              compact
              icon={<ShieldAlert size={20} />}
              title="暂无未关闭风险"
              description="风险登记册很干净，记得在项目推进中持续识别新风险。"
            />
          ) : (
            <>
              <div className="htw-risk-distribution">
                {RISK_LEVEL_ORDER.map((level) => {
                  const count = counts.levelCounts[level];
                  const percent = activeRiskCount > 0 ? Math.round((count / activeRiskCount) * 100) : 0;
                  return (
                    <div className="htw-risk-dist-row" key={level}>
                      <span className="htw-risk-dist-label">
                        <i className={`htw-risk-dot htw-fill-${level}`} />
                        {RISK_LEVEL_LABELS[level]}
                      </span>
                      <div className="htw-risk-dist-track">
                        <span className={`htw-risk-dist-fill htw-fill-${level}`} style={{ width: `${percent}%` }} />
                      </div>
                      <strong>{count}</strong>
                    </div>
                  );
                })}
              </div>
              {highestRisk ? (
                <div className="htw-risk-topline">
                  <span className="htw-risk-top-label">最高优先</span>
                  <div className="htw-risk-top-item">
                    <span className={`htw-risk-score-chip htw-risk-${riskLevel(highestRisk)}`}>
                      {riskScore(highestRisk)}
                    </span>
                    <div>
                      <strong>{highestRisk.title}</strong>
                      <span>
                        {highestRisk.owner} · {RISK_LEVEL_LABELS[riskLevel(highestRisk)]}风险
                      </span>
                    </div>
                  </div>
                </div>
              ) : null}
            </>
          )}
          <div className="htw-card-footnote">风险值 = 发生概率 × 影响程度</div>
        </section>

        <section className="htw-card htw-overview-docs">
          <div className="htw-card-head">
            <div>
              <h2>文档动态</h2>
              <p>最近更新的项目资料</p>
            </div>
            <button type="button" className="htw-text-link" onClick={() => chrome.setView('documents')}>
              文档库
              <ArrowRight size={14} />
            </button>
          </div>
          {recentDocs.length === 0 ? (
            <EmptyState
              compact
              icon={<FileText size={20} />}
              title="还没有文档记录"
              description="把需求、方案、会议纪要与验收材料登记进来，形成项目资料库。"
              action={
                <button type="button" className="htw-btn htw-btn-secondary htw-btn-sm" onClick={() => chrome.setView('documents')}>
                  去登记文档
                </button>
              }
            />
          ) : (
            <div className="htw-mini-doc-list">
              {recentDocs.map((document) => (
                <button
                  type="button"
                  className="htw-mini-doc-row"
                  key={document.id}
                  onClick={() => chrome.setView('documents')}
                >
                  <span className={`htw-mini-doc-icon htw-type-${document.type}`}>
                    <FileText size={16} />
                  </span>
                  <span className="htw-mini-doc-main">
                    <strong>{document.title}</strong>
                    <small>
                      {DOCUMENT_TYPE_LABELS[document.type]} · {document.owner} · {formatRelativeUpdate(document.updatedAt)}
                    </small>
                  </span>
                  <span className={`htw-badge htw-doc-status htw-doc-${document.status}`}>
                    {DOCUMENT_STATUS_LABELS[document.status]}
                  </span>
                </button>
              ))}
            </div>
          )}
        </section>

        <section className="htw-card htw-overview-relations">
          <div className="htw-card-head">
            <div>
              <h2>周边关系</h2>
              <p>
                {counts.keyRelations} 位高影响角色
                {counts.needAttentionRelations > 0
                  ? ` · ${counts.needAttentionRelations} 位需重点沟通`
                  : ' · 关键角色立场稳定'}
              </p>
            </div>
            <button type="button" className="htw-text-link" onClick={() => chrome.setView('relations')}>
              关系地图
              <ArrowRight size={14} />
            </button>
          </div>
          {relations.length === 0 ? (
            <EmptyState
              compact
              icon={<UsersRound size={20} />}
              title="还没有周边关系记录"
              description="识别项目的关键角色、诉求与沟通策略，让协作更有把握。"
              action={
                <button type="button" className="htw-btn htw-btn-secondary htw-btn-sm" onClick={() => chrome.setView('relations')}>
                  记录第一条关系
                </button>
              }
            />
          ) : (
            <div className="htw-relation-mini-grid">
              {relations.map((person) => (
                <button
                  type="button"
                  className="htw-relation-mini"
                  key={person.id}
                  onClick={() => chrome.setView('relations')}
                >
                  <Avatar name={person.name} size="md" />
                  <div className="htw-relation-mini-copy">
                    <div className="htw-relation-mini-head">
                      <strong>{person.name}</strong>
                      <span className={`htw-badge htw-stance-badge htw-stance-${person.stance}`}>
                        {STAKEHOLDER_STANCE_LABELS[person.stance]}
                      </span>
                    </div>
                    <p>
                      {person.role || '周边角色'}
                      {person.organization ? ` · ${person.organization}` : ''}
                    </p>
                    <small>
                      影响力 {person.influence} · 关注度 {person.interest}
                    </small>
                  </div>
                </button>
              ))}
            </div>
          )}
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
