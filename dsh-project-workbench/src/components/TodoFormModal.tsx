import { useEffect, useState, type FormEvent } from 'react';
import { TODO_PRIORITY_LABELS, TODO_PRIORITY_ORDER } from '../constants';
import { flattenMilestoneTree } from '../lib/hierarchy';
import { collectOwnerOptions } from '../lib/people';
import { useWorkspace } from '../store/WorkspaceContext';
import type { TodoInput, TodoItem, TodoPriority } from '../types';
import { Modal } from './Modal';
import { useToast } from './Toast';

interface TodoFormModalProps {
  open: boolean;
  onClose: () => void;
  todo?: TodoItem | null;
  initialDraft?: Partial<TodoInput> | null;
}

interface TodoFormState {
  title: string;
  priority: TodoPriority;
  owner: string;
  dueDate: string;
  milestoneId: string;
  note: string;
  completed: boolean;
}

export function TodoFormModal({ open, onClose, todo, initialDraft }: TodoFormModalProps) {
  const { activeProject, addTodo, updateTodo } = useWorkspace();
  const toast = useToast();
  const isEditing = Boolean(todo);

  const [form, setForm] = useState<TodoFormState>(() => ({
    title: '',
    priority: 'medium',
    owner: activeProject?.owner ?? '',
    dueDate: '',
    milestoneId: '',
    note: '',
    completed: false,
  }));
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setForm(
      todo
        ? {
            title: todo.title,
            priority: todo.priority,
            owner: todo.owner,
            dueDate: todo.dueDate ?? '',
            milestoneId: todo.milestoneId ?? '',
            note: todo.note ?? '',
            completed: todo.completed,
          }
        : {
            title: initialDraft?.title ?? '',
            priority: initialDraft?.priority ?? 'medium',
            owner: initialDraft?.owner ?? activeProject?.owner ?? '',
            dueDate: initialDraft?.dueDate ?? '',
            milestoneId: initialDraft?.milestoneId ?? '',
            note: initialDraft?.note ?? '',
            completed: initialDraft?.completed === true,
          },
    );
  }, [activeProject?.owner, initialDraft, open, todo]);

  function update<K extends keyof TodoFormState>(key: K, value: TodoFormState[K]) {
    setForm((previous) => ({ ...previous, [key]: value }));
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const title = form.title.trim();
    if (!title) {
      setError('请填写待办标题');
      return;
    }
    setError(null);
    const input: TodoInput = {
      title,
      priority: form.priority,
      owner: form.owner.trim(),
      dueDate: form.dueDate || undefined,
      milestoneId: form.milestoneId || undefined,
      note: form.note.trim() || undefined,
      completed: form.completed,
    };
    if (todo) {
      updateTodo(todo.id, input);
      toast.success('待办已更新');
    } else {
      addTodo(input);
      toast.success('已添加待办');
    }
    onClose();
  }

  const ownerOptions = activeProject ? collectOwnerOptions(activeProject) : [];
  const milestoneOptions = activeProject ? flattenMilestoneTree(activeProject.milestones) : [];

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={isEditing ? '编辑待办' : '新建待办'}
      subtitle="记录需要尽快跟进的具体动作，可选关联截止日期、负责人与项目节点。"
      size="md"
      footer={
        <>
          <button type="button" className="htw-btn htw-btn-secondary" onClick={onClose}>
            取消
          </button>
          <button type="submit" form="todo-form" className="htw-btn htw-btn-primary">
            {isEditing ? '保存修改' : '添加待办'}
          </button>
        </>
      }
    >
      <form id="todo-form" className="htw-form-stack" onSubmit={handleSubmit} noValidate>
        {error ? <p className="htw-form-error-banner" role="alert">{error}</p> : null}

        <label className="htw-field">
          <span className="htw-field-label">
            待办事项 <em>*</em>
          </span>
          <input
            className="htw-input"
            value={form.title}
            onChange={(event) => update('title', event.target.value)}
            placeholder="例如：与运营中心确认本周夜间施工窗口"
            maxLength={120}
            data-autofocus
          />
        </label>

        <div className="htw-form-grid htw-form-grid-2">
          <label className="htw-field">
            <span className="htw-field-label">优先级</span>
            <select
              className="htw-select"
              value={form.priority}
              onChange={(event) => update('priority', event.target.value as TodoPriority)}
            >
              {TODO_PRIORITY_ORDER.map((priority) => (
                <option key={priority} value={priority}>
                  {TODO_PRIORITY_LABELS[priority]}优先级
                </option>
              ))}
            </select>
          </label>
          <label className="htw-field">
            <span className="htw-field-label">截止日期（可选）</span>
            <input
              className="htw-input"
              type="date"
              value={form.dueDate}
              onChange={(event) => update('dueDate', event.target.value)}
            />
          </label>
          <label className="htw-field">
            <span className="htw-field-label">负责人（可选）</span>
            <input
              className="htw-input"
              value={form.owner}
              onChange={(event) => update('owner', event.target.value)}
              list="todo-owner-options"
              placeholder="姓名"
              maxLength={30}
            />
            <datalist id="todo-owner-options">
              {ownerOptions.map((name) => (
                <option key={name} value={name} />
              ))}
            </datalist>
          </label>
          <label className="htw-field">
            <span className="htw-field-label">关联节点（可选）</span>
            <select
              className="htw-select"
              value={form.milestoneId}
              onChange={(event) => update('milestoneId', event.target.value)}
            >
              <option value="">不关联节点</option>
              {milestoneOptions.map((item) => (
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
          <span className="htw-field-label">补充说明</span>
          <textarea
            className="htw-textarea"
            rows={2}
            value={form.note}
            onChange={(event) => update('note', event.target.value)}
            placeholder="补充上下文、沟通对象或完成标准。"
            maxLength={300}
          />
        </label>

        {isEditing ? (
          <label className="htw-todo-modal-check">
            <input
              type="checkbox"
              checked={form.completed}
              onChange={(event) => update('completed', event.target.checked)}
            />
            <span>标记为已完成</span>
          </label>
        ) : null}
      </form>
    </Modal>
  );
}
