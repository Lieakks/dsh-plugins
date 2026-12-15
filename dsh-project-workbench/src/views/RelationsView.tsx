import { useMemo, useRef, useState } from 'react';
import {
  Pencil,
  Plus,
  Search,
  Trash2,
  UsersRound,
  X,
} from 'lucide-react';
import { Avatar } from '../components/Avatar';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { EmptyState } from '../components/EmptyState';
import { ScaleDots } from '../components/ScaleDots';
import { StakeholderFormModal } from '../components/StakeholderFormModal';
import {
  StanceLegend,
  StakeholderMap,
  StakeholderQuadrantGuide,
} from '../components/StakeholderMap';
import { useToast } from '../components/Toast';
import {
  CADENCE_LABELS,
  STAKEHOLDER_STANCE_LABELS,
  STAKEHOLDER_TYPE_LABELS,
} from '../constants';
import { priorityRelations } from '../lib/project';
import { useWorkspace } from '../store/WorkspaceContext';
import type { Stakeholder, StakeholderStance } from '../types';

type StanceFilter = 'all' | StakeholderStance;

const STANCE_ORDER: StakeholderStance[] = ['supportive', 'neutral', 'resistant', 'unknown'];

export function RelationsView() {
  const { activeProject: project, deleteStakeholder } = useWorkspace();
  const toast = useToast();
  const [stanceFilter, setStanceFilter] = useState<StanceFilter>('all');
  const [query, setQuery] = useState('');
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Stakeholder | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Stakeholder | null>(null);
  const addButtonRef = useRef<HTMLButtonElement>(null);

  const derived = useMemo(() => {
    if (!project) return null;
    const people = [...project.stakeholders].sort((a, b) => {
      const byInfluence = b.influence - a.influence;
      if (byInfluence !== 0) return byInfluence;
      const byInterest = b.interest - a.interest;
      if (byInterest !== 0) return byInterest;
      return a.name.localeCompare(b.name, 'zh-Hans-CN');
    });
    const stanceCounts: Record<StakeholderStance, number> = {
      supportive: 0,
      neutral: 0,
      resistant: 0,
      unknown: 0,
    };
    for (const person of people) stanceCounts[person.stance] += 1;
    const highInfluence = people.filter((person) => person.influence >= 4);
    const needAttention = highInfluence.filter((person) => person.stance !== 'supportive');
    const priority = priorityRelations(project).slice(0, 3);
    return { people, stanceCounts, highInfluence, needAttention, priority };
  }, [project]);

  const visible = useMemo(() => {
    if (!derived) return [];
    const keyword = query.trim().toLowerCase();
    return derived.people.filter((person) => {
      if (stanceFilter !== 'all' && person.stance !== stanceFilter) return false;
      if (!keyword) return true;
      return [
        person.name,
        person.organization,
        person.role,
        person.contact,
        person.strategy,
        person.notes,
        STAKEHOLDER_TYPE_LABELS[person.type],
      ]
        .join(' ')
        .toLowerCase()
        .includes(keyword);
    });
  }, [derived, query, stanceFilter]);

  if (!project || !derived) return null;

  const { people, stanceCounts, highInfluence, needAttention, priority } = derived;
  const hasPeople = people.length > 0;

  function openCreate() {
    setEditing(null);
    setFormOpen(true);
  }

  function openEdit(person: Stakeholder) {
    setEditing(person);
    setFormOpen(true);
  }

  function handleDelete() {
    if (!deleteTarget) return;
    deleteStakeholder(deleteTarget.id);
    toast.success('周边关系已删除');
  }

  function clearFilters() {
    setStanceFilter('all');
    setQuery('');
  }

  return (
    <div className="htw-page htw-relations-page">
      {!hasPeople ? (
        <div className="htw-card htw-empty-card">
          <EmptyState
            icon={<UsersRound size={24} />}
            title="还没有周边关系记录"
            description="识别项目周边的关键角色，记录他们的影响力、关注点、立场与沟通策略，让协作更有把握。"
            action={
              <button ref={addButtonRef} type="button" className="htw-btn htw-btn-primary" onClick={openCreate}>
                <Plus size={16} />
                记录第一条关系
              </button>
            }
          />
        </div>
      ) : (
        <>
          <div className="htw-relations-top">
            <section className="htw-card htw-relations-map-card">
              <div className="htw-card-head">
                <div>
                  <h2>关系地图</h2>
                  <p>横轴为关注度，纵轴为影响力；点击圆点可直接编辑</p>
                </div>
                <button ref={addButtonRef} type="button" className="htw-btn htw-btn-secondary htw-btn-sm" onClick={openCreate}>
                  <Plus size={15} />
                  记录关系
                </button>
              </div>
              <StakeholderMap stakeholders={people} onSelect={openEdit} />
              <div className="htw-map-legends">
                <StanceLegend />
                <StakeholderQuadrantGuide />
              </div>
            </section>

            <section className="htw-card htw-relations-focus-card">
              <div className="htw-card-head">
                <div>
                  <h2>沟通重点</h2>
                  <p>
                    {highInfluence.length} 位高影响角色 · {needAttention.length} 位需重点沟通
                  </p>
                </div>
              </div>
              <ol className="htw-focus-list">
                {priority.map((person) => (
                  <li key={person.id} className="htw-focus-item">
                    <Avatar name={person.name} size="md" />
                    <div className="htw-focus-copy">
                      <div className="htw-focus-title">
                        <strong>{person.name}</strong>
                        <span className={`htw-badge htw-stance-badge htw-stance-${person.stance}`}>
                          {STAKEHOLDER_STANCE_LABELS[person.stance]}
                        </span>
                      </div>
                      <p>
                        {person.role || '周边角色'}
                        {person.organization ? ` · ${person.organization}` : ''}
                      </p>
                      {person.strategy ? <small>{person.strategy}</small> : null}
                    </div>
                  </li>
                ))}
              </ol>
              <div className="htw-card-footnote">
                按影响力、关注度与当前立场综合排序，建议优先安排沟通。
              </div>
            </section>
          </div>

          <div className="htw-relation-toolbar">
            <div className="htw-filter-pills" role="group" aria-label="按立场筛选周边关系">
              <button
                type="button"
                className={`htw-filter-pill ${stanceFilter === 'all' ? 'htw-is-active' : ''}`}
                aria-pressed={stanceFilter === 'all'}
                onClick={() => setStanceFilter('all')}
              >
                全部
                <span>{people.length}</span>
              </button>
              {STANCE_ORDER.map((stance) => (
                <button
                  key={stance}
                  type="button"
                  className={`htw-filter-pill ${stanceFilter === stance ? 'htw-is-active' : ''}`}
                  aria-pressed={stanceFilter === stance}
                  onClick={() => setStanceFilter(stance)}
                >
                  <i className={`htw-stance-swatch htw-stance-${stance}`} aria-hidden="true" />
                  {STAKEHOLDER_STANCE_LABELS[stance]}
                  <span>{stanceCounts[stance]}</span>
                </button>
              ))}
            </div>
            <div className="htw-relation-toolbar-right">
              <div className="htw-search-box">
                <Search size={16} aria-hidden="true" />
                <input aria-label="搜索周边关系"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="搜索姓名、组织或沟通策略"
                />
                {query ? (
                  <button type="button" aria-label="清除搜索" onClick={() => setQuery('')}>
                    <X size={14} />
                  </button>
                ) : null}
              </div>
            </div>
          </div>

          {visible.length === 0 ? (
            <div className="htw-card htw-empty-card">
              <EmptyState
                icon={<Search size={22} />}
                title="没有符合条件的周边关系"
                description="调整立场筛选或搜索关键词后再看看。"
                action={
                  <button type="button" className="htw-btn htw-btn-secondary" onClick={clearFilters}>
                    清除筛选
                  </button>
                }
              />
            </div>
          ) : (
            <div className="htw-relation-grid">
              {visible.map((person) => (
                <article className="htw-card htw-relation-card" key={person.id}>
                  <div className="htw-relation-card-head">
                    <Avatar name={person.name} size="lg" />
                    <div className="htw-relation-card-title">
                      <h3>{person.name}</h3>
                      <p>
                        {person.role || '周边角色'}
                        {person.organization ? ` · ${person.organization}` : ''}
                      </p>
                    </div>
                    <div className="htw-row-actions">
                      <button
                        type="button"
                        className="htw-icon-btn"
                        aria-label={`编辑周边关系：${person.name}`}
                        title="编辑周边关系"
                        onClick={() => openEdit(person)}
                      >
                        <Pencil size={15} />
                      </button>
                      <button
                        type="button"
                        className="htw-icon-btn htw-icon-btn-danger"
                        aria-label={`删除周边关系：${person.name}`}
                        title="删除周边关系"
                        onClick={() => setDeleteTarget(person)}
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                  </div>

                  <div className="htw-relation-card-badges">
                    <span className={`htw-badge htw-stance-badge htw-stance-${person.stance}`}>
                      {STAKEHOLDER_STANCE_LABELS[person.stance]}
                    </span>
                    <span className="htw-category-tag">{STAKEHOLDER_TYPE_LABELS[person.type]}</span>
                    <span className="htw-cadence-tag">{CADENCE_LABELS[person.cadence]}</span>
                  </div>

                  <div className="htw-relation-scales">
                    <div>
                      <span>影响力</span>
                      <ScaleDots value={person.influence} tone="forest" label={`影响力 ${person.influence} / 5`} />
                    </div>
                    <div>
                      <span>关注度</span>
                      <ScaleDots value={person.interest} tone="sky" label={`关注度 ${person.interest} / 5`} />
                    </div>
                  </div>

                  {person.strategy ? (
                    <p className="htw-relation-strategy">
                      <strong>沟通策略</strong>
                      <span>{person.strategy}</span>
                    </p>
                  ) : null}
                  {person.notes ? <p className="htw-relation-notes">{person.notes}</p> : null}
                  {person.contact ? (
                    <p className="htw-relation-contact" title={person.contact}>
                      {person.contact}
                    </p>
                  ) : null}
                </article>
              ))}
            </div>
          )}
        </>
      )}

      <StakeholderFormModal open={formOpen} onClose={() => setFormOpen(false)} stakeholder={editing} />
      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="删除周边关系"
        description={
          <>
            确定要删除「<strong>{deleteTarget?.name}</strong>」的周边关系记录吗？该角色的影响力、立场与沟通策略将一并移除，
            此操作无法撤销。
          </>
        }
        confirmLabel="删除关系"
        onConfirm={handleDelete}
        onClose={() => setDeleteTarget(null)}
        fallbackFocusRef={addButtonRef}
      />
    </div>
  );
}
