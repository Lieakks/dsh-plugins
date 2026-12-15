import { useEffect, useState, type FormEvent } from 'react';
import { MILESTONE_CATEGORIES, MILESTONE_STATUS_LABELS } from '../constants';
import { addDays, formatMonthDay, todayISO } from '../lib/format';
import { collectOwnerOptions } from '../lib/people';
import { normalizeMilestone, resolveMilestoneRanges, statusForProgress } from '../lib/project';
import { useWorkspace } from '../store/WorkspaceContext';
import type { Milestone, MilestoneInput, MilestoneStatus } from '../types';
import { Modal } from './Modal';
import { useToast } from './Toast';

interface MilestoneFormModalProps {
  open: boolean;
  onClose: () => void;
  milestone?: Milestone | null;
}

interface MilestoneFormState {
  title: string;
  description: string;
  owner: string;
  startDate: string;
  dueDate: string;
  status: MilestoneStatus;
  progress: number;
  weight: number;
  category: string;
}

const WEIGHT_OPTIONS = [
  { value: 1, label: '1 · 轻量' },
  { value: 2, label: '2 · 一般' },
  { value: 3, label: '3 · 标准' },
  { value: 4, label: '4 · 重要' },
  { value: 5, label: '5 · 关键' },
];

function defaultMilestoneDates(projectStartDate: string | undefined, projectEndDate: string | undefined) {
  const today = todayISO();
  const startDate = projectStartDate && projectStartDate > today ? projectStartDate : today;
  let dueDate = addDays(startDate, 14);
  if (projectEndDate && projectEndDate >= startDate && dueDate > projectEndDate) {
    dueDate = projectEndDate;
  }
  return { startDate, dueDate };
}

export function MilestoneFormModal({ open, onClose, milestone }: MilestoneFormModalProps) {
  const { activeProject, addMilestone, updateMilestone } = useWorkspace();
  const toast = useToast();
  const isEditing = Boolean(milestone);
  const [form, setForm] = useState<MilestoneFormState>(() => ({
    title: '',
    description: '',
    owner: activeProject?.owner ?? '',
    ...defaultMilestoneDates(activeProject?.startDate, activeProject?.endDate),
    status: 'not_started',
    progress: 0,
    weight: 2,
    category: '规划',
  }));
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    const resolvedStart =
      milestone && activeProject
        ? (resolveMilestoneRanges(activeProject).find((range) => range.milestone.id === milestone.id)?.startDate ??
          activeProject.startDate)
        : undefined;
    setForm(
      milestone
        ? {
            title: milestone.title,
            description: milestone.description,
            owner: milestone.owner,
            startDate: milestone.startDate ?? resolvedStart ?? activeProject?.startDate ?? todayISO(),
            dueDate: milestone.dueDate,
            status: milestone.status,
            progress: milestone.progress,
            weight: milestone.weight,
            category: milestone.category,
          }
        : {
            title: '',
            description: '',
            owner: activeProject?.owner ?? '',
            ...defaultMilestoneDates(activeProject?.startDate, activeProject?.endDate),
            status: 'not_started',
            progress: 0,
            weight: 2,
            category: '规划',
          },
    );
  }, [activeProject, milestone, open]);

  function update<K extends keyof MilestoneFormState>(key: K, value: MilestoneFormState[K]) {
    setForm((previous) => ({ ...previous, [key]: value }));
  }

  function handleStatusChange(status: MilestoneStatus) {
    setForm((previous) => ({
      ...previous,
      status,
      progress: normalizeMilestone(status, previous.progress).progress,
    }));
  }

  function handleProgressChange(progress: number) {
    setForm((previous) => ({
      ...previous,
      progress,
      status: statusForProgress(previous.status, progress),
    }));
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!form.title.trim()) {
      setError('请填写节点名称');
      return;
    }
    if (!form.owner.trim()) {
      setError('请填写节点负责人');
      return;
    }
    if (!form.startDate) {
      setError('请选择节点开始日期');
      return;
    }
    if (!form.dueDate) {
      setError('请选择节点截止日期');
      return;
    }
    if (form.startDate > form.dueDate) {
      setError('节点开始日期不能晚于截止日期');
      return;
    }
    setError(null);
    const normalized = normalizeMilestone(form.status, form.progress);
    const input: MilestoneInput = {
      title: form.title.trim(),
      description: form.description.trim(),
      owner: form.owner.trim(),
      startDate: form.startDate,
      dueDate: form.dueDate,
      status: normalized.status,
      progress: normalized.progress,
      weight: Math.round(form.weight),
      category: form.category,
    };
    if (milestone) {
      updateMilestone(milestone.id, input);
      toast.success('节点已更新');
    } else {
      addMilestone(input);
      toast.success('节点已添加');
    }
    onClose();
  }

  const categoryOptions = Array.from(new Set([...MILESTONE_CATEGORIES, form.category].filter(Boolean)));
  const ownerOptions = activeProject ? collectOwnerOptions(activeProject) : [];

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={isEditing ? '编辑项目节点' : '添加项目节点'}
      subtitle="把项目拆解成可交付、可追踪、有明确负责人的关键节点。"
      size="lg"
      footer={
        <>
          <button type="button" className="htw-btn htw-btn-secondary" onClick={onClose}>
            取消
          </button>
          <button type="submit" form="milestone-form" className="htw-btn htw-btn-primary">
            {isEditing ? '保存修改' : '添加节点'}
          </button>
        </>
      }
    >
      <form id="milestone-form" className="htw-form-stack" onSubmit={handleSubmit} noValidate>
        {error ? <p className="htw-form-error-banner" role="alert">{error}</p> : null}

        <label className="htw-field">
          <span className="htw-field-label">
            节点名称 <em>*</em>
          </span>
          <input
            className="htw-input"
            value={form.title}
            onChange={(event) => update('title', event.target.value)}
            placeholder="例如：平台开发与系统集成"
            maxLength={80}
            data-autofocus
          />
        </label>

        <label className="htw-field">
          <span className="htw-field-label">节点说明</span>
          <textarea
            className="htw-textarea"
            rows={2}
            value={form.description}
            onChange={(event) => update('description', event.target.value)}
            placeholder="说明这个节点的交付物、验收标准或关键依赖。"
            maxLength={240}
          />
        </label>

        <div className="htw-form-grid htw-form-grid-2">
          <label className="htw-field">
            <span className="htw-field-label">
              负责人 <em>*</em>
            </span>
            <input
              className="htw-input"
              value={form.owner}
              onChange={(event) => update('owner', event.target.value)}
              placeholder="姓名"
              list="milestone-owner-options"
              maxLength={30}
            />
            <datalist id="milestone-owner-options">
              {ownerOptions.map((name) => (
                <option key={name} value={name} />
              ))}
            </datalist>
          </label>
          <label className="htw-field">
            <span className="htw-field-label">节点阶段</span>
            <select
              className="htw-select"
              value={form.category}
              onChange={(event) => update('category', event.target.value)}
            >
              {categoryOptions.map((category) => (
                <option key={category} value={category}>
                  {category}
                </option>
              ))}
            </select>
          </label>
          <label className="htw-field">
            <span className="htw-field-label">
              开始日期 <em>*</em>
            </span>
            <input
              className="htw-input"
              type="date"
              value={form.startDate}
              max={form.dueDate}
              onChange={(event) => update('startDate', event.target.value)}
            />
            <span className="htw-field-hint">当前为 {formatMonthDay(form.startDate)}</span>
          </label>
          <label className="htw-field">
            <span className="htw-field-label">
              截止日期 <em>*</em>
            </span>
            <input
              className="htw-input"
              type="date"
              value={form.dueDate}
              min={form.startDate}
              onChange={(event) => update('dueDate', event.target.value)}
            />
            <span className="htw-field-hint">当前为 {formatMonthDay(form.dueDate)}</span>
          </label>
          <label className="htw-field">
            <span className="htw-field-label">节点权重</span>
            <select
              className="htw-select"
              value={form.weight}
              onChange={(event) => update('weight', Number(event.target.value))}
            >
              {WEIGHT_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
            <span className="htw-field-hint">权重越高，该节点对项目综合进度的影响越大。</span>
          </label>
          <label className="htw-field">
            <span className="htw-field-label">节点状态</span>
            <select
              className="htw-select"
              value={form.status}
              onChange={(event) => handleStatusChange(event.target.value as MilestoneStatus)}
            >
              {Object.entries(MILESTONE_STATUS_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="htw-field">
          <span className="htw-field-label">完成进度</span>
          <div className="htw-range-field">
            <input
              className="htw-range"
              type="range"
              min={0}
              max={100}
              step={5}
              value={form.progress}
              aria-label="节点完成进度"
              style={{ ['--fill' as string]: `${form.progress}%` }}
              onChange={(event) => handleProgressChange(Number(event.target.value))}
            />
            <output>{form.progress}%</output>
          </div>
          <span className="htw-field-hint">完成度达到 100% 时会自动标记为已完成。</span>
        </div>
      </form>
    </Modal>
  );
}
