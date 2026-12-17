import { describe, expect, it } from 'vitest';
import { createSeedData } from '../data/seed';
import type { DocumentAttachment, ProjectDocument } from '../types';
import {
  documentInputFromRecord,
  documentPreviewKind,
  formatFileSize,
  previewUnavailableMessage,
  stripDocumentAttachments,
  stripRawDocumentAttachments,
  TEXT_PREVIEW_MAX_BYTES,
} from './documents';

function attachment(overrides: Partial<DocumentAttachment> = {}): DocumentAttachment {
  return {
    fileName: '规范.pdf',
    storedName: 'doc_1-abc-1234.pdf',
    mimeType: 'application/pdf',
    size: 1024,
    uploadedAt: '2026-12-17T15:00:00.000Z',
    ...overrides,
  };
}

describe('document attachment helpers', () => {
  it('classifies previewable file types and rejects unsafe or unsupported ones', () => {
    expect(documentPreviewKind(attachment())).toBe('pdf');
    expect(documentPreviewKind(attachment({ mimeType: 'image/png' }))).toBe('image');
    expect(documentPreviewKind(attachment({ mimeType: 'text/plain' }))).toBe('text');
    expect(documentPreviewKind(attachment({ mimeType: 'application/json' }))).toBe('text');
    expect(documentPreviewKind(attachment({ mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }))).toBe('unsupported');
    expect(documentPreviewKind(attachment({ mimeType: 'image/svg+xml' }))).toBe('unsupported');
  });

  it('keeps oversized text and office files download-only with a reason', () => {
    const largeText = attachment({
      mimeType: 'text/plain',
      size: TEXT_PREVIEW_MAX_BYTES + 1,
    });
    expect(documentPreviewKind(largeText)).toBe('unsupported');
    expect(previewUnavailableMessage(largeText)).toMatch(/文本文件超过/);
    const office = attachment({ mimeType: 'application/vnd.ms-excel', size: 100 });
    expect(previewUnavailableMessage(office)).toMatch(/暂不支持在线预览/);
    expect(previewUnavailableMessage(attachment())).toBe('');
  });

  it('formats byte sizes for display', () => {
    expect(formatFileSize(0)).toBe('0 B');
    expect(formatFileSize(1024)).toBe('1.0 KB');
    expect(formatFileSize(1536)).toBe('1.5 KB');
    expect(formatFileSize(1024 * 1024)).toBe('1.0 MB');
    expect(formatFileSize(12.5 * 1024 * 1024)).toBe('13 MB');
    expect(formatFileSize(Number.NaN)).toBe('—');
  });

  it('strips attachment fields from raw import JSON before validation', () => {
    const raw = {
      version: 1,
      projects: [
        {
          id: 'p-1',
          documents: [
            { id: 'doc-1', title: '旧记录', attachment: { storedName: '../stale', uploadedAt: 'bad' } },
            { id: 'doc-2', title: '无附件' },
          ],
        },
      ],
      activeProjectId: 'p-1',
    };
    const stripped = stripRawDocumentAttachments(raw) as { projects: Array<{ documents: unknown[] }> };
    expect(stripped.projects[0].documents[0]).toEqual({ id: 'doc-1', title: '旧记录' });
    expect(stripped.projects[0].documents[1]).toEqual({ id: 'doc-2', title: '无附件' });
    expect('attachment' in (raw.projects[0].documents[0] as object)).toBe(true);
    expect(stripRawDocumentAttachments('nope')).toBe('nope');
  });

  it('builds metadata input without touching attachments and strips them for JSON round-trips', () => {
    const seed = createSeedData();
    const record: ProjectDocument = {
      ...seed.projects[0].documents[0],
      attachment: attachment(),
    };
    const input = documentInputFromRecord(record);
    expect('attachment' in input).toBe(false);
    expect('id' in input).toBe(false);
    expect(input.title).toBe(record.title);

    const withAttachment = {
      ...seed,
      projects: seed.projects.map((project, index) =>
        index === 0
          ? {
              ...project,
              documents: project.documents.map((document, docIndex) =>
                docIndex === 0 ? { ...document, attachment: attachment() } : document,
              ),
            }
          : project,
      ),
    };
    const stripped = stripDocumentAttachments(withAttachment);
    expect(stripped.removed).toBe(1);
    expect(stripped.workspace.projects[0].documents[0].attachment).toBeUndefined();
    expect(stripDocumentAttachments(seed)).toEqual({ workspace: seed, removed: 0 });
  });
});
