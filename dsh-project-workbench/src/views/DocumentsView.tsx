import { useMemo, useRef, useState, type ChangeEvent, type DragEvent } from 'react';
import {
  Download,
  ExternalLink,
  Eye,
  FilePlus2,
  FileText,
  LoaderCircle,
  Paperclip,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { Avatar } from '../components/Avatar';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { DocumentFormModal } from '../components/DocumentFormModal';
import { DocumentPreviewModal } from '../components/DocumentPreviewModal';
import { EmptyState } from '../components/EmptyState';
import { useToast } from '../components/Toast';
import {
  DOCUMENT_STATUS_LABELS,
  DOCUMENT_TYPE_LABELS,
} from '../constants';
import {
  documentPreviewKind,
  formatFileSize,
  MAX_DOCUMENT_BYTES,
} from '../lib/documents';
import { formatDotDate } from '../lib/format';
import { fetchDocumentFile } from '../lib/storage';
import { useWorkspace } from '../store/WorkspaceContext';
import type { DocumentStatus, ProjectDocument } from '../types';

type StatusFilter = 'all' | DocumentStatus;

const STATUS_FILTERS: Array<{ key: StatusFilter; label: string }> = [
  { key: 'all', label: '全部' },
  { key: 'draft', label: '草稿' },
  { key: 'review', label: '评审中' },
  { key: 'approved', label: '已批准' },
  { key: 'archived', label: '已归档' },
];

export function DocumentsView() {
  const {
    activeProject: project,
    deleteDocument,
    replaceDocumentAttachment,
    removeDocumentAttachment,
    storageMode,
  } = useWorkspace();
  const toast = useToast();
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [query, setQuery] = useState('');
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<ProjectDocument | null>(null);
  const [initialFile, setInitialFile] = useState<File | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ProjectDocument | null>(null);
  const [removeAttachmentTarget, setRemoveAttachmentTarget] = useState<ProjectDocument | null>(null);
  const [previewDocument, setPreviewDocument] = useState<ProjectDocument | null>(null);
  const [busyDocumentId, setBusyDocumentId] = useState<string | null>(null);
  const [dragOverDocId, setDragOverDocId] = useState<string | null>(null);
  const [pageDragOver, setPageDragOver] = useState(false);
  const addButtonRef = useRef<HTMLButtonElement>(null);
  const attachmentInputRef = useRef<HTMLInputElement>(null);
  const attachmentTargetRef = useRef<ProjectDocument | null>(null);

  const sorted = useMemo(
    () =>
      project
        ? [...project.documents].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        : [],
    [project],
  );

  const counts = useMemo(() => {
    const result: Record<StatusFilter, number> = {
      all: sorted.length,
      draft: 0,
      review: 0,
      approved: 0,
      archived: 0,
    };
    for (const document of sorted) result[document.status] += 1;
    return result;
  }, [sorted]);

  const visible = useMemo(() => {
    const keyword = query.trim().toLowerCase();
    return sorted.filter((document) => {
      if (statusFilter !== 'all' && document.status !== statusFilter) return false;
      if (!keyword) return true;
      return [
        document.title,
        document.description,
        document.owner,
        document.version,
        DOCUMENT_TYPE_LABELS[document.type],
        document.attachment?.fileName ?? '',
        ...document.tags,
      ]
        .join(' ')
        .toLowerCase()
        .includes(keyword);
    });
  }, [query, sorted, statusFilter]);

  if (!project) return null;

  const hasDocs = sorted.length > 0;

  function openCreate(droppedFile: File | null = null) {
    setEditing(null);
    setInitialFile(droppedFile);
    setFormOpen(true);
  }

  function openEdit(document: ProjectDocument) {
    setEditing(document);
    setInitialFile(null);
    setFormOpen(true);
  }

  async function handleDelete() {
    if (!deleteTarget) return;
    const target = deleteTarget;
    setBusyDocumentId(target.id);
    try {
      await deleteDocument(target.id);
      toast.success(target.attachment ? '文档记录与附件文件已删除' : '文档记录已删除');
    } catch (caught) {
      toast.error(caught instanceof Error ? caught.message : '删除文档失败');
    } finally {
      setBusyDocumentId(null);
    }
  }

  function handlePreview(target: ProjectDocument) {
    if (!target.attachment) return;
    if (storageMode !== 'filesystem') {
      toast.error('文件存储暂不可用，无法在线预览附件');
      return;
    }
    setPreviewDocument(target);
  }

  async function handleDownload(target: ProjectDocument) {
    const attachment = target.attachment;
    if (!attachment || !project) return;
    if (storageMode !== 'filesystem') {
      toast.error('文件存储暂不可用，无法下载附件');
      return;
    }
    setBusyDocumentId(target.id);
    try {
      const blob = await fetchDocumentFile(project.id, attachment.storedName);
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = attachment.fileName || 'document';
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast.success('附件已开始下载');
    } catch (caught) {
      toast.error(caught instanceof Error ? caught.message : '下载附件失败，请稍后重试');
    } finally {
      setBusyDocumentId(null);
    }
  }

  function requestAttachmentFile(target: ProjectDocument) {
    if (storageMode !== 'filesystem') {
      toast.error('文件存储暂不可用，无法上传附件');
      return;
    }
    if (busyDocumentId !== null) return;
    attachmentTargetRef.current = target;
    attachmentInputRef.current?.click();
  }

  async function uploadFileToDocument(target: ProjectDocument, file: File) {
    if (file.size === 0) {
      toast.error('不能上传空文件');
      return;
    }
    if (file.size > MAX_DOCUMENT_BYTES) {
      toast.error(`附件超过 ${Math.round(MAX_DOCUMENT_BYTES / (1024 * 1024))} MB 限制`);
      return;
    }
    setBusyDocumentId(target.id);
    try {
      await replaceDocumentAttachment(target.id, file);
      toast.success(target.attachment ? '附件已替换' : '附件已上传');
    } catch (caught) {
      toast.error(caught instanceof Error ? caught.message : '上传附件失败，请稍后重试');
    } finally {
      setBusyDocumentId(null);
    }
  }

  async function handleAttachmentFile(event: ChangeEvent<HTMLInputElement>) {
    const target = attachmentTargetRef.current;
    attachmentTargetRef.current = null;
    const file = event.target.files?.[0] ?? null;
    event.target.value = '';
    if (!target || !file) return;
    await uploadFileToDocument(target, file);
  }

  function handlePageDragOver(event: DragEvent<HTMLDivElement>) {
    if (!event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
    if (!pageDragOver) setPageDragOver(true);
  }

  function handlePageDragLeave(event: DragEvent<HTMLDivElement>) {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
      setPageDragOver(false);
    }
  }

  function handlePageDrop(event: DragEvent<HTMLDivElement>) {
    if (!event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    setPageDragOver(false);
    setDragOverDocId(null);
    if (storageMode !== 'filesystem') {
      toast.error('文件存储暂不可用，无法上传附件');
      return;
    }
    const dropped = event.dataTransfer.files?.[0] ?? null;
    if (!dropped) return;
    openCreate(dropped);
  }

  function handleCardDrop(event: DragEvent<HTMLElement>, target: ProjectDocument) {
    if (!event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    event.stopPropagation();
    setDragOverDocId(null);
    setPageDragOver(false);
    if (storageMode !== 'filesystem') {
      toast.error('文件存储暂不可用，无法上传附件');
      return;
    }
    if (busyDocumentId !== null) return;
    const dropped = event.dataTransfer.files?.[0] ?? null;
    if (!dropped) return;
    void uploadFileToDocument(target, dropped);
  }

  async function handleRemoveAttachment() {
    if (!removeAttachmentTarget) return;
    const target = removeAttachmentTarget;
    setBusyDocumentId(target.id);
    try {
      await removeDocumentAttachment(target.id);
      toast.success('附件已移除');
    } catch (caught) {
      toast.error(caught instanceof Error ? caught.message : '移除附件失败');
    } finally {
      setBusyDocumentId(null);
    }
  }

  return (
    <div
      className={`htw-page htw-documents-page${pageDragOver ? ' htw-is-dragover' : ''}`}
      onDragOver={handlePageDragOver}
      onDragLeave={handlePageDragLeave}
      onDrop={handlePageDrop}
    >
      {pageDragOver && !dragOverDocId ? (
        <div className="htw-doc-page-dropbar" role="status">
          <Upload size={15} aria-hidden="true" />
          <span>松开文件即可登记为新文档（拖到具体文档卡片上可上传/替换附件）</span>
        </div>
      ) : null}
      <div className="htw-doc-toolbar">
        <div className="htw-filter-pills" role="group" aria-label="按文档状态筛选">
          {STATUS_FILTERS.map((item) => (
            <button
              key={item.key}
              type="button"
              className={`htw-filter-pill ${statusFilter === item.key ? 'htw-is-active' : ''}`}
              aria-pressed={statusFilter === item.key}
              onClick={() => setStatusFilter(item.key)}
            >
              {item.label}
              <span>{counts[item.key]}</span>
            </button>
          ))}
        </div>
        <div className="htw-doc-toolbar-right">
          <div className="htw-search-box">
            <Search size={16} aria-hidden="true" />
            <input aria-label="搜索文档"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="搜索标题、负责人或标签"
            />
            {query ? (
              <button type="button" aria-label="清除搜索" onClick={() => setQuery('')}>
                <X size={14} />
              </button>
            ) : null}
          </div>
          <button ref={addButtonRef} type="button" className="htw-btn htw-btn-primary" onClick={() => openCreate()}>
            <Plus size={16} />
            登记文档
          </button>
        </div>
      </div>

      {!hasDocs ? (
        <div className="htw-card htw-empty-card">
          <EmptyState
            icon={<FilePlus2 size={24} />}
            title="还没有文档记录"
            description="把需求、方案、计划、会议纪要与验收材料登记进来，让团队随时找到最新依据。"
            action={
              <button type="button" className="htw-btn htw-btn-primary" onClick={() => openCreate()}>
                <Plus size={16} />
                登记第一份文档
              </button>
            }
          />
        </div>
      ) : visible.length === 0 ? (
        <div className="htw-card htw-empty-card">
          <EmptyState
            icon={<Search size={22} />}
            title="没有符合条件的文档"
            description="换个关键词，或切换文档状态后再看看。"
            action={
              <button
                type="button"
                className="htw-btn htw-btn-secondary"
                onClick={() => {
                  setStatusFilter('all');
                  setQuery('');
                }}
              >
                清除筛选
              </button>
            }
          />
        </div>
      ) : (
        <div className="htw-doc-grid">
          {visible.map((document) => {
            const busy = busyDocumentId === document.id;
            const anyBusy = busyDocumentId !== null;
            const previewKind = document.attachment
              ? documentPreviewKind(document.attachment)
              : null;
            return (
            <article
              className={`htw-card htw-doc-card${dragOverDocId === document.id ? ' htw-is-dragover' : ''}`}
              key={document.id}
              onDragEnter={(event) => {
                if (!event.dataTransfer.types.includes('Files')) return;
                event.preventDefault();
                setDragOverDocId(document.id);
              }}
              onDragOver={(event) => {
                if (!event.dataTransfer.types.includes('Files')) return;
                event.preventDefault();
                event.stopPropagation();
                event.dataTransfer.dropEffect = 'copy';
                if (dragOverDocId !== document.id) setDragOverDocId(document.id);
              }}
              onDragLeave={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
                  setDragOverDocId((current) => (current === document.id ? null : current));
                }
              }}
              onDrop={(event) => handleCardDrop(event, document)}
            >
              {dragOverDocId === document.id ? (
                <div className="htw-doc-drop-overlay" aria-hidden="true">
                  <Upload size={18} />
                  <span>{document.attachment ? '松开替换附件' : '松开上传附件'}</span>
                </div>
              ) : null}
              <div className="htw-doc-card-top">
                <span className="htw-doc-type">
                  <span className={`htw-doc-type-icon htw-type-${document.type}`} aria-hidden="true">
                    <FileText size={16} />
                  </span>
                  {DOCUMENT_TYPE_LABELS[document.type]}
                </span>
                <div className="htw-row-actions">
                  <button
                    type="button"
                    className="htw-icon-btn"
                    aria-label={`编辑文档：${document.title}`}
                    title="编辑文档"
                    onClick={() => openEdit(document)}
                    disabled={busy}
                  >
                    <Pencil size={15} />
                  </button>
                  <button
                    type="button"
                    className="htw-icon-btn htw-icon-btn-danger"
                    aria-label={`删除文档：${document.title}`}
                    title="删除文档"
                    onClick={() => setDeleteTarget(document)}
                    disabled={busy}
                  >
                    <Trash2 size={15} />
                  </button>
                </div>
              </div>

              <div className="htw-doc-card-body">
                <h3>{document.title}</h3>
                <p>{document.description || '还没有填写内容摘要。'}</p>
                {document.tags.length > 0 ? (
                  <div className="htw-doc-tags">
                    {document.tags.map((tag) => (
                      <span key={tag}>#{tag}</span>
                    ))}
                  </div>
                ) : null}
              </div>

              {document.attachment ? (
                <div className="htw-doc-attachment">
                  <div className="htw-doc-attachment-main">
                    <span className="htw-doc-attachment-icon" aria-hidden="true">
                      <Paperclip size={14} />
                    </span>
                    <div className="htw-doc-attachment-copy">
                      <strong title={document.attachment.fileName}>{document.attachment.fileName}</strong>
                      <small>
                        {formatFileSize(document.attachment.size)} ·{' '}
                        {formatDotDate(document.attachment.uploadedAt.slice(0, 10))} 上传
                        {previewKind === 'unsupported' ? ' · 仅下载查看' : ' · 可在线预览'}
                      </small>
                    </div>
                  </div>
                  <div className="htw-doc-attachment-actions">
                    {busy ? (
                      <LoaderCircle size={14} className="htw-doc-spinner" aria-hidden="true" />
                    ) : null}
                    <button
                      type="button"
                      className="htw-icon-btn"
                      aria-label={`在线预览附件：${document.attachment.fileName}`}
                      title="在线预览"
                      onClick={() => handlePreview(document)}
                      disabled={anyBusy}
                    >
                      <Eye size={15} />
                    </button>
                    <button
                      type="button"
                      className="htw-icon-btn"
                      aria-label={`下载附件：${document.attachment.fileName}`}
                      title="下载附件"
                      onClick={() => void handleDownload(document)}
                      disabled={anyBusy}
                    >
                      <Download size={15} />
                    </button>
                    <button
                      type="button"
                      className="htw-icon-btn"
                      aria-label={`替换附件：${document.attachment.fileName}`}
                      title="替换附件"
                      onClick={() => requestAttachmentFile(document)}
                      disabled={anyBusy}
                    >
                      <RefreshCw size={15} />
                    </button>
                    <button
                      type="button"
                      className="htw-icon-btn htw-icon-btn-danger"
                      aria-label={`移除附件：${document.attachment.fileName}`}
                      title="移除附件"
                      onClick={() => setRemoveAttachmentTarget(document)}
                      disabled={anyBusy}
                    >
                      <X size={15} />
                    </button>
                  </div>
                </div>
              ) : (
                <div className="htw-doc-attachment htw-doc-attachment-empty">
                  <span className="htw-doc-attachment-none">
                    <Paperclip size={14} aria-hidden="true" />
                    尚未上传原文件
                  </span>
                  <button
                    type="button"
                    className="htw-doc-upload-link"
                    onClick={() => requestAttachmentFile(document)}
                    disabled={anyBusy}
                  >
                    {busy ? (
                      <LoaderCircle size={13} className="htw-doc-spinner" aria-hidden="true" />
                    ) : (
                      <Plus size={13} aria-hidden="true" />
                    )}
                    上传附件
                  </button>
                </div>
              )}

              <div className="htw-doc-card-footer">
                <div className="htw-doc-card-meta">
                  <span className={`htw-badge htw-doc-status htw-doc-${document.status}`}>
                    {DOCUMENT_STATUS_LABELS[document.status]}
                  </span>
                  <span className="htw-doc-version">{document.version}</span>
                </div>
                <div className="htw-doc-card-owner">
                  <Avatar name={document.owner} size="xs" />
                  <span>{document.owner}</span>
                  <span className="htw-doc-date">{formatDotDate(document.updatedAt)} 更新</span>
                </div>
                {document.url ? (
                  <a
                    className="htw-doc-link"
                    href={document.url}
                    target="_blank"
                    rel="noreferrer noopener"
                  >
                    打开链接
                    <ExternalLink size={13} />
                  </a>
                ) : null}
              </div>
            </article>
            );
          })}
        </div>
      )}

      <input
        ref={attachmentInputRef}
        type="file"
        className="htw-sr-only"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(event) => void handleAttachmentFile(event)}
      />
      <DocumentFormModal
        open={formOpen}
        onClose={() => {
          setFormOpen(false);
          setInitialFile(null);
        }}
        document={editing}
        initialFile={initialFile}
      />
      {previewDocument ? (
        <DocumentPreviewModal
          open
          document={previewDocument}
          projectId={project.id}
          onClose={() => setPreviewDocument(null)}
          onDownload={(target) => void handleDownload(target)}
        />
      ) : null}
      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="删除文档记录"
        description={
          <>
            确定要删除文档「<strong>{deleteTarget?.title}</strong>」吗？文档的版本、标签与在线链接记录将一并移除
            {deleteTarget?.attachment
              ? '，保存在项目文件夹中的附件文件也会被永久删除'
              : ''}
            ，此操作无法撤销。
          </>
        }
        confirmLabel="删除文档"
        onConfirm={() => void handleDelete()}
        onClose={() => setDeleteTarget(null)}
        fallbackFocusRef={addButtonRef}
      />
      <ConfirmDialog
        open={Boolean(removeAttachmentTarget)}
        title="删除附件文件"
        description={
          <>
            确定要删除文档「<strong>{removeAttachmentTarget?.title}</strong>」的附件「
            <strong>{removeAttachmentTarget?.attachment?.fileName}</strong>」吗？文档记录与元数据会保留，
            但项目文件夹中的原文件将被永久删除。
          </>
        }
        confirmLabel="删除附件"
        onConfirm={() => void handleRemoveAttachment()}
        onClose={() => setRemoveAttachmentTarget(null)}
      />
    </div>
  );
}
