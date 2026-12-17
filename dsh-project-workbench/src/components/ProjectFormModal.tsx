import { useEffect, useState, type FormEvent, type RefObject } from 'react';
import { Check, Trash2 } from 'lucide-react';
import {
  PROJECT_COLORS,
  PROJECT_STATUS_LABELS,
  PROJECT_TONES,
} from '../constants';
import { addDays, formatDateRange, todayISO } from '../lib/format';
import { useWorkspace } from '../store/WorkspaceContext';
import { useWorkbenchChrome } from '../workbench-context';
import type { Project, ProjectInput, ProjectStatus } from '../types';
import { Modal } from './Modal';
import { useToast } from './Toast';

interface ProjectFormModalProps {
  open: boolean;
  onClose: () => void;
  project?: Project | null;
  /** Stable control to focus when the editor was opened from a popover that has closed. */
  fallbackFocusRef?: RefObject<HTMLElement | null>;
}

interface ProjectFormState {
  name: string;
  code: string;
  description: string;
  owner: string;
  status: ProjectStatus;
  startDate: string;
  endDate: string;
  color: string;
}

function nextProjectCode(projects: Project[]): string {
  const year = new Date().getFullYear();
  const numbers = projects
    .map((project) => {
      const match = project.code.match(/(\d+)$/);
      return match ? Number(match[1]) : 0;
    })
    .filter((value) => Number.isFinite(value));
  const next = (numbers.length > 0 ? Math.max(...numbers) : 0) + 1;
  return `HT-${year}-${String(next).padStart(3, '0')}`;
}

function makeInitialState(projects: Project[]): ProjectFormState {
  const today = todayISO();
  return {
    name: '',
    code: nextProjectCode(projects),
    description: '',
    owner: '',
    status: 'planning',
    startDate: today,
    endDate: addDays(today, 90),
    color: PROJECT_COLORS[Array.from(new Set(projects.map((project) => project.color))).length % PROJECT_COLORS.length],
  };
}

export function ProjectFormModal({ open, onClose, project, fallbackFocusRef }: ProjectFormModalProps) {
  const { data, createProject, updateProject, deleteProject } = useWorkspace();
  const toast = useToast();
  const chrome = useWorkbenchChrome();
  const isEditing = Boolean(project);
  const [form, setForm] = useState<ProjectFormState>(makeInitialState(data.projects));
  const [error, setError] = useState<string | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setConfirmingDelete(false);
    setForm(
      project
        ? {
            name: project.name,
            code: project.code,
            description: project.description,
            owner: project.owner,
            status: project.status,
            startDate: project.startDate,
            endDate: project.endDate,
            color: project.color,
          }
        : makeInitialState(data.projects),
    );
  }, [data.projects, open, project]);

  function update<K extends keyof ProjectFormState>(key: K, value: ProjectFormState[K]) {
    setForm((previous) => ({ ...previous, [key]: value }));
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!form.name.trim()) {
      setError('请填写项目名称');
      return;
    }
    if (!form.code.trim()) {
      setError('请填写项目编号');
      return;
    }
    if (!form.owner.trim()) {
      setError('请填写项目负责人');
      return;
    }
    if (!form.startDate || !form.endDate) {
      setError('请选择项目开始与结束日期');
      return;
    }
    if (form.endDate < form.startDate) {
      setError('项目结束日期不能早于开始日期');
      return;
    }
    setError(null);
    const input: ProjectInput = {
      name: form.name.trim(),
      code: form.code.trim(),
      description: form.description.trim(),
      owner: form.owner.trim(),
      status: form.status,
      startDate: form.startDate,
      endDate: form.endDate,
      color: form.color,
    };
    if (project) {
      updateProject(project.id, input);
      toast.success('项目信息已更新');
      onClose();
    } else {
      createProject(input);
      toast.success('项目已创建，开始规划你的第一个节点吧');
      onClose();
      chrome.setView('overview');
    }
  }

  function handleDelete() {
    if (!project) return;
    deleteProject(project.id);
    toast.success('项目已删除');
    onClose();
    chrome.setView('overview');
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={isEditing ? '编辑项目信息' : '创建新项目'}
      subtitle={isEditing ? '调整项目的基础信息与当前状态。' : '先搭好项目的框架，节点、风险与文档都可以在创建后继续补充。'}
      size="lg"
      fallbackFocusRef={fallbackFocusRef}
      footer={
        <>
          <button type="button" className="htw-btn htw-btn-secondary" onClick={onClose}>
            取消
          </button>
          <button type="submit" form="project-form" className="htw-btn htw-btn-primary">
            {isEditing ? '保存修改' : '创建项目'}
          </button>
        </>
      }
    >
      <form id="project-form" className="htw-form-stack" onSubmit={handleSubmit} noValidate>
        {error ? <p className="htw-form-error-banner" role="alert">{error}</p> : null}

        <label className="htw-field">
          <span className="htw-field-label">
            项目名称 <em>*</em>
          </span>
          <input
            className="htw-input"
            value={form.name}
            onChange={(event) => update('name', event.target.value)}
            placeholder="例如：星澜科技园 · 智慧园区升级"
            maxLength={60}
            data-autofocus
          />
        </label>

        <div className="htw-form-grid htw-form-grid-2">
          <label className="htw-field">
            <span className="htw-field-label">
              项目编号 <em>*</em>
            </span>
            <input
              className="htw-input"
              value={form.code}
              onChange={(event) => update('code', event.target.value)}
              placeholder="例如：HT-2026-012"
              maxLength={32}
            />
          </label>
          <label className="htw-field">
            <span className="htw-field-label">
              项目负责人 <em>*</em>
            </span>
            <input
              className="htw-input"
              value={form.owner}
              onChange={(event) => update('owner', event.target.value)}
              placeholder="负责人姓名"
              maxLength={30}
            />
          </label>
          <label className="htw-field">
            <span className="htw-field-label">
              开始日期 <em>*</em>
            </span>
            <input
              className="htw-input"
              type="date"
              value={form.startDate}
              onChange={(event) => update('startDate', event.target.value)}
            />
          </label>
          <label className="htw-field">
            <span className="htw-field-label">
              结束日期 <em>*</em>
            </span>
            <input
              className="htw-input"
              type="date"
              value={form.endDate}
              min={form.startDate}
              onChange={(event) => update('endDate', event.target.value)}
            />
          </label>
          <label className="htw-field">
            <span className="htw-field-label">项目状态</span>
            <select
              className="htw-select"
              value={form.status}
              onChange={(event) => update('status', event.target.value as ProjectStatus)}
            >
              {Object.entries(PROJECT_STATUS_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <div className="htw-field">
            <span className="htw-field-label">标识色</span>
            <div className="htw-color-swatches" role="group" aria-label="选择项目标识色">
              {PROJECT_TONES.map((tone) => (
                <button
                  key={tone.id}
                  type="button"
                  className={`htw-color-swatch htw-tone-${tone.id} ${form.color === tone.id ? 'htw-is-selected' : ''}`}
                  aria-label={`标识色：${tone.label}`}
                  aria-pressed={form.color === tone.id}
                  title={tone.label}
                  onClick={() => update('color', tone.id)}
                >
                  {form.color === tone.id ? <Check size={15} strokeWidth={3} /> : null}
                </button>
              ))}
            </div>
          </div>
        </div>

        <label className="htw-field">
          <span className="htw-field-label">项目描述</span>
          <textarea
            className="htw-textarea"
            rows={3}
            value={form.description}
            onChange={(event) => update('description', event.target.value)}
            placeholder="用一两句话说明项目的目标、范围或关键背景。"
            maxLength={240}
          />
        </label>

        {isEditing && project ? (
          <div className="htw-project-form-summary">
            <div>
              <span>当前周期</span>
              <strong>{formatDateRange(project.startDate, project.endDate)}</strong>
            </div>
            <div>
              <span>已记录</span>
              <strong>
                {project.milestones.length} 个节点 · {project.risks.length} 项风险 · {project.documents.length} 份文档 ·{' '}
                {project.stakeholders.length} 条关系
              </strong>
            </div>
          </div>
        ) : null}

        {isEditing && project ? (
          <div className="htw-danger-zone">
            <div className="htw-danger-zone-copy">
              <strong>删除项目</strong>
              <p>删除后，该项目会从工作台移除，节点、风险、文档与周边关系不再显示；其项目文件夹（含其中的文档附件）会移入归档目录，可手动恢复。</p>
            </div>
            {confirmingDelete ? (
              <div className="htw-danger-zone-confirm">
                <button type="button" className="htw-btn htw-btn-danger htw-btn-sm" onClick={handleDelete}>
                  确认删除
                </button>
                <button
                  type="button"
                  className="htw-btn htw-btn-secondary htw-btn-sm"
                  onClick={() => setConfirmingDelete(false)}
                >
                  取消
                </button>
              </div>
            ) : (
              <button
                type="button"
                className="htw-btn htw-btn-outline-danger htw-btn-sm"
                onClick={() => setConfirmingDelete(true)}
              >
                <Trash2 size={15} />
                删除项目
              </button>
            )}
          </div>
        ) : null}
      </form>
    </Modal>
  );
}
