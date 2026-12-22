import { useMemo, useRef, useState } from 'react';
import {
  CalendarDays,
  Flag,
  ListTodo,
  Pencil,
  Plus,
  Search,
  ShieldAlert,
  Trash2,
  X,
} from 'lucide-react';
import { Avatar } from '../components/Avatar';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { EmptyState } from '../components/EmptyState';
import { RiskFormModal } from '../components/RiskFormModal';
import { RiskLevelLegend, RiskMatrix, type RiskMatrixCell } from '../components/RiskMatrix';
import { TodoFormModal } from '../components/TodoFormModal';
import { useToast } from '../components/Toast';
import {
  RISK_CATEGORY_LABELS,
  RISK_LEVEL_LABELS,
  RISK_LEVEL_ORDER,
  RISK_STATUS_LABELS,
  RISK_STRATEGY_LABELS,
} from '../constants';
import { formatMonthDay } from '../lib/format';
import { activeRisks, riskLevel, riskScore } from '../lib/project';
import { useWorkspace } from '../store/WorkspaceContext';
import type { Risk, RiskLevel, RiskStatus, TodoInput } from '../types';

type LevelFilter = 'all' | RiskLevel;
type StatusFilter = 'all' | RiskStatus;

export function RisksView() {
  const { activeProject: project, deleteRisk } = useWorkspace();
  const toast = useToast();
  const [levelFilter, setLevelFilter] = useState<LevelFilter>('all');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [selectedCell, setSelectedCell] = useState<RiskMatrixCell | null>(null);
  const [query, setQuery] = useState('');
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Risk | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Risk | null>(null);
  const [todoDraft, setTodoDraft] = useState<Partial<TodoInput> | null>(null);
  const [todoModalOpen, setTodoModalOpen] = useState(false);
  const addButtonRef = useRef<HTMLButtonElement>(null);

  const derived = useMemo(() => {
    if (!project) return null;
    const risks = [...project.risks].sort((a, b) => {
      const byScore = riskScore(b) - riskScore(a);
      if (byScore !== 0) return byScore;
      return (a.dueDate || '9999').localeCompare(b.dueDate || '9999');
    });
    const open = activeRisks(project).sort((a, b) => riskScore(b) - riskScore(a));
    const levelCounts: Record<RiskLevel, number> = { critical: 0, high: 0, medium: 0, low: 0 };
    for (const risk of risks) levelCounts[riskLevel(risk)] += 1;
    const milestoneTitle = new Map(project.milestones.map((milestone) => [milestone.id, milestone.title]));
    return { risks, open, levelCounts, milestoneTitle };
  }, [project]);

  const visible = useMemo(() => {
    if (!derived) return [];
    const keyword = query.trim().toLowerCase();
    return derived.risks.filter((risk) => {
      if (selectedCell) {
        if (risk.status === 'closed') return false;
        if (
          risk.probability !== selectedCell.probability ||
          risk.impact !== selectedCell.impact
        ) {
          return false;
        }
      }
      if (levelFilter !== 'all' && riskLevel(risk) !== levelFilter) return false;
      if (statusFilter !== 'all' && risk.status !== statusFilter) return false;
      if (!keyword) return true;
      return [
        risk.title,
        risk.description,
        risk.owner,
        risk.response,
        RISK_CATEGORY_LABELS[risk.category],
      ]
        .join(' ')
        .toLowerCase()
        .includes(keyword);
    });
  }, [derived, levelFilter, query, selectedCell, statusFilter]);

  if (!project || !derived) return null;

  const { risks, open, levelCounts, milestoneTitle } = derived;
  const hasRisks = risks.length > 0;
  const closeCount = risks.filter((risk) => risk.status === 'closed').length;
  const highPriority = open.slice(0, 3);

  function openCreate() {
    setEditing(null);
    setFormOpen(true);
  }

  function openEdit(risk: Risk) {
    setEditing(risk);
    setFormOpen(true);
  }

  function handleDelete() {
    if (!deleteTarget) return;
    deleteRisk(deleteTarget.id);
    toast.success('风险记录已删除');
  }

  function clearFilters() {
    setLevelFilter('all');
    setStatusFilter('all');
    setSelectedCell(null);
    setQuery('');
  }

  return (
    <div className="htw-page htw-risks-page">
      <div className="htw-risk-top-grid">
        <section className="htw-card htw-risk-matrix-card">
          <div className="htw-card-head">
            <div>
              <h2>风险矩阵</h2>
              <p>仅统计未关闭风险 · 点击格子可筛选对应风险</p>
            </div>
            <RiskLevelLegend />
          </div>
          <RiskMatrix
            risks={project.risks}
            selectedCell={selectedCell}
            onSelectCell={setSelectedCell}
          />
        </section>

        <section className="htw-card htw-risk-priority-card">
          <div className="htw-card-head">
            <div>
              <h2>优先处置</h2>
              <p>未关闭风险中风险值最高的 {highPriority.length} 项</p>
            </div>
          </div>
          {highPriority.length === 0 ? (
            <EmptyState
              compact
              icon={<ShieldAlert size={20} />}
              title="没有未关闭的风险"
              description="继续在项目推进中识别新风险，并及时登记到风险矩阵。"
            />
          ) : (
            <ol className="htw-priority-risk-list">
              {highPriority.map((risk) => {
                const level = riskLevel(risk);
                return (
                  <li key={risk.id} className="htw-priority-risk-item">
                    <span className={`htw-risk-score-chip htw-risk-${level}`} aria-label={`风险值 ${riskScore(risk)}`}>
                      {riskScore(risk)}
                    </span>
                    <div className="htw-priority-risk-copy">
                      <div className="htw-priority-risk-title">
                        <strong>{risk.title}</strong>
                        <span className={`htw-badge htw-risk-status htw-risk-status-${risk.status}`}>
                          {RISK_STATUS_LABELS[risk.status]}
                        </span>
                      </div>
                      <p>
                        {RISK_CATEGORY_LABELS[risk.category]} · {risk.owner} · 跟踪至 {formatMonthDay(risk.dueDate)}
                      </p>
                    </div>
                  </li>
                );
              })}
            </ol>
          )}
          <div className="htw-card-footnote">
            共 {open.length} 项未关闭风险，其中 {open.filter((risk) => riskScore(risk) >= 10).length} 项为高等级风险。
          </div>
        </section>
      </div>

      <section className="htw-card htw-risk-register">
        <div className="htw-card-head">
          <div>
            <h2>风险登记册</h2>
            <p>
              共 {risks.length} 项风险 · {open.length} 项未关闭 · {closeCount} 项已关闭
            </p>
          </div>
          <button ref={addButtonRef} type="button" className="htw-btn htw-btn-primary" onClick={openCreate}>
            <Plus size={16} />
            登记风险
          </button>
        </div>

        <div className="htw-risk-toolbar">
          <div className="htw-filter-pills" role="group" aria-label="按风险等级筛选">
            <button
              type="button"
              className={`htw-filter-pill ${levelFilter === 'all' ? 'htw-is-active' : ''}`}
              aria-pressed={levelFilter === 'all'}
              onClick={() => setLevelFilter('all')}
            >
              全部
              <span>{risks.length}</span>
            </button>
            {RISK_LEVEL_ORDER.map((level) => (
              <button
                key={level}
                type="button"
                className={`htw-filter-pill htw-filter-pill-level ${levelFilter === level ? 'htw-is-active' : ''}`}
                aria-pressed={levelFilter === level}
                onClick={() => setLevelFilter(level)}
              >
                <i className={`htw-risk-dot htw-fill-${level}`} aria-hidden="true" />
                {RISK_LEVEL_LABELS[level]}
                <span>{levelCounts[level]}</span>
              </button>
            ))}
          </div>
          <div className="htw-risk-toolbar-right">
            {selectedCell ? (
              <button
                type="button"
                className="htw-matrix-filter-chip"
                onClick={() => setSelectedCell(null)}
                title="清除矩阵格子筛选"
              >
                概率 {selectedCell.probability} × 影响 {selectedCell.impact}
                <X size={12} aria-hidden="true" />
              </button>
            ) : null}
            <div className="htw-search-box">
              <Search size={16} aria-hidden="true" />
              <input aria-label="搜索风险"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="搜索风险、责任人或措施"
              />
              {query ? (
                <button type="button" aria-label="清除搜索" onClick={() => setQuery('')}>
                  <X size={14} />
                </button>
              ) : null}
            </div>
            <label className="htw-select-box">
              <span className="htw-sr-only">按状态筛选</span>
              <select
                value={statusFilter}
                onChange={(event) => setStatusFilter(event.target.value as StatusFilter)}
              >
                <option value="all">全部状态</option>
                {Object.entries(RISK_STATUS_LABELS).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </div>

        {!hasRisks ? (
          <EmptyState
            icon={<ShieldAlert size={24} />}
            title="还没有风险记录"
            description="把可能影响进度、成本、质量或范围的不确定因素登记下来，提前准备应对方案。"
            action={
              <button type="button" className="htw-btn htw-btn-primary" onClick={openCreate}>
                <Plus size={16} />
                登记第一项风险
              </button>
            }
          />
        ) : visible.length === 0 ? (
          <EmptyState
            icon={<Search size={22} />}
            title="没有符合条件的风险"
            description="调整等级、状态或搜索关键词后再看看。"
            action={
              <button type="button" className="htw-btn htw-btn-secondary" onClick={clearFilters}>
                清除筛选
              </button>
            }
          />
        ) : (
          <div className="htw-risk-list">
            {visible.map((risk) => {
              const level = riskLevel(risk);
              const linkedMilestone = risk.milestoneId ? milestoneTitle.get(risk.milestoneId) : undefined;
              return (
                <article className={`htw-risk-row ${risk.status === 'closed' ? 'htw-is-closed' : ''}`} key={risk.id}>
                  <div className={`htw-risk-score-chip htw-risk-${level}`} aria-label={`风险值 ${riskScore(risk)}`}>
                    {riskScore(risk)}
                  </div>
                  <div className="htw-risk-row-main">
                    <div className="htw-risk-row-head">
                      <h3>{risk.title}</h3>
                      <span className={`htw-badge htw-risk-status htw-risk-status-${risk.status}`}>
                        {RISK_STATUS_LABELS[risk.status]}
                      </span>
                      <span className="htw-category-tag">{RISK_CATEGORY_LABELS[risk.category]}</span>
                    </div>
                    <p className="htw-risk-row-desc">{risk.description || '还没有填写风险描述。'}</p>
                    <div className="htw-risk-meta">
                      <span className="htw-meta-piece">
                        <Avatar name={risk.owner} size="xs" />
                        {risk.owner}
                      </span>
                      <span className="htw-meta-piece">
                        <CalendarDays size={14} />
                        跟踪至 {formatMonthDay(risk.dueDate)}
                      </span>
                      <span className="htw-meta-piece">策略：{RISK_STRATEGY_LABELS[risk.strategy]}</span>
                      {linkedMilestone ? (
                        <span className="htw-meta-piece">
                          <Flag size={14} />
                          {linkedMilestone}
                        </span>
                      ) : null}
                    </div>
                    {risk.response ? (
                      <p className="htw-risk-response">
                        <strong>应对措施</strong>
                        <span>{risk.response}</span>
                      </p>
                    ) : null}
                  </div>
                  <div className="htw-row-actions">
                    <button
                      type="button"
                      className="htw-icon-btn"
                      aria-label={`将风险「${risk.title}」加入待办`}
                      title="加入待办"
                      onClick={() => {
                        const score = riskScore(risk);
                        setTodoDraft({
                          title: `应对风险：${risk.title}`,
                          priority: score >= 10 ? 'high' : score >= 5 ? 'medium' : 'low',
                          owner: risk.owner,
                          dueDate: risk.dueDate,
                          milestoneId: risk.milestoneId,
                          note: risk.response || undefined,
                        });
                        setTodoModalOpen(true);
                      }}
                    >
                      <ListTodo size={16} />
                    </button>
                    <button
                      type="button"
                      className="htw-icon-btn"
                      aria-label={`编辑风险：${risk.title}`}
                      title="编辑风险"
                      onClick={() => openEdit(risk)}
                    >
                      <Pencil size={16} />
                    </button>
                    <button
                      type="button"
                      className="htw-icon-btn htw-icon-btn-danger"
                      aria-label={`删除风险：${risk.title}`}
                      title="删除风险"
                      onClick={() => setDeleteTarget(risk)}
                    >
                      <Trash2 size={16} />
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      <RiskFormModal open={formOpen} onClose={() => setFormOpen(false)} risk={editing} />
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
        title="删除风险记录"
        description={
          <>
            确定要删除风险「<strong>{deleteTarget?.title}</strong>」吗？相关评估与应对措施将一并移除，
            此操作无法撤销。
          </>
        }
        confirmLabel="删除风险"
        onConfirm={handleDelete}
        onClose={() => setDeleteTarget(null)}
        fallbackFocusRef={addButtonRef}
      />
    </div>
  );
}
