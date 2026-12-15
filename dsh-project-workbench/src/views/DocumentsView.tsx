import { useMemo, useRef, useState } from 'react';
import {
  ExternalLink,
  FilePlus2,
  FileText,
  Pencil,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { Avatar } from '../components/Avatar';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { DocumentFormModal } from '../components/DocumentFormModal';
import { EmptyState } from '../components/EmptyState';
import { useToast } from '../components/Toast';
import {
  DOCUMENT_STATUS_LABELS,
  DOCUMENT_TYPE_LABELS,
} from '../constants';
import { formatDotDate } from '../lib/format';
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
  const { activeProject: project, deleteDocument } = useWorkspace();
  const toast = useToast();
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [query, setQuery] = useState('');
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<ProjectDocument | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ProjectDocument | null>(null);
  const addButtonRef = useRef<HTMLButtonElement>(null);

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
        ...document.tags,
      ]
        .join(' ')
        .toLowerCase()
        .includes(keyword);
    });
  }, [query, sorted, statusFilter]);

  if (!project) return null;

  const hasDocs = sorted.length > 0;

  function openCreate() {
    setEditing(null);
    setFormOpen(true);
  }

  function openEdit(document: ProjectDocument) {
    setEditing(document);
    setFormOpen(true);
  }

  function handleDelete() {
    if (!deleteTarget) return;
    deleteDocument(deleteTarget.id);
    toast.success('文档记录已删除');
  }

  return (
    <div className="htw-page htw-documents-page">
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
          <button ref={addButtonRef} type="button" className="htw-btn htw-btn-primary" onClick={openCreate}>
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
              <button type="button" className="htw-btn htw-btn-primary" onClick={openCreate}>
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
          {visible.map((document) => (
            <article className="htw-card htw-doc-card" key={document.id}>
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
                  >
                    <Pencil size={15} />
                  </button>
                  <button
                    type="button"
                    className="htw-icon-btn htw-icon-btn-danger"
                    aria-label={`删除文档：${document.title}`}
                    title="删除文档"
                    onClick={() => setDeleteTarget(document)}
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
          ))}
        </div>
      )}

      <DocumentFormModal open={formOpen} onClose={() => setFormOpen(false)} document={editing} />
      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="删除文档记录"
        description={
          <>
            确定要删除文档「<strong>{deleteTarget?.title}</strong>」吗？文档的版本、标签与在线链接记录将一并移除，
            此操作无法撤销。
          </>
        }
        confirmLabel="删除文档"
        onConfirm={handleDelete}
        onClose={() => setDeleteTarget(null)}
        fallbackFocusRef={addButtonRef}
      />
    </div>
  );
}
