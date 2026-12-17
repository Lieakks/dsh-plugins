import type {
  DocumentAttachment,
  DocumentInput,
  ProjectDocument,
  WorkspaceData,
} from '../types';

/** Maximum attachment size accepted by the Host upload route. */
export const MAX_DOCUMENT_BYTES = 25 * 1024 * 1024;
/** Text files above this size are download-only to keep the preview modal responsive. */
export const TEXT_PREVIEW_MAX_BYTES = 512 * 1024;
/** Maximum characters rendered in the text preview even for an allowed text file. */
export const TEXT_PREVIEW_MAX_CHARS = 200_000;

export type DocumentPreviewKind = 'pdf' | 'image' | 'text' | 'unsupported';

const IMAGE_PREVIEW_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'image/bmp',
  'image/avif',
]);

const TEXT_PREVIEW_TYPES = new Set([
  'application/json',
  'application/xml',
  'application/yaml',
]);

function isTextPreviewType(mime: string): boolean {
  return mime.startsWith('text/') || TEXT_PREVIEW_TYPES.has(mime);
}

/** Classify an attachment into the preview modes the workbench can render itself. */
export function documentPreviewKind(attachment: DocumentAttachment): DocumentPreviewKind {
  const mime = attachment.mimeType.toLowerCase();
  if (mime === 'application/pdf') return 'pdf';
  if (IMAGE_PREVIEW_TYPES.has(mime)) return 'image';
  if (isTextPreviewType(mime)) {
    return attachment.size <= TEXT_PREVIEW_MAX_BYTES ? 'text' : 'unsupported';
  }
  return 'unsupported';
}

/** A human-readable reason for the few previews that are deliberately download-only. */
export function previewUnavailableMessage(attachment: DocumentAttachment): string {
  if (documentPreviewKind(attachment) !== 'unsupported') return '';
  if (isTextPreviewType(attachment.mimeType.toLowerCase())) {
    return `文本文件超过 ${formatFileSize(TEXT_PREVIEW_MAX_BYTES)}，请下载后查看。`;
  }
  return '该文件类型暂不支持在线预览，请下载后查看。';
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '—';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0)} MB`;
}

export function documentInputFromRecord(document: ProjectDocument): DocumentInput {
  const { id: _id, attachment: _attachment, ...input } = document;
  return input;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Remove attachment fields from raw import JSON before strict validation. Old or
 * hand-edited exports may contain stale/invalid attachment metadata; importing
 * should discard it rather than reject the whole workspace.
 */
export function stripRawDocumentAttachments(value: unknown): unknown {
  if (!isRecord(value) || !Array.isArray(value.projects)) return value;
  let changed = false;
  const projects = value.projects.map((project) => {
    if (!isRecord(project) || !Array.isArray(project.documents)) return project;
    let projectChanged = false;
    const documents = project.documents.map((document) => {
      if (!isRecord(document) || !('attachment' in document)) return document;
      projectChanged = true;
      changed = true;
      const { attachment: _attachment, ...rest } = document;
      return rest;
    });
    return projectChanged ? { ...project, documents } : project;
  });
  return changed ? { ...value, projects } : value;
}

/**
 * JSON export/import does not carry binary files. Importing drops attachment
 * metadata instead of leaving records pointing at files that are not in the new
 * project folder. The old project folder (with its documents/) is archived.
 */
export function stripDocumentAttachments(workspace: WorkspaceData): {
  workspace: WorkspaceData;
  removed: number;
} {
  let removed = 0;
  const projects = workspace.projects.map((project) => {
    let changed = false;
    const documents = project.documents.map((document) => {
      if (!document.attachment) return document;
      removed += 1;
      changed = true;
      const { attachment: _attachment, ...rest } = document;
      return rest;
    });
    return changed ? { ...project, documents } : project;
  });
  return {
    workspace: removed > 0 ? { ...workspace, projects } : workspace,
    removed,
  };
}
