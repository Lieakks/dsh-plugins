/**
 * Host half of the Project workbench bundle.
 *
 * Project data is persisted as one folder per project under a configurable root
 * (default: $DSH_HOME/project-workbench). The browser reaches that storage through
 * two owner-only routes on the DSH Web server:
 *
 *   GET    /project-workbench/state    -> { initialized, workspace, storage }
 *   POST   /project-workbench/save     -> { ok, storage, archivedFolders, updatedAt }
 *   POST   /project-workbench/document -> upload one attachment
 *   GET    /project-workbench/document -> download/preview one attachment
 *   DELETE /project-workbench/document -> remove one attachment
 *
 * Attachments live in <project folder>/documents/ and are reached by a generated
 * ASCII stored name, never by the original client file name. The browser keeps a
 * localStorage cache as a fallback, but the project folders are the primary copy.
 * Every route relies on DSH's authenticated route admission and then refuses any
 * Peer that is not the local owner.
 */
import Schema from '@deepseek-ai/schemastery';
import {
  deleteDocumentAttachment,
  MAX_DOCUMENT_BYTES,
  readDocumentAttachment,
  readWorkspace,
  resolveProjectsRoot,
  saveDocumentAttachment,
  writeWorkspace,
} from './host/storage.js';

export const name = 'project-workbench';

/** The route carrier; browser authentication is handled by the Host route fence. */
export const inject = ['webServer'];

export const Config = Schema.object({
  projectsRoot: Schema.string().description(
    'Absolute directory that holds one folder per project. Defaults to $DSH_HOME/project-workbench.',
  ),
});

const STATE_PATH = '/project-workbench/state';
const SAVE_PATH = '/project-workbench/save';
const DOCUMENT_PATH = '/project-workbench/document';
const BODY_LIMIT_BYTES = 16 * 1024 * 1024;
const DOCUMENT_BODY_LIMIT_BYTES = MAX_DOCUMENT_BYTES;
const SAFE_INLINE_MIME_TYPES = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'image/bmp',
  'image/avif',
]);

function messageOf(error) {
  return error instanceof Error ? error.message : String(error);
}

function sendJson(res, status, payload) {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.setHeader('cache-control', 'no-store');
  res.setHeader('x-content-type-options', 'nosniff');
  res.end(JSON.stringify(payload));
}

function fail(res, status, code, message) {
  sendJson(res, status, { code, message });
}

function isOwner(peer) {
  return peer !== undefined && peer !== null && peer.principal?.kind === 'owner';
}

function refuseNonOwner(res) {
  res.statusCode = 403;
  res.end();
}

async function readBoundedBuffer(req, limit) {
  const declared = Number(req.headers['content-length']);
  if (Number.isFinite(declared) && declared > limit) {
    req.resume();
    return null;
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.byteLength;
    if (size > limit) {
      req.resume();
      return null;
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, size);
}

async function readBoundedBody(req) {
  const bytes = await readBoundedBuffer(req, BODY_LIMIT_BYTES);
  return bytes === null ? null : bytes.toString('utf8');
}

function attachmentErrorStatus(error) {
  switch (error?.code) {
    case 'INVALID_PROJECT_ID':
    case 'INVALID_DOCUMENT_ID':
    case 'INVALID_DOCUMENT_NAME':
    case 'INVALID_DOCUMENT_BODY':
    case 'DOCUMENT_EMPTY':
      return 400;
    case 'DOCUMENT_TOO_LARGE':
      return 413;
    case 'PROJECT_NOT_FOUND':
    case 'DOCUMENT_NOT_FOUND':
    case 'DOCUMENTS_DIR_MISSING':
      return 404;
    default:
      return 500;
  }
}

function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Create a small serial queue so a state read never interleaves with a project
 * write, and two saves cannot land their project/index updates out of order.
 */
function createQueue() {
  let chain = Promise.resolve();
  return (task) => {
    const run = chain.then(task, task);
    chain = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  };
}

/**
 * @param ctx - Host context with the Web server service.
 * @param config - resolved plugin configuration.
 */
export function apply(ctx, config = {}) {
  const root = resolveProjectsRoot(config?.projectsRoot);
  const enqueue = createQueue();

  const stateHandler = async (req, res, peer) => {
    try {
      if (!isOwner(peer)) {
        refuseNonOwner(res);
        return;
      }
      if (req.method !== 'GET') {
        res.statusCode = 405;
        res.setHeader('allow', 'GET');
        res.end();
        return;
      }
      const state = await enqueue(() => readWorkspace(root));
      sendJson(res, 200, state);
    } catch (error) {
      if (res.headersSent) {
        res.end();
        return;
      }
      fail(res, 500, 'storage-failed', `读取项目文件夹失败：${messageOf(error)}`);
    }
  };

  const saveHandler = async (req, res, peer) => {
    try {
      if (!isOwner(peer)) {
        refuseNonOwner(res);
        return;
      }
      if (req.method !== 'POST') {
        res.statusCode = 405;
        res.setHeader('allow', 'POST');
        res.end();
        return;
      }
      const essence = String(req.headers['content-type'] ?? '')
        .split(';', 1)[0]
        .trim()
        .toLowerCase();
      if (essence !== 'application/json') {
        fail(res, 415, 'unsupported-media-type', '请求需要使用 application/json');
        return;
      }
      let raw;
      try {
        raw = await readBoundedBody(req);
      } catch {
        fail(res, 400, 'bad-request', '读取请求内容失败');
        return;
      }
      if (raw === null) {
        fail(res, 413, 'payload-too-large', '项目数据过大，无法保存');
        return;
      }
      let body;
      try {
        body = JSON.parse(raw);
      } catch {
        fail(res, 400, 'bad-request', '请求内容不是有效的 JSON');
        return;
      }
      if (!isRecord(body) || body.data === undefined) {
        fail(res, 400, 'bad-request', '请求缺少工作区数据');
        return;
      }
      const saved = await enqueue(() =>
        writeWorkspace(root, {
          data: body.data,
          removedProjectIds: body.removedProjectIds,
          replaceAll: body.replaceAll === true,
          expectedRevision: body.expectedRevision,
          force: body.force === true,
        }),
      );
      sendJson(res, 200, saved);
    } catch (error) {
      if (res.headersSent) {
        res.end();
        return;
      }
      if (error?.code === 'REVISION_CONFLICT') {
        sendJson(res, 409, {
          code: 'revision-conflict',
          message: messageOf(error),
          currentRevision: error.currentRevision ?? null,
        });
        return;
      }
      const message = messageOf(error);
      const status = /格式|缺少|重复|不是|不可用|不能是|绝对路径/.test(message) ? 400 : 500;
      fail(res, status, status === 400 ? 'bad-request' : 'storage-failed', `保存项目文件夹失败：${message}`);
    }
  };

  const documentHandler = async (req, res, peer) => {
    try {
      if (!isOwner(peer)) {
        refuseNonOwner(res);
        return;
      }
      const url = new URL(req.url ?? '/', 'http://localhost');
      const projectId = url.searchParams.get('projectId') ?? '';
      if (req.method === 'POST') {
        const essence = String(req.headers['content-type'] ?? '')
          .split(';', 1)[0]
          .trim()
          .toLowerCase();
        if (essence !== 'application/octet-stream') {
          fail(res, 415, 'unsupported-media-type', '上传附件需要使用 application/octet-stream');
          return;
        }
        const documentId = url.searchParams.get('documentId') ?? '';
        const fileName = url.searchParams.get('name') ?? '';
        let bytes;
        try {
          bytes = await readBoundedBuffer(req, DOCUMENT_BODY_LIMIT_BYTES);
        } catch {
          fail(res, 400, 'bad-request', '读取附件内容失败');
          return;
        }
        if (bytes === null) {
          fail(res, 413, 'payload-too-large', '附件超过大小限制');
          return;
        }
        const attachment = await enqueue(() =>
          saveDocumentAttachment(root, { projectId, documentId, fileName, bytes }),
        );
        sendJson(res, 200, { ok: true, attachment });
        return;
      }
      if (req.method === 'GET') {
        const storedName = url.searchParams.get('storedName') ?? '';
        const file = await enqueue(() =>
          readDocumentAttachment(root, { projectId, storedName }),
        );
        const headerName = String(storedName).replace(/[^A-Za-z0-9._-]/g, '_') || 'document';
        const inline =
          url.searchParams.get('inline') === '1' && SAFE_INLINE_MIME_TYPES.has(file.mimeType);
        res.statusCode = 200;
        res.setHeader('content-type', file.mimeType);
        res.setHeader('content-length', String(file.size));
        res.setHeader(
          'content-disposition',
          `${inline ? 'inline' : 'attachment'}; filename="${headerName}"`,
        );
        res.setHeader('cache-control', 'private, no-store');
        res.setHeader('x-content-type-options', 'nosniff');
        res.end(file.bytes);
        return;
      }
      if (req.method === 'DELETE') {
        const storedName = url.searchParams.get('storedName') ?? '';
        const result = await enqueue(() =>
          deleteDocumentAttachment(root, { projectId, storedName }),
        );
        sendJson(res, 200, { ok: true, deleted: result.deleted === true });
        return;
      }
      res.statusCode = 405;
      res.setHeader('allow', 'GET, POST, DELETE');
      res.end();
    } catch (error) {
      if (res.headersSent) {
        res.end();
        return;
      }
      const status = attachmentErrorStatus(error);
      const code =
        status === 400
          ? 'bad-request'
          : status === 404
            ? 'not-found'
            : status === 413
              ? 'payload-too-large'
              : 'storage-failed';
      fail(res, status, code, `附件操作失败：${messageOf(error)}`);
    }
  };

  ctx.effect(
    () =>
      ctx.webServer.register({
        kind: 'exact',
        path: STATE_PATH,
        handler: stateHandler,
      }),
    `project-workbench: GET ${STATE_PATH}`,
  );
  ctx.effect(
    () =>
      ctx.webServer.register({
        kind: 'exact',
        path: SAVE_PATH,
        handler: saveHandler,
      }),
    `project-workbench: POST ${SAVE_PATH}`,
  );
  ctx.effect(
    () =>
      ctx.webServer.register({
        kind: 'exact',
        path: DOCUMENT_PATH,
        handler: documentHandler,
      }),
    `project-workbench: document ${DOCUMENT_PATH}`,
  );
}
