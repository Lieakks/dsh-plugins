import { useEffect, useState, type FormEvent } from 'react';
import {
  DOCUMENT_STATUS_LABELS,
  DOCUMENT_TYPE_LABELS,
} from '../constants';
import { todayISO } from '../lib/format';
import { collectOwnerOptions } from '../lib/people';
import { useWorkspace } from '../store/WorkspaceContext';
import type {
  DocumentStatus,
  DocumentType,
  DocumentInput,
  ProjectDocument,
} from '../types';
import { Modal } from './Modal';
import { useToast } from './Toast';

interface DocumentFormModalProps {
  open: boolean;
  onClose: () => void;
  document?: ProjectDocument | null;
}

interface DocumentFormState {
  title: string;
  description: string;
  type: DocumentType;
  status: DocumentStatus;
  version: string;
  owner: string;
  updatedAt: string;
  url: string;
  tags: string;
}

function parseTags(value: string): string[] {
  return Array.from(
    new Set(
      value
        .split(/[,，、]/)
        .map((tag) => tag.trim())
        .filter(Boolean),
    ),
  ).slice(0, 8);
}

export function DocumentFormModal({ open, onClose, document }: DocumentFormModalProps) {
  const { activeProject, addDocument, updateDocument } = useWorkspace();
  const toast = useToast();
  const isEditing = Boolean(document);
  const [form, setForm] = useState<DocumentFormState>(() => ({
    title: '',
    description: '',
    type: 'requirement',
    status: 'draft',
    version: 'v1.0',
    owner: activeProject?.owner ?? '',
    updatedAt: todayISO(),
    url: '',
    tags: '',
  }));
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setForm(
      document
        ? {
            title: document.title,
            description: document.description,
            type: document.type,
            status: document.status,
            version: document.version,
            owner: document.owner,
            updatedAt: document.updatedAt,
            url: document.url,
            tags: document.tags.join(', '),
          }
        : {
            title: '',
            description: '',
            type: 'requirement',
            status: 'draft',
            version: 'v1.0',
            owner: activeProject?.owner ?? '',
            updatedAt: todayISO(),
            url: '',
            tags: '',
          },
    );
  }, [activeProject?.owner, document, open]);

  function update<K extends keyof DocumentFormState>(key: K, value: DocumentFormState[K]) {
    setForm((previous) => ({ ...previous, [key]: value }));
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!form.title.trim()) {
      setError('请填写文档标题');
      return;
    }
    if (!form.owner.trim()) {
      setError('请填写文档负责人');
      return;
    }
    if (!form.updatedAt) {
      setError('请选择文档更新日期');
      return;
    }
    const url = form.url.trim();
    if (url) {
      try {
        const parsed = new URL(url);
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
          throw new Error('unsupported protocol');
        }
      } catch {
        setError('在线链接需以 http:// 或 https:// 开头，也可以留空');
        return;
      }
    }
    setError(null);
    const input: DocumentInput = {
      title: form.title.trim(),
      description: form.description.trim(),
      type: form.type,
      status: form.status,
      version: form.version.trim() || 'v1.0',
      owner: form.owner.trim(),
      updatedAt: form.updatedAt,
      url,
      tags: parseTags(form.tags),
    };
    if (document) {
      updateDocument(document.id, input);
      toast.success('文档信息已更新');
    } else {
      addDocument(input);
      toast.success('文档已登记');
    }
    onClose();
  }

  const ownerOptions = activeProject ? collectOwnerOptions(activeProject) : [];

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={isEditing ? '编辑文档记录' : '登记项目文档'}
      subtitle="记录文档的版本、状态和存放位置，让团队随时找到最新依据。"
      size="lg"
      footer={
        <>
          <button type="button" className="htw-btn htw-btn-secondary" onClick={onClose}>
            取消
          </button>
          <button type="submit" form="document-form" className="htw-btn htw-btn-primary">
            {isEditing ? '保存修改' : '登记文档'}
          </button>
        </>
      }
    >
      <form id="document-form" className="htw-form-stack" onSubmit={handleSubmit} noValidate>
        {error ? <p className="htw-form-error-banner" role="alert">{error}</p> : null}

        <label className="htw-field">
          <span className="htw-field-label">
            文档标题 <em>*</em>
          </span>
          <input
            className="htw-input"
            value={form.title}
            onChange={(event) => update('title', event.target.value)}
            placeholder="例如：系统集成接口规范"
            maxLength={100}
            data-autofocus
          />
        </label>

        <label className="htw-field">
          <span className="htw-field-label">内容摘要</span>
          <textarea
            className="htw-textarea"
            rows={2}
            value={form.description}
            onChange={(event) => update('description', event.target.value)}
            placeholder="用一两句话说明文档的核心内容与用途。"
            maxLength={240}
          />
        </label>

        <div className="htw-form-grid htw-form-grid-2">
          <label className="htw-field">
            <span className="htw-field-label">文档类型</span>
            <select
              className="htw-select"
              value={form.type}
              onChange={(event) => update('type', event.target.value as DocumentType)}
            >
              {Object.entries(DOCUMENT_TYPE_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label className="htw-field">
            <span className="htw-field-label">文档状态</span>
            <select
              className="htw-select"
              value={form.status}
              onChange={(event) => update('status', event.target.value as DocumentStatus)}
            >
              {Object.entries(DOCUMENT_STATUS_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label className="htw-field">
            <span className="htw-field-label">版本</span>
            <input
              className="htw-input"
              value={form.version}
              onChange={(event) => update('version', event.target.value)}
              placeholder="例如：v1.0"
              maxLength={20}
            />
          </label>
          <label className="htw-field">
            <span className="htw-field-label">
              负责人 <em>*</em>
            </span>
            <input
              className="htw-input"
              value={form.owner}
              onChange={(event) => update('owner', event.target.value)}
              list="document-owner-options"
              placeholder="姓名"
              maxLength={30}
            />
            <datalist id="document-owner-options">
              {ownerOptions.map((name) => (
                <option key={name} value={name} />
              ))}
            </datalist>
          </label>
          <label className="htw-field">
            <span className="htw-field-label">
              更新日期 <em>*</em>
            </span>
            <input
              className="htw-input"
              type="date"
              value={form.updatedAt}
              onChange={(event) => update('updatedAt', event.target.value)}
            />
          </label>
          <label className="htw-field">
            <span className="htw-field-label">在线链接（可选）</span>
            <input
              className="htw-input"
              type="url"
              value={form.url}
              onChange={(event) => update('url', event.target.value)}
              placeholder="https://..."
              maxLength={500}
            />
            <span className="htw-field-hint">支持文档系统、云盘或知识库的 http(s) 链接。</span>
          </label>
        </div>

        <label className="htw-field">
          <span className="htw-field-label">标签</span>
          <input
            className="htw-input"
            value={form.tags}
            onChange={(event) => update('tags', event.target.value)}
            placeholder="用逗号分隔，例如：需求基线, 功能清单"
            maxLength={120}
          />
          <span className="htw-field-hint">最多保留 8 个标签，方便检索与归档。</span>
        </label>
      </form>
    </Modal>
  );
}
