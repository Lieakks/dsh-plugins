import { useMemo, useState, type FormEvent } from 'react';
import {
  CalendarDays,
  Check,
  CheckSquare,
  Flag,
  Pencil,
  Plus,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react';
import { TODO_PRIORITY_LABELS, TODO_PRIORITY_ORDER } from '../constants';
import { formatMonthDay } from '../lib/format';
import { flattenMilestoneTree } from '../lib/hierarchy';
import { collectOwnerOptions } from '../lib/people';
import { sortTodos, todoAttention } from '../lib/project';
import { useWorkspace } from '../store/WorkspaceContext';
import type { TodoItem, TodoPriority } from '../types';
import { EmptyState } from './EmptyState';
import { TodoFormModal } from './TodoFormModal';
import { useToast } from './Toast';

type TodoFilter = 'pending' | 'completed' | 'all';

export function TodoPanel() {
  const {
    activeProject: project,
    addTodo,
    toggleTodo,
    deleteTodo,
    restoreTodos,
    clearCompletedTodos,
  } = useWorkspace();
  const toast = useToast();

  const [filter, setFilter] = useState<TodoFilter>('pending');
  const [title, setTitle] = useState('');
  const [priority, setPriority] = useState<TodoPriority>('medium');
  const [dueDate, setDueDate] = useState('');
  const [owner, setOwner] = useState('');
  const [milestoneId, setMilestoneId] = useState('');
  const [showOptions, setShowOptions] = useState(false);
  const [editing, setEditing] = useState<TodoItem | null>(null);
  const [modalOpen, setModalOpen] = useState(false);

  const derived = useMemo(() => {
    const raw = project?.todos ?? [];
    const sorted = sortTodos(raw);
    const pendingCount = sorted.filter((todo) => !todo.completed).length;
    const completedCount = sorted.length - pendingCount;
    const overdueCount = sorted.filter((todo) => todoAttention(todo).overdue).length;
    const milestoneTitle = new Map(
      (project?.milestones ?? []).map((milestone) => [milestone.id, milestone.title]),
    );
    const milestoneOptions = project ? flattenMilestoneTree(project.milestones) : [];
    const ownerOptions = project ? collectOwnerOptions(project) : [];
    return {
      sorted,
      pendingCount,
      completedCount,
      overdueCount,
      milestoneTitle,
      milestoneOptions,
      ownerOptions,
    };
  }, [project]);

  const visible = useMemo(() => {
    if (filter === 'pending') return derived.sorted.filter((todo) => !todo.completed);
    if (filter === 'completed') return derived.sorted.filter((todo) => todo.completed);
    return derived.sorted;
  }, [derived.sorted, filter]);

  if (!project) return null;

  function handleQuickAdd(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = title.trim();
    if (!trimmed) return;
    addTodo({
      title: trimmed,
      priority,
      owner: owner.trim(),
      dueDate: dueDate || undefined,
      milestoneId: milestoneId || undefined,
    });
    setTitle('');
    setDueDate('');
    setOwner('');
    setMilestoneId('');
    if (filter === 'completed') setFilter('pending');
    toast.success('已添加待办');
  }

  function handleDelete(todo: TodoItem) {
    deleteTodo(todo.id);
    toast.success('待办已删除', {
      action: {
        label: '撤销',
        onClick: () => restoreTodos([todo]),
      },
    });
  }

  function handleClearCompleted() {
    const completed = derived.sorted.filter((todo) => todo.completed);
    if (completed.length === 0) return;
    clearCompletedTodos();
    toast.success(`已清理 ${completed.length} 项已完成待办`, {
      action: {
        label: '撤销',
        onClick: () => restoreTodos(completed),
      },
    });
  }

  function openEdit(todo: TodoItem) {
    setEditing(todo);
    setModalOpen(true);
  }

  return (
    <section className="htw-card htw-overview-todos" aria-label="项目待办">
      <div className="htw-card-head htw-todo-head">
        <div>
          <h2>项目待办</h2>
          <p>
            {derived.pendingCount} 项待办
            {derived.overdueCount > 0 ? (
              <span className="htw-todo-overdue-summary"> · {derived.overdueCount} 项已逾期</span>
            ) : derived.completedCount > 0 ? (
              ` · ${derived.completedCount} 项已完成`
            ) : null}
          </p>
        </div>
        <div className="htw-todo-filters" role="group" aria-label="筛选待办">
          <button
            type="button"
            className={`htw-todo-filter-btn${filter === 'pending' ? ' htw-is-active' : ''}`}
            aria-pressed={filter === 'pending'}
            onClick={() => setFilter('pending')}
          >
            待办 <span>{derived.pendingCount}</span>
          </button>
          <button
            type="button"
            className={`htw-todo-filter-btn${filter === 'completed' ? ' htw-is-active' : ''}`}
            aria-pressed={filter === 'completed'}
            onClick={() => setFilter('completed')}
          >
            已完成 <span>{derived.completedCount}</span>
          </button>
          <button
            type="button"
            className={`htw-todo-filter-btn${filter === 'all' ? ' htw-is-active' : ''}`}
            aria-pressed={filter === 'all'}
            onClick={() => setFilter('all')}
          >
            全部 <span>{derived.sorted.length}</span>
          </button>
        </div>
      </div>

      <form className="htw-todo-composer" onSubmit={handleQuickAdd}>
        <div className="htw-todo-composer-row">
          <input
            className="htw-input htw-todo-input"
            aria-label="新增待办事项"
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            placeholder="输入待办事项，按 Enter 快速添加…"
            maxLength={120}
          />
          <select
            className="htw-select htw-todo-priority-select"
            aria-label="待办优先级"
            value={priority}
            onChange={(event) => setPriority(event.target.value as TodoPriority)}
          >
            {TODO_PRIORITY_ORDER.map((item) => (
              <option key={item} value={item}>
                {TODO_PRIORITY_LABELS[item]}
              </option>
            ))}
          </select>
          <button
            type="button"
            className={`htw-icon-btn htw-todo-opt-toggle${showOptions ? ' htw-is-active' : ''}`}
            aria-expanded={showOptions}
            aria-label="展开更多待办选项"
            title="设置截止日期、负责人或关联节点"
            onClick={() => setShowOptions((value) => !value)}
          >
            <SlidersHorizontal size={15} />
          </button>
          <button
            type="submit"
            className="htw-btn htw-btn-primary htw-btn-sm htw-todo-add-btn"
            disabled={!title.trim()}
          >
            <Plus size={14} />
            添加
          </button>
        </div>
        {showOptions ? (
          <div className="htw-todo-composer-extra">
            <input
              type="date"
              className="htw-input htw-todo-extra-input"
              aria-label="待办截止日期"
              value={dueDate}
              onChange={(event) => setDueDate(event.target.value)}
            />
            <input
              className="htw-input htw-todo-extra-input"
              aria-label="待办负责人"
              value={owner}
              onChange={(event) => setOwner(event.target.value)}
              list="todo-quick-owner-options"
              placeholder="负责人（可选）"
              maxLength={30}
            />
            <datalist id="todo-quick-owner-options">
              {derived.ownerOptions.map((name) => (
                <option key={name} value={name} />
              ))}
            </datalist>
            <select
              className="htw-select htw-todo-extra-input"
              aria-label="关联项目节点"
              value={milestoneId}
              onChange={(event) => setMilestoneId(event.target.value)}
            >
              <option value="">关联节点（可选）</option>
              {derived.milestoneOptions.map((item) => (
                <option key={item.milestone.id} value={item.milestone.id}>
                  {'　'.repeat(item.depth)}
                  {item.depth > 0 ? '└ ' : ''}
                  {item.milestone.title}
                </option>
              ))}
            </select>
          </div>
        ) : null}
      </form>

      {visible.length === 0 ? (
        <EmptyState
          compact
          icon={<CheckSquare size={20} />}
          title={
            derived.sorted.length === 0
              ? '还没有待办事项'
              : filter === 'pending'
                ? '待办已全部完成'
                : '没有已完成的待办'
          }
          description={
            derived.sorted.length === 0
              ? '在上方输入一句待办并回车，快速记录今天要推进的事。'
              : filter === 'pending'
                ? '可以继续添加新待办，或切换到「已完成」查看记录。'
                : '勾选待办前的复选框即可移入已完成列表。'
          }
        />
      ) : (
        <ul className="htw-todo-list">
          {visible.map((todo) => {
            const attention = todoAttention(todo);
            const linkedMilestone = todo.milestoneId
              ? derived.milestoneTitle.get(todo.milestoneId)
              : undefined;
            return (
              <li
                key={todo.id}
                className={[
                  'htw-todo-item',
                  todo.completed ? 'htw-is-completed' : '',
                  attention.overdue ? 'htw-is-overdue' : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
              >
                <button
                  type="button"
                  className={`htw-todo-check${todo.completed ? ' htw-is-checked' : ''}`}
                  role="checkbox"
                  aria-checked={todo.completed}
                  aria-label={todo.completed ? `标记未完成：${todo.title}` : `完成待办：${todo.title}`}
                  onClick={() => toggleTodo(todo.id)}
                >
                  {todo.completed ? <Check size={12} strokeWidth={3} /> : null}
                </button>

                <div className="htw-todo-body">
                  <span className="htw-todo-title">{todo.title}</span>
                  <div className="htw-todo-meta">
                    <span className={`htw-todo-priority htw-priority-${todo.priority}`}>
                      {TODO_PRIORITY_LABELS[todo.priority]}
                    </span>
                    {todo.dueDate ? (
                      <span
                        className={`htw-todo-due${
                          attention.overdue
                            ? ' htw-is-overdue'
                            : attention.dueToday
                              ? ' htw-is-today'
                              : ''
                        }`}
                      >
                        <CalendarDays size={11} aria-hidden="true" />
                        {attention.overdue
                          ? `逾期 ${attention.overdueDays} 天`
                          : attention.dueToday
                            ? '今天到期'
                            : formatMonthDay(todo.dueDate)}
                      </span>
                    ) : null}
                    {todo.owner ? <span className="htw-todo-owner">{todo.owner}</span> : null}
                    {linkedMilestone ? (
                      <span className="htw-todo-milestone" title={`关联节点：${linkedMilestone}`}>
                        <Flag size={11} aria-hidden="true" />
                        {linkedMilestone}
                      </span>
                    ) : null}
                  </div>
                  {todo.note ? <p className="htw-todo-note">{todo.note}</p> : null}
                </div>

                <div className="htw-todo-actions">
                  <button
                    type="button"
                    className="htw-icon-btn"
                    aria-label={`编辑待办：${todo.title}`}
                    title="编辑待办"
                    onClick={() => openEdit(todo)}
                  >
                    <Pencil size={13} />
                  </button>
                  <button
                    type="button"
                    className="htw-icon-btn htw-icon-btn-danger"
                    aria-label={`删除待办：${todo.title}`}
                    title="删除待办"
                    onClick={() => handleDelete(todo)}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {derived.completedCount > 0 ? (
        <div className="htw-card-footnote htw-todo-footer">
          <span>
            {derived.pendingCount} 项待办 · {derived.completedCount} 项已完成
          </span>
          <button type="button" className="htw-text-link htw-todo-clear-btn" onClick={handleClearCompleted}>
            清理已完成 ({derived.completedCount})
          </button>
        </div>
      ) : null}

      <TodoFormModal
        open={modalOpen}
        todo={editing}
        onClose={() => {
          setModalOpen(false);
          setEditing(null);
        }}
      />
    </section>
  );
}
