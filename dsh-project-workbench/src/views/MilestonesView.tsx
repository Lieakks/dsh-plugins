import { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  CalendarDays,
  Check,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Circle,
  CircleDot,
  CornerDownRight,
  Flag,
  ListPlus,
  ListTodo,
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
import { TodoFormModal } from '../components/TodoFormModal';
import { useToast } from '../components/Toast';
import { MILESTONE_STATUS_LABELS, TODO_PRIORITY_LABELS } from '../constants';
import { formatMonthDay, getDeadlineInfo } from '../lib/format';
import { descendantIds, flattenMilestoneTree } from '../lib/hierarchy';
import { milestoneAttention, parentDateMismatch, sortTodos, todoAttention } from '../lib/project';
import { useWorkspace } from '../store/WorkspaceContext';
import type { Milestone, MilestoneStatus, TodoInput, TodoItem } from '../types';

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
  const { activeProject: project, deleteMilestone, toggleTodo, alignParentMilestoneDates } =
    useWorkspace();
  const toast = useToast();
  const [filter, setFilter] = useState<FilterKey>('all');
  const [query, setQuery] = useState('');
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const [expandedTodos, setExpandedTodos] = useState<Set<string>>(() => new Set());
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Milestone | null>(null);
  const [creatingParentId, setCreatingParentId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Milestone | null>(null);
  const [todoDraft, setTodoDraft] = useState<Partial<TodoInput> | null>(null);
  const [todoModalOpen, setTodoModalOpen] = useState(false);
  const addButtonRef = useRef<HTMLButtonElement>(null);

  const treeItems = useMemo(
    () => (project ? flattenMilestoneTree(project.milestones) : []),
    [project],
  );
  const todosByMilestone = useMemo(() => {
    const map = new Map<string, TodoItem[]>();
    for (const todo of project?.todos ?? []) {
      if (!todo.milestoneId) continue;
      const list = map.get(todo.milestoneId) ?? [];
      list.push(todo);
      map.set(todo.milestoneId, list);
    }
    for (const [key, list] of map.entries()) map.set(key, sortTodos(list));
    return map;
  }, [project?.todos]);
  const titleById = useMemo(
    () => new Map((project?.milestones ?? []).map((milestone) => [milestone.id, milestone.title])),
    [project],
  );
  const filteredActive = filter !== 'all' || query.trim() !== '';

  const counts = useMemo(() => {
    const result: Record<FilterKey, number> = {
      all: treeItems.length,
      attention: 0,
      in_progress: 0,
      not_started: 0,
      completed: 0,
    };
    for (const item of treeItems) {
      for (const filterKey of ['attention', 'in_progress', 'not_started', 'completed'] as const) {
        if (matchesFilter(item.milestone, filterKey)) result[filterKey] += 1;
      }
    }
    return result;
  }, [treeItems]);

  const visible = useMemo(() => {
    const keyword = query.trim().toLowerCase();
    const matches = treeItems.filter((item) => {
      const { milestone } = item;
      if (!matchesFilter(milestone, filter)) return false;
      if (!keyword) return true;
      return [milestone.title, milestone.description, milestone.owner, milestone.category]
        .join(' ')
        .toLowerCase()
        .includes(keyword);
    });
    // While filtering, show every match with its ancestor context rather than hiding
    // matches under collapsed rows. With no filter, a collapsed parent hides descendants.
    if (filteredActive) return matches;
    const hidden = new Set<string>();
    for (const item of treeItems) {
      if (item.ancestorIds.some((id) => collapsed.has(id))) hidden.add(item.milestone.id);
    }
    return treeItems.filter((item) => !hidden.has(item.milestone.id));
  }, [collapsed, filter, filteredActive, query, treeItems]);

  if (!project) return null;

  const hasAny = treeItems.length > 0;
  const deleteDescendantCount = deleteTarget
    ? descendantIds(project.milestones, deleteTarget.id).size
    : 0;

  function toggleCollapsed(id: string) {
    setCollapsed((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function openCreate() {
    setFilter('all');
    setQuery('');
    setCreatingParentId(null);
    setEditing(null);
    setFormOpen(true);
  }

  function openCreateChild(parent: Milestone) {
    setFilter('all');
    setQuery('');
    setCollapsed((previous) => {
      if (!previous.has(parent.id)) return previous;
      const next = new Set(previous);
      next.delete(parent.id);
      return next;
    });
    setCreatingParentId(parent.id);
    setEditing(null);
    setFormOpen(true);
  }

  function openEdit(milestone: Milestone) {
    setCreatingParentId(null);
    setEditing(milestone);
    setFormOpen(true);
  }

  function closeForm() {
    setFormOpen(false);
    setEditing(null);
    setCreatingParentId(null);
  }

  function handleDelete() {
    if (!deleteTarget) return;
    deleteMilestone(deleteTarget.id);
    toast.success(
      deleteDescendantCount > 0 ? `节点及其 ${deleteDescendantCount} 个子节点已删除` : '节点已删除',
    );
  }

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
              <input
                aria-label="搜索节点"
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
            description="把项目拆分成关键节点，必要时再添加子节点，把工作拆到可以持续追踪的粒度。"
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
          <ol className="htw-milestone-timeline" aria-label="项目节点层级">
            {visible.map((item) => {
              const { milestone } = item;
              const attention = milestoneAttention(milestone);
              const deadline = getDeadlineInfo(milestone.dueDate, milestone.status === 'completed');
              const isCollapsed = collapsed.has(milestone.id);
              const parentTitle = milestone.parentId ? titleById.get(milestone.parentId) : undefined;
              const linkedTodos = todosByMilestone.get(milestone.id) ?? [];
              const pendingTodos = linkedTodos.filter((todo) => !todo.completed).length;
              const todosExpanded = expandedTodos.has(milestone.id);
              const dateMismatch = item.hasChildren ? parentDateMismatch(project, milestone.id) : null;
              return (
                <li
                  key={milestone.id}
                  className={`htw-milestone-item htw-milestone-item-${milestone.status} ${
                    item.depth > 0 ? 'htw-milestone-child' : ''
                  }`}
                  style={{ ['--htw-depth' as string]: Math.min(item.depth, 4) }}
                  aria-level={item.depth + 1}
                >
                  <span className={`htw-milestone-marker htw-marker-${milestone.status}`} aria-hidden="true">
                    {markerIcon(milestone.status)}
                  </span>
                  <article className="htw-milestone-card">
                    <div className="htw-milestone-card-head">
                      <div className="htw-milestone-title-block">
                        <div className="htw-milestone-title-row">
                          {!filteredActive && item.hasChildren ? (
                            <button
                              type="button"
                              className="htw-icon-btn htw-tree-toggle"
                              aria-expanded={!isCollapsed}
                              aria-label={`${isCollapsed ? '展开' : '收起'}「${milestone.title}」的子节点`}
                              title={isCollapsed ? '展开子节点' : '收起子节点'}
                              onClick={() => toggleCollapsed(milestone.id)}
                            >
                              {isCollapsed ? <ChevronRight size={16} /> : <ChevronDown size={16} />}
                            </button>
                          ) : (
                            <span className="htw-tree-toggle-spacer" aria-hidden="true" />
                          )}
                          <h3>{milestone.title}</h3>
                        </div>
                        <p>{milestone.description || '还没有填写节点说明。'}</p>
                      </div>
                      <div className="htw-row-actions">
                        <button
                          type="button"
                          className="htw-icon-btn"
                          aria-label={`将「${milestone.title}」加入待办`}
                          title="加入待办"
                          onClick={() => {
                            setTodoDraft({
                              title: `跟进：${milestone.title}`,
                              owner: milestone.owner,
                              dueDate: milestone.dueDate,
                              milestoneId: milestone.id,
                              priority:
                                attention.overdue || milestone.status === 'delayed' ? 'high' : 'medium',
                            });
                            setTodoModalOpen(true);
                          }}
                        >
                          <ListTodo size={16} />
                        </button>
                        <button
                          type="button"
                          className="htw-icon-btn"
                          aria-label={`为「${milestone.title}」添加子节点`}
                          title="添加子节点"
                          onClick={() => openCreateChild(milestone)}
                        >
                          <ListPlus size={16} />
                        </button>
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
                      {item.hasChildren ? (
                        <span className="htw-badge htw-tree-summary-badge">
                          自动汇总 · {item.childCount} 个子节点
                        </span>
                      ) : null}
                      {dateMismatch ? (
                        <button
                          type="button"
                          className="htw-milestone-align-btn"
                          title="子节点日期超出父节点范围，点击一键对齐"
                          onClick={() => {
                            alignParentMilestoneDates(milestone.id);
                            toast.success('已对齐上级节点日期');
                          }}
                        >
                          <ArrowLeftRight size={11} aria-hidden="true" />
                          日期未包络 · 一键对齐
                        </button>
                      ) : null}
                      {linkedTodos.length > 0 ? (
                        <button
                          type="button"
                          className={`htw-milestone-todos-toggle${todosExpanded ? ' htw-is-open' : ''}`}
                          aria-expanded={todosExpanded}
                          onClick={() => {
                            setExpandedTodos((previous) => {
                              const next = new Set(previous);
                              if (next.has(milestone.id)) next.delete(milestone.id);
                              else next.add(milestone.id);
                              return next;
                            });
                          }}
                        >
                          <CheckSquare size={12} aria-hidden="true" />
                          待办 {pendingTodos}/{linkedTodos.length}
                        </button>
                      ) : null}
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
                      {filteredActive && parentTitle ? (
                        <span className="htw-meta-piece htw-meta-parent">
                          <CornerDownRight size={13} />
                          上级：{parentTitle}
                        </span>
                      ) : null}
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

                    {todosExpanded && linkedTodos.length > 0 ? (
                      <div className="htw-milestone-todos-wrap">
                        <ul className="htw-milestone-todos-list">
                          {linkedTodos.map((todo) => {
                            const tAttention = todoAttention(todo);
                            return (
                              <li
                                key={todo.id}
                                className={`htw-milestone-todo-row${todo.completed ? ' htw-is-completed' : ''}`}
                              >
                                <button
                                  type="button"
                                  className={`htw-todo-check${todo.completed ? ' htw-is-checked' : ''}`}
                                  role="checkbox"
                                  aria-checked={todo.completed}
                                  aria-label={todo.completed ? `标记未完成：${todo.title}` : `完成待办：${todo.title}`}
                                  onClick={() => toggleTodo(todo.id)}
                                >
                                  {todo.completed ? <Check size={11} strokeWidth={3} /> : null}
                                </button>
                                <span className="htw-milestone-todo-title">{todo.title}</span>
                                <span className={`htw-todo-priority htw-priority-${todo.priority}`}>
                                  {TODO_PRIORITY_LABELS[todo.priority]}
                                </span>
                                {todo.dueDate ? (
                                  <span
                                    className={`htw-milestone-todo-due${
                                      tAttention.overdue ? ' htw-is-overdue' : ''
                                    }`}
                                  >
                                    {tAttention.overdue
                                      ? `逾期${tAttention.overdueDays}天`
                                      : formatMonthDay(todo.dueDate)}
                                  </span>
                                ) : null}
                              </li>
                            );
                          })}
                        </ul>
                      </div>
                    ) : null}
                  </article>
                </li>
              );
            })}
          </ol>
        )}
      </section>

      <MilestoneFormModal
        open={formOpen}
        onClose={closeForm}
        milestone={editing}
        initialParentId={creatingParentId}
      />
      <TodoFormModal
        open={todoModalOpen}
        initialDraft={todoDraft}
        onClose={() => {
          setTodoModalOpen(false);
          setTodoDraft(null);
        }}
      />
      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="删除项目节点"
        description={
          <>
            确定要删除节点「<strong>{deleteTarget?.title}</strong>」吗？
            {deleteDescendantCount > 0
              ? `其下 ${deleteDescendantCount} 个子节点也将一并删除，`
              : ''}
            该节点及其子节点的进度记录将不再计入项目综合进度，关联的风险会自动解除关联。此操作无法撤销。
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
