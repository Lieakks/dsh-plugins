import { useCallback, useEffect, useRef, useState, type ChangeEvent, type DragEvent, type FormEvent } from 'react';
import { LoaderCircle, Paperclip, X } from 'lucide-react';
import {
  DOCUMENT_STATUS_LABELS,
  DOCUMENT_TYPE_LABELS,
} from '../constants';
import { formatDotDate, todayISO } from '../lib/format';
import { formatFileSize, MAX_DOCUMENT_BYTES } from '../lib/documents';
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
  initialFile?: File | null;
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

function filenameStem(fileName: string): string {
  const trimmed = fileName.trim();
  const dot = trimmed.lastIndexOf('.');
  return dot > 0 ? trimmed.slice(0, dot) : trimmed;
}

function normalizeClipboardFile(file: File): File {
  const rawName = (file.name || '').trim();
  if (rawName && rawName.toLowerCase() !== 'image.png' && rawName.toLowerCase() !== 'blob') {
    return file;
  }
  const now = new Date();
  const pad = (value: number) => String(value).padStart(2, '0');
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  const extFromMime = file.type.startsWith('image/') ? file.type.slice(6).replace('jpeg', 'jpg') : '';
  const ext = extFromMime && /^[a-z0-9]{1,8}$/i.test(extFromMime) ? extFromMime.toLowerCase() : 'png';
  return new File([file], `clipboard-${stamp}.${ext}`, { type: file.type || 'image/png' });
}

export function DocumentFormModal({ open, onClose, document, initialFile }: DocumentFormModalProps) {
  const { activeProject, saveDocument, storageMode } = useWorkspace();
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
  const [file, setFile] = useState<File | null>(null);
  const [removeAttachment, setRemoveAttachment] = useState(false);
  const [saving, setSaving] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setFile(!document && initialFile ? initialFile : null);
    setRemoveAttachment(false);
    setSaving(false);
    setDragOver(false);
    if (fileInputRef.current) fileInputRef.current.value = '';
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
            title: initialFile ? filenameStem(initialFile.name).slice(0, 100) : '',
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
  }, [activeProject?.owner, document, initialFile, open]);

  const applySelectedFile = useCallback(
    (selected: File | null, sourceLabel?: string) => {
      if (!selected) return;
      if (selected.size === 0) {
        setFile(null);
        setError('不能上传空文件');
        return;
      }
      if (selected.size > MAX_DOCUMENT_BYTES) {
        setFile(null);
        setError(`附件超过 ${Math.round(MAX_DOCUMENT_BYTES / (1024 * 1024))} MB 限制`);
        return;
      }
      setError(null);
      setFile(selected);
      setRemoveAttachment(false);
      if (!document) {
        setForm((previous) =>
          previous.title.trim()
            ? previous
            : { ...previous, title: filenameStem(selected.name).slice(0, 100) },
        );
      }
      if (sourceLabel) toast.info(`${sourceLabel}：${selected.name}`);
    },
    [document, toast],
  );

  // Support Ctrl+V pasting screenshots or files directly while the modal is open.
  useEffect(() => {
    if (!open || saving || storageMode !== 'filesystem') return;
    function handlePaste(event: ClipboardEvent) {
      const clipboard = event.clipboardData;
      if (!clipboard) return;
      let candidate: File | null = clipboard.files?.[0] ?? null;
      if (!candidate && clipboard.items) {
        for (const item of Array.from(clipboard.items)) {
          if (item.kind === 'file') {
            candidate = item.getAsFile();
            if (candidate) break;
          }
        }
      }
      if (!candidate) return;
      event.preventDefault();
      applySelectedFile(normalizeClipboardFile(candidate), '已从剪贴板添加附件');
    }
    window.addEventListener('paste', handlePaste);
    return () => window.removeEventListener('paste', handlePaste);
  }, [applySelectedFile, open, saving, storageMode]);

  function update<K extends keyof DocumentFormState>(key: K, value: DocumentFormState[K]) {
    setForm((previous) => ({ ...previous, [key]: value }));
  }

  function clearSelectedFile() {
    setFile(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  }

  function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    const selected = event.target.files?.[0] ?? null;
    event.target.value = '';
    applySelectedFile(selected);
  }

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    event.stopPropagation();
    setDragOver(false);
    if (fileDisabled) return;
    const dropped = event.dataTransfer.files?.[0] ?? null;
    applySelectedFile(dropped, '已选择拖拽文件');
  }

  function handleRemoveAttachmentToggle(checked: boolean) {
    setRemoveAttachment(checked);
    if (checked) clearSelectedFile();
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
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
    setError(null);
    setSaving(true);
    try {
      await saveDocument(input, {
        documentId: document?.id,
        file,
        removeAttachment: removeAttachment && !file,
      });
      if (file) {
        toast.success(document ? '文档信息与附件已更新' : '文档与附件已保存');
      } else if (removeAttachment && document?.attachment) {
        toast.success('文档信息已更新，附件已移除');
      } else {
        toast.success(document ? '文档信息已更新' : '文档已登记');
      }
      onClose();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : '保存文档失败，请稍后重试');
    } finally {
      setSaving(false);
    }
  }

  function requestClose() {
    if (!saving) onClose();
  }

  const fileDisabled = saving || storageMode !== 'filesystem' || removeAttachment;
  const maxMb = Math.round(MAX_DOCUMENT_BYTES / (1024 * 1024));

  const ownerOptions = activeProject ? collectOwnerOptions(activeProject) : [];

  return (
    <Modal
      open={open}
      onClose={requestClose}
      title={isEditing ? '编辑文档记录' : '登记项目文档'}
      subtitle="记录文档的版本、状态和存放位置；也可以把原文件直接保存到项目文件夹。"
      size="lg"
      footer={
        <>
          <button type="button" className="htw-btn htw-btn-secondary" onClick={requestClose} disabled={saving}>
            取消
          </button>
          <button
            type="submit"
            form="document-form"
            className="htw-btn htw-btn-primary"
            disabled={saving}
          >
            {saving ? (
              <>
                <LoaderCircle size={15} className="htw-doc-spinner" aria-hidden="true" />
                {file ? '上传中…' : '保存中…'}
              </>
            ) : isEditing ? (
              '保存修改'
            ) : (
              '登记文档'
            )}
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

        <div
          className={`htw-field htw-doc-attachment-field${dragOver ? ' htw-is-dragover' : ''}`}
          onDragEnter={(event) => {
            event.preventDefault();
            if (!fileDisabled && event.dataTransfer.types.includes('Files')) setDragOver(true);
          }}
          onDragOver={(event) => {
            event.preventDefault();
            if (!fileDisabled && event.dataTransfer.types.includes('Files')) {
              event.dataTransfer.dropEffect = 'copy';
              if (!dragOver) setDragOver(true);
            }
          }}
          onDragLeave={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragOver(false);
          }}
          onDrop={handleDrop}
        >
          <span className="htw-field-label">文档原文件</span>
          {document?.attachment ? (
            <div className="htw-doc-current-file">
              <span className="htw-doc-file-icon" aria-hidden="true">
                <Paperclip size={15} />
              </span>
              <div className="htw-doc-file-copy">
                <strong title={document.attachment.fileName}>{document.attachment.fileName}</strong>
                <span>
                  {formatFileSize(document.attachment.size)} ·{' '}
                  {formatDotDate(document.attachment.uploadedAt.slice(0, 10))} 上传
                </span>
              </div>
            </div>
          ) : (
            <p className="htw-doc-no-file">尚未上传原文件，可继续登记外部链接或在此上传附件。</p>
          )}

          <input
            ref={fileInputRef}
            className="htw-input htw-file-input"
            type="file"
            onChange={handleFileChange}
            disabled={fileDisabled}
            aria-label={document?.attachment ? '选择用于替换的附件文件' : '选择要上传的文档附件'}
          />
          <span className="htw-field-hint">
            {storageMode === 'filesystem'
              ? `支持拖拽文件到此处，或直接 Ctrl+V 粘贴截图。原文件保存在项目文件夹 documents/ 子目录；单个文件不超过 ${maxMb} MB。`
              : '文件存储暂不可用，当前只能保存文档登记信息；恢复文件存储后可重新编辑并上传附件。'}
          </span>

          {file ? (
            <div className="htw-doc-selected-file">
              <span className="htw-doc-file-icon" aria-hidden="true">
                <Paperclip size={14} />
              </span>
              <span className="htw-doc-selected-name" title={file.name}>
                {file.name}
              </span>
              <span className="htw-doc-selected-size">{formatFileSize(file.size)}</span>
              <button
                type="button"
                className="htw-icon-btn htw-icon-btn-quiet"
                aria-label="取消选择附件"
                title="取消选择"
                onClick={clearSelectedFile}
                disabled={saving}
              >
                <X size={14} />
              </button>
            </div>
          ) : null}

          {document?.attachment ? (
            <label className="htw-doc-remove-toggle">
              <input
                type="checkbox"
                checked={removeAttachment}
                disabled={saving || storageMode !== 'filesystem'}
                onChange={(event) => handleRemoveAttachmentToggle(event.target.checked)}
              />
              <span>保存时移除当前附件文件（元数据会保留）</span>
            </label>
          ) : null}

          {file && document?.attachment ? (
            <span className="htw-doc-file-note">保存成功后将替换当前附件，旧文件会从项目文件夹删除。</span>
          ) : null}
          {removeAttachment && document?.attachment ? (
            <span className="htw-doc-file-note htw-is-warning">保存成功后将删除当前附件文件，且无法恢复。</span>
          ) : null}
        </div>
      </form>
    </Modal>
  );
}
