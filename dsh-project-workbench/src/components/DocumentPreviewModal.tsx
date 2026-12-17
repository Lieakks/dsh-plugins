import { useEffect, useState } from 'react';
import { AlertTriangle, Download, ExternalLink, LoaderCircle } from 'lucide-react';
import {
  documentPreviewKind,
  formatFileSize,
  previewUnavailableMessage,
  TEXT_PREVIEW_MAX_CHARS,
} from '../lib/documents';
import { documentFileUrl, fetchDocumentFile } from '../lib/storage';
import type { ProjectDocument } from '../types';
import { Modal } from './Modal';

interface DocumentPreviewModalProps {
  open: boolean;
  document: ProjectDocument | null;
  projectId: string | null;
  onClose: () => void;
  onDownload: (document: ProjectDocument) => void;
}

type PreviewState =
  | { kind: 'loading' }
  | { kind: 'unsupported'; message: string }
  | { kind: 'error'; message: string }
  | { kind: 'image'; url: string }
  | { kind: 'pdf'; url: string }
  | { kind: 'text'; text: string; truncated: boolean };

export function DocumentPreviewModal({
  open,
  document,
  projectId,
  onClose,
  onDownload,
}: DocumentPreviewModalProps) {
  const [state, setState] = useState<PreviewState>({ kind: 'loading' });
  const attachment = document?.attachment;

  useEffect(() => {
    if (!open || !document || !projectId) return;
    const target = document.attachment;
    if (!target) {
      setState({ kind: 'unsupported', message: '这条文档记录还没有上传附件。' });
      return;
    }
    const requestedKind = documentPreviewKind(target);
    if (requestedKind === 'unsupported') {
      setState({ kind: 'unsupported', message: previewUnavailableMessage(target) });
      return;
    }

    let cancelled = false;
    let objectUrl: string | null = null;
    setState({ kind: 'loading' });
    void (async () => {
      try {
        const blob = await fetchDocumentFile(projectId, target.storedName);
        if (cancelled) return;
        // Decide from the response MIME, not only project.json metadata: a
        // hand-edited record must not turn an HTML file into a PDF iframe.
        const actual = { ...target, mimeType: blob.type, size: blob.size };
        const actualKind = documentPreviewKind(actual);
        if (actualKind === 'unsupported') {
          setState({ kind: 'unsupported', message: previewUnavailableMessage(actual) });
          return;
        }
        if (actualKind === 'text') {
          let text = await blob.text();
          let truncated = false;
          if (text.length > TEXT_PREVIEW_MAX_CHARS) {
            text = text.slice(0, TEXT_PREVIEW_MAX_CHARS);
            truncated = true;
          }
          if (!cancelled) setState({ kind: 'text', text, truncated });
          return;
        }
        objectUrl = URL.createObjectURL(blob);
        if (!cancelled) {
          setState({ kind: actualKind, url: objectUrl });
        } else {
          URL.revokeObjectURL(objectUrl);
          objectUrl = null;
        }
      } catch (error) {
        if (!cancelled) {
          setState({
            kind: 'error',
            message: error instanceof Error ? error.message : '读取附件失败，请稍后重试',
          });
        }
      }
    })();

    return () => {
      cancelled = true;
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
        objectUrl = null;
      }
    };
  }, [open, projectId, document, document?.id, attachment?.storedName]);

  if (!document) return null;

  const file = document.attachment;
  const pdfFallbackUrl = file && projectId ? documentFileUrl(projectId, file.storedName, { inline: true }) : null;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`文档预览：${document.title}`}
      subtitle={
        file
          ? `${file.fileName} · ${formatFileSize(file.size)}`
          : '这条文档记录没有可预览的附件文件'
      }
      size="xl"
      footer={
        <>
          {state.kind === 'pdf' && pdfFallbackUrl ? (
            <a
              className="htw-btn htw-btn-secondary htw-doc-preview-link"
              href={pdfFallbackUrl}
              target="_blank"
              rel="noopener noreferrer"
            >
              <ExternalLink size={14} />
              新标签页打开
            </a>
          ) : null}
          {file ? (
            <button type="button" className="htw-btn htw-btn-secondary" onClick={() => onDownload(document)}>
              <Download size={14} />
              下载附件
            </button>
          ) : null}
          <button type="button" className="htw-btn htw-btn-primary" onClick={onClose}>
            关闭
          </button>
        </>
      }
    >
      <div className="htw-doc-preview">
        {state.kind === 'loading' ? (
          <div className="htw-doc-preview-state" role="status" aria-live="polite">
            <LoaderCircle size={22} className="htw-doc-spinner" aria-hidden="true" />
            <strong>正在读取附件…</strong>
            <p>附件大小会影响加载时间，请稍候。</p>
          </div>
        ) : null}

        {state.kind === 'unsupported' || state.kind === 'error' ? (
          <div className="htw-doc-preview-state" role="alert">
            <AlertTriangle size={22} aria-hidden="true" />
            <strong>{state.kind === 'unsupported' ? '暂不支持在线预览' : '附件读取失败'}</strong>
            <p>{state.message}</p>
          </div>
        ) : null}

        {state.kind === 'image' ? (
          <div className="htw-doc-preview-image">
            <img src={state.url} alt={file?.fileName ?? '文档附件图片'} />
          </div>
        ) : null}

        {state.kind === 'pdf' ? (
          <div className="htw-doc-preview-pdf">
            <iframe
              className="htw-doc-preview-frame"
              src={state.url}
              title={file?.fileName ?? 'PDF 文档预览'}
            />
            <p className="htw-doc-preview-note">若浏览器未显示 PDF，可使用下方「新标签页打开」或「下载附件」。</p>
          </div>
        ) : null}

        {state.kind === 'text' ? (
          <>
            <pre className="htw-doc-preview-text" tabIndex={0}>
              {state.text}
            </pre>
            {state.truncated ? (
              <p className="htw-doc-preview-note">内容较长，仅显示前 {TEXT_PREVIEW_MAX_CHARS.toLocaleString()} 个字符；完整内容请下载查看。</p>
            ) : null}
          </>
        ) : null}
      </div>
    </Modal>
  );
}
