import { useMemo, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CalendarDays,
  Check,
  CheckSquare,
  Flag,
  FolderKanban,
  Plus,
  ShieldAlert,
} from 'lucide-react';
import {
  MILESTONE_STATUS_LABELS,
  RISK_LEVEL_LABELS,
  TODO_PRIORITY_LABELS,
  TODO_PRIORITY_ORDER,
} from '../constants';
import { daysBetween, formatMonthDay, todayISO } from '../lib/format';
import {
  activeRisks,
  computeProgress,
  getProjectHealth,
  milestoneAttention,
  projectCounts,
  riskLevel,
  riskScore,
  sortTodos,
  todoAttention,
} from '../lib/project';
import { useWorkspace } from '../store/WorkspaceContext';
import type { Milestone, Project, Risk, TodoItem, TodoPriority } from '../types';
import { useWorkbenchChrome } from '../workbench-context';
import { EmptyState } from '../components/EmptyState';
import { useToast } from '../components/Toast';

type FocusTodoFilter = 'all' | 'overdue' | 'high';

interface CrossTodo {
  project: Project;
  todo: TodoItem;
}

interface CrossMilestone {
  project: Project;
  milestone: Milestone;
  overdue: boolean;
  overdueDays: number;
  daysUntilDue: number;
}

interface CrossRisk {
  project: Project;
  risk: Risk;
  score: number;
}

export function FocusView() {
  const { data, setActiveProject, addTodoToProject, toggleTodoInProject } = useWorkspace();
  const chrome = useWorkbenchChrome();
  const toast = useToast();

  const [todoFilter, setTodoFilter] = useState<FocusTodoFilter>('all');
  const [projectFilter, setProjectFilter] = useState<string>('all');
  const [targetProjectId, setTargetProjectId] = useState<string>(
    () => data.activeProjectId ?? data.projects[0]?.id ?? '',
  );
  const [title, setTitle] = useState('');
  const [priority, setPriority] = useState<TodoPriority>('medium');

  const aggregated = useMemo(() => {
    const today = todayISO();
    const projectSummaries = data.projects.map((project) => ({
      project,
      progress: computeProgress(project.milestones),
      health: getProjectHealth(project, today),
      counts: projectCounts(project),
    }));

    const pendingTodos: CrossTodo[] = [];
    const urgentMilestones: CrossMilestone[] = [];
    const highRisks: CrossRisk[] = [];
    let overdueTodoCount = 0;

    for (const project of data.projects) {
      for (const todo of sortTodos(project.todos ?? [])) {
        if (todo.completed) continue;
        if (todoAttention(todo, today).overdue) overdueTodoCount += 1;
        pendingTodos.push({ project, todo });
      }
      for (const milestone of project.milestones) {
        if (milestone.status === 'completed') continue;
        const attention = milestoneAttention(milestone, today);
        const daysUntilDue = daysBetween(today, milestone.dueDate);
        if (attention.overdue || daysUntilDue <= 7) {
          urgentMilestones.push({
            project,
            milestone,
            overdue: attention.overdue,
            overdueDays: attention.overdueDays,
            daysUntilDue,
          });
        }
      }
      for (const risk of activeRisks(project)) {
        const score = riskScore(risk);
        if (score >= 10) highRisks.push({ project, risk, score });
      }
    }

    pendingTodos.sort((a, b) => {
      const rank = { high: 0, medium: 1, low: 2 } as const;
      const byPriority = rank[a.todo.priority] - rank[b.todo.priority];
      if (byPriority !== 0) return byPriority;
      const dueA = a.todo.dueDate || '9999-99-99';
      const dueB = b.todo.dueDate || '9999-99-99';
      const byDue = dueA.localeCompare(dueB);
      if (byDue !== 0) return byDue;
      return b.todo.createdAt.localeCompare(a.todo.createdAt);
    });

    urgentMilestones.sort((a, b) => a.milestone.dueDate.localeCompare(b.milestone.dueDate));
    highRisks.sort((a, b) => b.score - a.score);

    const overdueMilestoneCount = urgentMilestones.filter((item) => item.overdue).length;
    const activeProjectCount = data.projects.filter((project) => project.status === 'active').length;

    return {
      projectSummaries,
      pendingTodos,
      overdueTodoCount,
      urgentMilestones,
      overdueMilestoneCount,
      highRisks,
      activeProjectCount,
    };
  }, [data.projects]);

  const visibleTodos = useMemo(() => {
    return aggregated.pendingTodos.filter(({ project, todo }) => {
      if (projectFilter !== 'all' && project.id !== projectFilter) return false;
      if (todoFilter === 'overdue') return todoAttention(todo).overdue;
      if (todoFilter === 'high') return todo.priority === 'high';
      return true;
    });
  }, [aggregated.pendingTodos, projectFilter, todoFilter]);

  function openProject(projectId: string, view: 'overview' | 'milestones' | 'risks' = 'overview') {
    setActiveProject(projectId);
    chrome.setView(view);
    chrome.setFocusMode(false);
  }

  function handleQuickAdd(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = title.trim();
    const chosenId = data.projects.some((project) => project.id === targetProjectId)
      ? targetProjectId
      : (data.projects[0]?.id ?? '');
    if (!trimmed || !chosenId) return;
    addTodoToProject(chosenId, {
      title: trimmed,
      priority,
      owner: '',
    });
    setTitle('');
    toast.success('已添加跨项目待办');
  }

  return (
    <div className="htw-page htw-focus-page">
      <div className="htw-focus-banner">
        <div>
          <h2>全局聚焦</h2>
          <p>汇总所有项目的待办事项、逾期/临期节点与高等级风险，便于跨项目统筹推进。</p>
        </div>
        <button
          type="button"
          className="htw-btn htw-btn-secondary htw-btn-sm"
          onClick={() => chrome.setFocusMode(false)}
        >
          <ArrowLeft size={14} />
          返回当前项目
        </button>
      </div>

      <section className="htw-kpi-grid" aria-label="跨项目关键指标">
        <article className="htw-kpi-card">
          <span className="htw-kpi-icon htw-kpi-sky">
            <FolderKanban size={19} />
          </span>
          <div className="htw-kpi-copy">
            <span className="htw-kpi-label">项目总数</span>
            <strong className="htw-kpi-value">{data.projects.length}</strong>
            <span className="htw-kpi-hint">{aggregated.activeProjectCount} 个进行中</span>
          </div>
        </article>
        <article className="htw-kpi-card">
          <span className="htw-kpi-icon htw-kpi-forest">
            <CheckSquare size={19} />
          </span>
          <div className="htw-kpi-copy">
            <span className="htw-kpi-label">跨项目待办</span>
            <strong className="htw-kpi-value">{aggregated.pendingTodos.length}</strong>
            <span className={`htw-kpi-hint${aggregated.overdueTodoCount > 0 ? ' htw-is-warning' : ''}`}>
              {aggregated.overdueTodoCount > 0
                ? `${aggregated.overdueTodoCount} 项已逾期`
                : '无逾期待办'}
            </span>
          </div>
        </article>
        <article className="htw-kpi-card">
          <span className="htw-kpi-icon htw-kpi-amber">
            <AlertTriangle size={19} />
          </span>
          <div className="htw-kpi-copy">
            <span className="htw-kpi-label">逾期节点</span>
            <strong className="htw-kpi-value">{aggregated.overdueMilestoneCount}</strong>
            <span className="htw-kpi-hint">
              未来 7 天到期 {aggregated.urgentMilestones.length - aggregated.overdueMilestoneCount} 个
            </span>
          </div>
        </article>
        <article className="htw-kpi-card">
          <span className="htw-kpi-icon htw-kpi-coral">
            <ShieldAlert size={19} />
          </span>
          <div className="htw-kpi-copy">
            <span className="htw-kpi-label">高 / 严重风险</span>
            <strong className="htw-kpi-value">{aggregated.highRisks.length}</strong>
            <span className="htw-kpi-hint">
              {aggregated.highRisks.filter((item) => item.score >= 15).length} 项严重风险
            </span>
          </div>
        </article>
      </section>

      {aggregated.projectSummaries.length > 0 ? (
        <section className="htw-card">
          <div className="htw-card-head">
            <div>
              <h2>项目状态一览</h2>
              <p>点击任意项目卡片快速切换进入</p>
            </div>
          </div>
          <div className="htw-focus-projects-grid">
            {aggregated.projectSummaries.map(({ project, progress, health, counts }) => (
              <button
                key={project.id}
                type="button"
                className="htw-focus-project-card"
                onClick={() => openProject(project.id, 'overview')}
              >
                <div className="htw-focus-project-top">
                  <span className={`htw-project-dot htw-tone-${project.color}`} aria-hidden="true" />
                  <strong>{project.name}</strong>
                  <span className={`htw-health-pill htw-health-${health.key}`}>{health.label}</span>
                </div>
                <div className="htw-progress-track htw-focus-project-track">
                  <span style={{ width: `${progress}%` }} />
                </div>
                <div className="htw-focus-project-meta">
                  <span>{project.code}</span>
                  <span>进度 {progress}%</span>
                  <span>待办 {counts.pendingTodos}</span>
                  {counts.overdue > 0 ? (
                    <span className="htw-is-alert">逾期 {counts.overdue}</span>
                  ) : null}
                </div>
              </button>
            ))}
          </div>
        </section>
      ) : null}

      <section className="htw-card">
        <div className="htw-card-head htw-todo-head">
          <div>
            <h2>跨项目待办清单</h2>
            <p>支持直接勾选完成，或快速向任意项目追加待办</p>
          </div>
          <div className="htw-focus-todo-controls">
            <select
              className="htw-select htw-focus-project-select"
              aria-label="按项目筛选待办"
              value={projectFilter}
              onChange={(event) => setProjectFilter(event.target.value)}
            >
              <option value="all">全部项目</option>
              {data.projects.map((project) => (
                <option key={project.id} value={project.id}>
                  {project.name}
                </option>
              ))}
            </select>
            <div className="htw-todo-filters" role="group" aria-label="筛选跨项目待办">
              {(
                [
                  { id: 'all', label: '全部' },
                  { id: 'overdue', label: '已逾期' },
                  { id: 'high', label: '高优先' },
                ] as const
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={`htw-todo-filter-btn${todoFilter === item.id ? ' htw-is-active' : ''}`}
                  aria-pressed={todoFilter === item.id}
                  onClick={() => setTodoFilter(item.id)}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {data.projects.length > 0 ? (
          <form className="htw-todo-composer" onSubmit={handleQuickAdd}>
            <div className="htw-todo-composer-row">
              <select
                className="htw-select htw-focus-target-select"
                aria-label="选择目标项目"
                value={targetProjectId}
                onChange={(event) => setTargetProjectId(event.target.value)}
              >
                {data.projects.map((project) => (
                  <option key={project.id} value={project.id}>
                    {project.name}
                  </option>
                ))}
              </select>
              <input
                className="htw-input htw-todo-input"
                aria-label="新增跨项目待办"
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                placeholder="输入待办事项，按 Enter 快速添加到选中项目…"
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
                type="submit"
                className="htw-btn htw-btn-primary htw-btn-sm htw-todo-add-btn"
                disabled={!title.trim()}
              >
                <Plus size={14} />
                添加
              </button>
            </div>
          </form>
        ) : null}

        {visibleTodos.length === 0 ? (
          <EmptyState
            compact
            icon={<CheckSquare size={20} />}
            title="没有匹配的跨项目待办"
            description="所有筛选范围内的待办已处理完毕，可以在上方直接新增。"
          />
        ) : (
          <ul className="htw-todo-list htw-focus-todo-list">
            {visibleTodos.map(({ project, todo }) => {
              const attention = todoAttention(todo);
              return (
                <li
                  key={`${project.id}-${todo.id}`}
                  className={`htw-todo-item${attention.overdue ? ' htw-is-overdue' : ''}`}
                >
                  <button
                    type="button"
                    className="htw-todo-check"
                    role="checkbox"
                    aria-checked={false}
                    aria-label={`完成待办：${todo.title}`}
                    onClick={() => toggleTodoInProject(project.id, todo.id)}
                  />
                  <div className="htw-todo-body">
                    <span className="htw-todo-title">{todo.title}</span>
                    <div className="htw-todo-meta">
                      <button
                        type="button"
                        className="htw-focus-project-chip"
                        onClick={() => openProject(project.id, 'overview')}
                      >
                        <i className={`htw-project-dot htw-tone-${project.color}`} aria-hidden="true" />
                        {project.name}
                      </button>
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
                      {todo.owner ? <span>{todo.owner}</span> : null}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <div className="htw-focus-split">
        <section className="htw-card">
          <div className="htw-card-head">
            <div>
              <h2>逾期与临期节点</h2>
              <p>已逾期或 7 天内到期的未完成节点</p>
            </div>
          </div>
          {aggregated.urgentMilestones.length === 0 ? (
            <EmptyState
              compact
              icon={<Check size={20} />}
              title="近期无紧急节点"
              description="所有项目节点推进节奏平稳。"
            />
          ) : (
            <ul className="htw-focus-feed">
              {aggregated.urgentMilestones.map(({ project, milestone, overdue, overdueDays, daysUntilDue }) => (
                <li key={`${project.id}-${milestone.id}`}>
                  <button
                    type="button"
                    className="htw-focus-feed-item"
                    onClick={() => openProject(project.id, 'milestones')}
                  >
                    <Flag size={14} className={overdue ? 'htw-is-alert-icon' : ''} aria-hidden="true" />
                    <div className="htw-focus-feed-copy">
                      <strong>{milestone.title}</strong>
                      <small>
                        {project.name} · {MILESTONE_STATUS_LABELS[milestone.status]} · {milestone.progress}%
                      </small>
                    </div>
                    <span className={`htw-badge htw-deadline-badge${overdue ? ' htw-is-overdue' : ''}`}>
                      {overdue ? `逾期 ${overdueDays} 天` : daysUntilDue === 0 ? '今天到期' : `${daysUntilDue} 天后`}
                    </span>
                    <ArrowRight size={13} aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="htw-card">
          <div className="htw-card-head">
            <div>
              <h2>跨项目高等级风险</h2>
              <p>风险值 ≥ 10 的未关闭风险</p>
            </div>
          </div>
          {aggregated.highRisks.length === 0 ? (
            <EmptyState
              compact
              icon={<ShieldAlert size={20} />}
              title="暂无高等级风险"
              description="目前各项目没有需要跨项目重点盯防的高风险项。"
            />
          ) : (
            <ul className="htw-focus-feed">
              {aggregated.highRisks.map(({ project, risk, score }) => (
                <li key={`${project.id}-${risk.id}`}>
                  <button
                    type="button"
                    className="htw-focus-feed-item"
                    onClick={() => openProject(project.id, 'risks')}
                  >
                    <span className={`htw-risk-score-chip htw-risk-${riskLevel(risk)}`}>{score}</span>
                    <div className="htw-focus-feed-copy">
                      <strong>{risk.title}</strong>
                      <small>
                        {project.name} · {risk.owner} · {RISK_LEVEL_LABELS[riskLevel(risk)]}风险
                      </small>
                    </div>
                    <ArrowRight size={13} aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
