import { useEffect, useState, type FormEvent } from 'react';
import {
  CADENCE_LABELS,
  STAKEHOLDER_STANCE_LABELS,
  STAKEHOLDER_TYPE_LABELS,
} from '../constants';
import { useWorkspace } from '../store/WorkspaceContext';
import type {
  CommunicationCadence,
  Stakeholder,
  StakeholderInput,
  StakeholderStance,
  StakeholderType,
} from '../types';
import { Modal } from './Modal';
import { useToast } from './Toast';

interface StakeholderFormModalProps {
  open: boolean;
  onClose: () => void;
  stakeholder?: Stakeholder | null;
}

interface StakeholderFormState {
  name: string;
  organization: string;
  role: string;
  type: StakeholderType;
  influence: number;
  interest: number;
  stance: StakeholderStance;
  contact: string;
  cadence: CommunicationCadence;
  strategy: string;
  notes: string;
}

/** Same threshold as the panel-wide "high influence" grouping: 4–5 is high, 1–3 is not. */
function quadrantFor(influence: number, interest: number): string {
  if (influence >= 4 && interest >= 4) return '重点维护';
  if (influence >= 4) return '保持满意';
  if (interest >= 4) return '及时同步';
  return '定期观察';
}

export function StakeholderFormModal({ open, onClose, stakeholder }: StakeholderFormModalProps) {
  const { addStakeholder, updateStakeholder } = useWorkspace();
  const toast = useToast();
  const isEditing = Boolean(stakeholder);
  const [form, setForm] = useState<StakeholderFormState>(() => ({
    name: '',
    organization: '',
    role: '',
    type: 'client',
    influence: 3,
    interest: 3,
    stance: 'neutral',
    contact: '',
    cadence: 'monthly',
    strategy: '',
    notes: '',
  }));
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setForm(
      stakeholder
        ? {
            name: stakeholder.name,
            organization: stakeholder.organization,
            role: stakeholder.role,
            type: stakeholder.type,
            influence: stakeholder.influence,
            interest: stakeholder.interest,
            stance: stakeholder.stance,
            contact: stakeholder.contact,
            cadence: stakeholder.cadence,
            strategy: stakeholder.strategy,
            notes: stakeholder.notes,
          }
        : {
            name: '',
            organization: '',
            role: '',
            type: 'client',
            influence: 3,
            interest: 3,
            stance: 'neutral',
            contact: '',
            cadence: 'monthly',
            strategy: '',
            notes: '',
          },
    );
  }, [open, stakeholder]);

  function update<K extends keyof StakeholderFormState>(key: K, value: StakeholderFormState[K]) {
    setForm((previous) => ({ ...previous, [key]: value }));
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!form.name.trim()) {
      setError('请填写角色姓名或组织名称');
      return;
    }
    setError(null);
    const input: StakeholderInput = {
      name: form.name.trim(),
      organization: form.organization.trim(),
      role: form.role.trim(),
      type: form.type,
      influence: form.influence,
      interest: form.interest,
      stance: form.stance,
      contact: form.contact.trim(),
      cadence: form.cadence,
      strategy: form.strategy.trim(),
      notes: form.notes.trim(),
    };
    if (stakeholder) {
      updateStakeholder(stakeholder.id, input);
      toast.success('周边关系已更新');
    } else {
      addStakeholder(input);
      toast.success('周边关系已记录');
    }
    onClose();
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={isEditing ? '编辑周边关系' : '记录周边关系'}
      subtitle="识别项目周边的关键角色，判断其影响力、关注点与当前立场。"
      size="lg"
      footer={
        <>
          <button type="button" className="htw-btn htw-btn-secondary" onClick={onClose}>
            取消
          </button>
          <button type="submit" form="stakeholder-form" className="htw-btn htw-btn-primary">
            {isEditing ? '保存修改' : '保存关系'}
          </button>
        </>
      }
    >
      <form id="stakeholder-form" className="htw-form-stack" onSubmit={handleSubmit} noValidate>
        {error ? <p className="htw-form-error-banner" role="alert">{error}</p> : null}

        <div className="htw-form-grid htw-form-grid-2">
          <label className="htw-field">
            <span className="htw-field-label">
              姓名 / 角色名称 <em>*</em>
            </span>
            <input
              className="htw-input"
              value={form.name}
              onChange={(event) => update('name', event.target.value)}
              placeholder="例如：陈国栋 或 入驻企业代表联合会"
              maxLength={60}
              data-autofocus
            />
          </label>
          <label className="htw-field">
            <span className="htw-field-label">所属组织</span>
            <input
              className="htw-input"
              value={form.organization}
              onChange={(event) => update('organization', event.target.value)}
              placeholder="部门、公司或机构名称"
              maxLength={60}
            />
          </label>
          <label className="htw-field">
            <span className="htw-field-label">角色 / 职务</span>
            <input
              className="htw-input"
              value={form.role}
              onChange={(event) => update('role', event.target.value)}
              placeholder="例如：副主任、运营总监"
              maxLength={60}
            />
          </label>
          <label className="htw-field">
            <span className="htw-field-label">关系类型</span>
            <select
              className="htw-select"
              value={form.type}
              onChange={(event) => update('type', event.target.value as StakeholderType)}
            >
              {Object.entries(STAKEHOLDER_TYPE_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="htw-stakeholder-scale-grid">
          <div className="htw-field">
            <span className="htw-field-label">影响力</span>
            <div className="htw-range-field">
              <input
                className="htw-range"
                type="range"
                min={1}
                max={5}
                step={1}
                value={form.influence}
                aria-label="影响力"
                style={{ ['--fill' as string]: `${((form.influence - 1) / 4) * 100}%` }}
                onChange={(event) => update('influence', Number(event.target.value))}
              />
              <output>{form.influence}</output>
            </div>
            <span className="htw-field-hint">对项目决策、资源或推进节奏的影响程度</span>
          </div>
          <div className="htw-field">
            <span className="htw-field-label">关注度</span>
            <div className="htw-range-field">
              <input
                className="htw-range"
                type="range"
                min={1}
                max={5}
                step={1}
                value={form.interest}
                aria-label="关注度"
                style={{ ['--fill' as string]: `${((form.interest - 1) / 4) * 100}%` }}
                onChange={(event) => update('interest', Number(event.target.value))}
              />
              <output>{form.interest}</output>
            </div>
            <span className="htw-field-hint">对该项目进展与结果的关心、参与程度</span>
          </div>
        </div>

        <div className="htw-quadrant-preview">
          <span>当前定位</span>
          <strong>{quadrantFor(form.influence, form.interest)}</strong>
          <small>影响力 {form.influence} · 关注度 {form.interest}</small>
        </div>

        <div className="htw-form-grid htw-form-grid-2">
          <label className="htw-field">
            <span className="htw-field-label">当前立场</span>
            <select
              className="htw-select"
              value={form.stance}
              onChange={(event) => update('stance', event.target.value as StakeholderStance)}
            >
              {Object.entries(STAKEHOLDER_STANCE_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label className="htw-field">
            <span className="htw-field-label">沟通节奏</span>
            <select
              className="htw-select"
              value={form.cadence}
              onChange={(event) => update('cadence', event.target.value as CommunicationCadence)}
            >
              {Object.entries(CADENCE_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        </div>

        <label className="htw-field">
          <span className="htw-field-label">联系方式</span>
          <input
            className="htw-input"
            value={form.contact}
            onChange={(event) => update('contact', event.target.value)}
            placeholder="邮箱、电话或对接窗口"
            maxLength={100}
          />
        </label>

        <label className="htw-field">
          <span className="htw-field-label">沟通策略</span>
          <textarea
            className="htw-textarea"
            rows={2}
            value={form.strategy}
            onChange={(event) => update('strategy', event.target.value)}
            placeholder="说明由谁、以什么频率、围绕哪些议题与其沟通。"
            maxLength={300}
          />
        </label>

        <label className="htw-field">
          <span className="htw-field-label">备注</span>
          <textarea
            className="htw-textarea"
            rows={2}
            value={form.notes}
            onChange={(event) => update('notes', event.target.value)}
            placeholder="记录其核心诉求、潜在顾虑或需要特别留意的事项。"
            maxLength={300}
          />
        </label>
      </form>
    </Modal>
  );
}
