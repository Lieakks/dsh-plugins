import { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CalendarDays,
  Check,
  Circle,
  CircleDot,
  Flag,
  Pencil,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { Avatar } from '../components/Avatar';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { EmptyState } from '../components/EmptyState';
import { MilestoneFormModal } from '../components/MilestoneFormModal';
import { useToast } from '../components/Toast';
import { MILESTONE_STATUS_LABELS } from '../constants';
import { formatMonthDay, getDeadlineInfo } from '../lib/format';
import { milestoneAttention } from '../lib/project';
import { useWorkspace } from '../store/WorkspaceContext';
import type { Milestone, MilestoneStatus } from '../types';

type FilterKey = 'all' | 'attention' | 'in_progress' | 'not_started' | 'completed';

const FILTERS: Array<{ key: FilterKey; label: string }> = [
  { key: 'all', label: '全部' },
  { key: 'attention', label: '需关注' },
  { key: 'in_progress', label: '进行中' },
  { key: 'not_started', label: '未开始' },
  { key: 'completed', label: '已完成' },
];

function matchesFilter(milestone: Milestone, filter: FilterKey): boolean {
  const attention = milestoneAttention(milestone);
  switch (filter) {
    case 'attention':
      return milestone.status === 'delayed' || attention.overdue;
    case 'in_progress':
      return milestone.status === 'in_progress';
    case 'not_started':
      return milestone.status === 'not_started';
    case 'completed':
      return milestone.status === 'completed';
    case 'all':
    default:
      return true;
  }
}

function markerIcon(status: MilestoneStatus) {
  switch (status) {
    case 'completed':
      return <Check size={15} strokeWidth={2.8} />;
    case 'delayed':
      return <AlertTriangle size={15} strokeWidth={2.1} />;
    case 'in_progress':
      return <CircleDot size={16} strokeWidth={2} />;
    default:
      return <Circle size={15} strokeWidth={2} />;
  }
}

export function MilestonesView() {
  const { activeProject: project, deleteMilestone } = useWorkspace();
  const toast = useToast();
  const [filter, setFilter] = useState<FilterKey>('all');
  const [query, setQuery] = useState('');
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Milestone | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Milestone | null>(null);
  const addButtonRef = useRef<HTMLButtonElement>(null);

  const sorted = useMemo(
    () => (project ? [...project.milestones].sort((a, b) => a.dueDate.localeCompare(b.dueDate)) : []),
    [project],
  );

  const counts = useMemo(() => {
    const result: Record<FilterKey, number> = {
      all: sorted.length,
      attention: 0,
      in_progress: 0,
      not_started: 0,
      completed: 0,
    };
    for (const milestone of sorted) {
      for (const filterKey of ['attention', 'in_progress', 'not_started', 'completed'] as const) {
        if (matchesFilter(milestone, filterKey)) result[filterKey] += 1;
      }
    }
    return result;
  }, [sorted]);

  const visible = useMemo(() => {
    const keyword = query.trim().toLowerCase();
    return sorted.filter((milestone) => {
      if (!matchesFilter(milestone, filter)) return false;
      if (!keyword) return true;
      return [milestone.title, milestone.description, milestone.owner, milestone.category]
        .join(' ')
        .toLowerCase()
        .includes(keyword);
    });
  }, [filter, query, sorted]);

  if (!project) return null;

  function openCreate() {
    setEditing(null);
    setFormOpen(true);
  }

  function openEdit(milestone: Milestone) {
    setEditing(milestone);
    setFormOpen(true);
  }

  function handleDelete() {
    if (!deleteTarget) return;
    deleteMilestone(deleteTarget.id);
    toast.success('节点已删除');
  }

  const hasAny = sorted.length > 0;

  return (
    <div className="htw-page htw-milestones-page">
      <section className="htw-card htw-milestone-board">
        <div className="htw-milestone-toolbar">
          <div className="htw-filter-pills" role="group" aria-label="按状态筛选节点">
            {FILTERS.map((item) => (
              <button
                key={item.key}
                type="button"
                className={`htw-filter-pill ${filter === item.key ? 'htw-is-active' : ''}`}
                aria-pressed={filter === item.key}
                onClick={() => setFilter(item.key)}
              >
                {item.label}
                <span>{counts[item.key]}</span>
              </button>
            ))}
          </div>
          <div className="htw-milestone-toolbar-right">
            <div className="htw-search-box">
              <Search size={16} aria-hidden="true" />
              <input aria-label="搜索节点"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="搜索节点、负责人或阶段"
              />
              {query ? (
                <button type="button" aria-label="清除搜索" onClick={() => setQuery('')}>
                  <X size={14} />
                </button>
              ) : null}
            </div>
            <button ref={addButtonRef} type="button" className="htw-btn htw-btn-primary" onClick={openCreate}>
              <Plus size={16} />
              新增节点
            </button>
          </div>
        </div>

        {!hasAny ? (
          <EmptyState
            icon={<Flag size={24} />}
            title="还没有项目节点"
            description="把项目拆分成 5–8 个关键节点，设定负责人和截止日期，就能开始追踪进度。"
            action={
              <button type="button" className="htw-btn htw-btn-primary" onClick={openCreate}>
                <Plus size={16} />
                添加第一个节点
              </button>
            }
          />
        ) : visible.length === 0 ? (
          <EmptyState
            icon={<Search size={22} />}
            title="没有符合条件的节点"
            description="换个关键词，或清除当前筛选条件再看看。"
            action={
              <button
                type="button"
                className="htw-btn htw-btn-secondary"
                onClick={() => {
                  setFilter('all');
                  setQuery('');
                }}
              >
                清除筛选
              </button>
            }
          />
        ) : (
          <ol className="htw-milestone-timeline">
            {visible.map((milestone) => {
              const attention = milestoneAttention(milestone);
              const deadline = getDeadlineInfo(milestone.dueDate, milestone.status === 'completed');
              return (
                <li className={`htw-milestone-item htw-milestone-item-${milestone.status}`} key={milestone.id}>
                  <span className={`htw-milestone-marker htw-marker-${milestone.status}`} aria-hidden="true">
                    {markerIcon(milestone.status)}
                  </span>
                  <article className="htw-milestone-card">
                    <div className="htw-milestone-card-head">
                      <div className="htw-milestone-title-block">
                        <h3>{milestone.title}</h3>
                        <p>{milestone.description || '还没有填写节点说明。'}</p>
                      </div>
                      <div className="htw-row-actions">
                        <button
                          type="button"
                          className="htw-icon-btn"
                          aria-label={`编辑节点：${milestone.title}`}
                          title="编辑节点"
                          onClick={() => openEdit(milestone)}
                        >
                          <Pencil size={16} />
                        </button>
                        <button
                          type="button"
                          className="htw-icon-btn htw-icon-btn-danger"
                          aria-label={`删除节点：${milestone.title}`}
                          title="删除节点"
                          onClick={() => setDeleteTarget(milestone)}
                        >
                          <Trash2 size={16} />
                        </button>
                      </div>
                    </div>

                    <div className="htw-milestone-meta">
                      <span className="htw-meta-piece">
                        <Avatar name={milestone.owner} size="xs" />
                        {milestone.owner}
                      </span>
                      <span className="htw-meta-piece">
                        <CalendarDays size={14} />
                        {formatMonthDay(milestone.dueDate)}
                        {milestone.status !== 'completed' ? (
                          <em className={`htw-deadline-note htw-deadline-${deadline.tone}`}>· {deadline.label}</em>
                        ) : null}
                      </span>
                      <span className={`htw-badge htw-milestone-status htw-milestone-${milestone.status}`}>
                        {MILESTONE_STATUS_LABELS[milestone.status]}
                      </span>
                      {milestone.status === 'delayed' && !attention.overdue ? (
                        <span className="htw-badge htw-deadline-badge htw-is-delayed">已标记延期</span>
                      ) : null}
                      {attention.overdue ? (
                        <span className="htw-badge htw-deadline-badge htw-is-overdue">
                          逾期 {attention.overdueDays} 天
                        </span>
                      ) : null}
                      <span className="htw-category-tag">{milestone.category}</span>
                      <span className="htw-meta-piece htw-meta-weight">权重 {milestone.weight}</span>
                    </div>

                    <div className="htw-milestone-progress-row">
                      <div className="htw-progress-track htw-milestone-track">
                        <span
                          className={
                            attention.overdue || milestone.status === 'delayed'
                              ? 'htw-is-alert'
                              : milestone.progress > 0
                                ? 'htw-is-progress'
                                : ''
                          }
                          style={{ width: `${milestone.progress}%` }}
                        />
                      </div>
                      <strong>{milestone.progress}%</strong>
                    </div>
                  </article>
                </li>
              );
            })}
          </ol>
        )}
      </section>

      <MilestoneFormModal open={formOpen} onClose={() => setFormOpen(false)} milestone={editing} />
      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="删除项目节点"
        description={
          <>
            确定要删除节点「<strong>{deleteTarget?.title}</strong>」吗？该节点的进度记录将不再计入项目综合进度，
            关联的风险会自动解除关联。此操作无法撤销。
          </>
        }
        confirmLabel="删除节点"
        onConfirm={handleDelete}
        onClose={() => setDeleteTarget(null)}
        fallbackFocusRef={addButtonRef}
      />
    </div>
  );
}
