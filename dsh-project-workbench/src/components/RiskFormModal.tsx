import { useEffect, useState, type FormEvent } from 'react';
import {
  IMPACT_LABELS,
  PROBABILITY_LABELS,
  RISK_CATEGORY_LABELS,
  RISK_LEVEL_LABELS,
  RISK_STATUS_LABELS,
  RISK_STRATEGY_LABELS,
} from '../constants';
import { addDays, formatMonthDay, todayISO } from '../lib/format';
import { flattenMilestoneTree } from '../lib/hierarchy';
import { collectOwnerOptions } from '../lib/people';
import { riskLevelForScore } from '../lib/project';
import { useWorkspace } from '../store/WorkspaceContext';
import type {
  Risk,
  RiskCategory,
  RiskInput,
  RiskStatus,
  RiskStrategy,
} from '../types';
import { Modal } from './Modal';
import { useToast } from './Toast';

interface RiskFormModalProps {
  open: boolean;
  onClose: () => void;
  risk?: Risk | null;
}

interface RiskFormState {
  title: string;
  description: string;
  category: RiskCategory;
  probability: number;
  impact: number;
  status: RiskStatus;
  strategy: RiskStrategy;
  owner: string;
  dueDate: string;
  response: string;
  milestoneId: string;
}

export function RiskFormModal({ open, onClose, risk }: RiskFormModalProps) {
  const { activeProject, addRisk, updateRisk } = useWorkspace();
  const toast = useToast();
  const isEditing = Boolean(risk);
  const [form, setForm] = useState<RiskFormState>(() => ({
    title: '',
    description: '',
    category: 'schedule',
    probability: 3,
    impact: 3,
    status: 'open',
    strategy: 'mitigate',
    owner: activeProject?.owner ?? '',
    dueDate: addDays(todayISO(), 14),
    response: '',
    milestoneId: '',
  }));
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setForm(
      risk
        ? {
            title: risk.title,
            description: risk.description,
            category: risk.category,
            probability: risk.probability,
            impact: risk.impact,
            status: risk.status,
            strategy: risk.strategy,
            owner: risk.owner,
            dueDate: risk.dueDate,
            response: risk.response,
            milestoneId: risk.milestoneId ?? '',
          }
        : {
            title: '',
            description: '',
            category: 'schedule',
            probability: 3,
            impact: 3,
            status: 'open',
            strategy: 'mitigate',
            owner: activeProject?.owner ?? '',
            dueDate: addDays(todayISO(), 14),
            response: '',
            milestoneId: '',
          },
    );
  }, [activeProject?.owner, open, risk]);

  function update<K extends keyof RiskFormState>(key: K, value: RiskFormState[K]) {
    setForm((previous) => ({ ...previous, [key]: value }));
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!form.title.trim()) {
      setError('请填写风险名称');
      return;
    }
    if (!form.owner.trim()) {
      setError('请填写风险责任人');
      return;
    }
    if (!form.dueDate) {
      setError('请选择跟踪截止日期');
      return;
    }
    setError(null);
    const input: RiskInput = {
      title: form.title.trim(),
      description: form.description.trim(),
      category: form.category,
      probability: form.probability,
      impact: form.impact,
      status: form.status,
      strategy: form.strategy,
      owner: form.owner.trim(),
      dueDate: form.dueDate,
      response: form.response.trim(),
      milestoneId: form.milestoneId || undefined,
    };
    if (risk) {
      updateRisk(risk.id, input);
      toast.success('风险记录已更新');
    } else {
      addRisk(input);
      toast.success('风险已登记');
    }
    onClose();
  }

  const score = form.probability * form.impact;
  const level = riskLevelForScore(score);
  const ownerOptions = activeProject ? collectOwnerOptions(activeProject) : [];
  const milestoneItems = activeProject ? flattenMilestoneTree(activeProject.milestones) : [];

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={isEditing ? '编辑风险记录' : '登记项目风险'}
      subtitle="评估发生概率与影响程度，明确应对策略与责任人。"
      size="lg"
      footer={
        <>
          <button type="button" className="htw-btn htw-btn-secondary" onClick={onClose}>
            取消
          </button>
          <button type="submit" form="risk-form" className="htw-btn htw-btn-primary">
            {isEditing ? '保存修改' : '登记风险'}
          </button>
        </>
      }
    >
      <form id="risk-form" className="htw-form-stack" onSubmit={handleSubmit} noValidate>
        {error ? <p className="htw-form-error-banner" role="alert">{error}</p> : null}

        <label className="htw-field">
          <span className="htw-field-label">
            风险名称 <em>*</em>
          </span>
          <input
            className="htw-input"
            value={form.title}
            onChange={(event) => update('title', event.target.value)}
            placeholder="例如：门禁网关供货周期延长"
            maxLength={80}
            data-autofocus
          />
        </label>

        <label className="htw-field">
          <span className="htw-field-label">风险描述</span>
          <textarea
            className="htw-textarea"
            rows={2}
            value={form.description}
            onChange={(event) => update('description', event.target.value)}
            placeholder="描述风险发生的原因、触发条件以及可能带来的影响。"
            maxLength={260}
          />
        </label>

        <div className="htw-form-grid htw-form-grid-2">
          <label className="htw-field">
            <span className="htw-field-label">风险类别</span>
            <select
              className="htw-select"
              value={form.category}
              onChange={(event) => update('category', event.target.value as RiskCategory)}
            >
              {Object.entries(RISK_CATEGORY_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label className="htw-field">
            <span className="htw-field-label">
              责任人 <em>*</em>
            </span>
            <input
              className="htw-input"
              value={form.owner}
              onChange={(event) => update('owner', event.target.value)}
              list="risk-owner-options"
              placeholder="姓名"
              maxLength={30}
            />
            <datalist id="risk-owner-options">
              {ownerOptions.map((name) => (
                <option key={name} value={name} />
              ))}
            </datalist>
          </label>
          <label className="htw-field">
            <span className="htw-field-label">发生概率</span>
            <select
              className="htw-select"
              value={form.probability}
              onChange={(event) => update('probability', Number(event.target.value))}
            >
              {Object.entries(PROBABILITY_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {value} · {label}
                </option>
              ))}
            </select>
          </label>
          <label className="htw-field">
            <span className="htw-field-label">影响程度</span>
            <select
              className="htw-select"
              value={form.impact}
              onChange={(event) => update('impact', Number(event.target.value))}
            >
              {Object.entries(IMPACT_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {value} · {label}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className={`htw-risk-score-preview htw-risk-${level}`} aria-live="polite">
          <div className="htw-risk-score-value">
            <span>风险值</span>
            <strong>{score}</strong>
          </div>
          <div className="htw-risk-score-copy">
            <span className={`htw-badge htw-risk-badge htw-risk-${level}`}>{RISK_LEVEL_LABELS[level]}</span>
            <p>风险值 = 发生概率 × 影响程度，15 分及以上为严重风险。</p>
          </div>
        </div>

        <div className="htw-form-grid htw-form-grid-2">
          <label className="htw-field">
            <span className="htw-field-label">当前状态</span>
            <select
              className="htw-select"
              value={form.status}
              onChange={(event) => update('status', event.target.value as RiskStatus)}
            >
              {Object.entries(RISK_STATUS_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label className="htw-field">
            <span className="htw-field-label">应对策略</span>
            <select
              className="htw-select"
              value={form.strategy}
              onChange={(event) => update('strategy', event.target.value as RiskStrategy)}
            >
              {Object.entries(RISK_STRATEGY_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label className="htw-field">
            <span className="htw-field-label">
              跟踪截止日期 <em>*</em>
            </span>
            <input
              className="htw-input"
              type="date"
              value={form.dueDate}
              onChange={(event) => update('dueDate', event.target.value)}
            />
            <span className="htw-field-hint">当前为 {formatMonthDay(form.dueDate)}</span>
          </label>
          <label className="htw-field">
            <span className="htw-field-label">关联节点</span>
            <select
              className="htw-select"
              value={form.milestoneId}
              onChange={(event) => update('milestoneId', event.target.value)}
            >
              <option value="">不关联具体节点</option>
              {milestoneItems.map((item) => (
                <option key={item.milestone.id} value={item.milestone.id}>
                  {'　'.repeat(item.depth)}
                  {item.depth > 0 ? '└ ' : ''}
                  {item.milestone.title}
                </option>
              ))}
            </select>
          </label>
        </div>

        <label className="htw-field">
          <span className="htw-field-label">应对措施</span>
          <textarea
            className="htw-textarea"
            rows={3}
            value={form.response}
            onChange={(event) => update('response', event.target.value)}
            placeholder="写下已经采取或计划采取的应对动作、负责人和预期结果。"
            maxLength={400}
          />
        </label>
      </form>
    </Modal>
  );
}
