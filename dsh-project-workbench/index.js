/**
 * Host half of the Project workbench bundle.
 *
 * Project data is persisted as one folder per project under a configurable root
 * (default: $DSH_HOME/project-workbench). The browser reaches that storage through
 * two owner-only routes on the DSH Web server:
 *
 *   GET  /project-workbench/state -> { initialized, workspace, storage }
 *   POST /project-workbench/save  -> { ok, storage, archivedFolders, updatedAt }
 *
 * The browser keeps a localStorage cache as a fallback, but the project folders
 * are the primary copy. Every route relies on DSH's authenticated route admission
 * and then refuses any Peer that is not the local owner.
 */
import Schema from '@deepseek-ai/schemastery';
import { readWorkspace, resolveProjectsRoot, writeWorkspace } from './host/storage.js';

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
const BODY_LIMIT_BYTES = 16 * 1024 * 1024;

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

async function readBoundedBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.byteLength;
    if (size > BODY_LIMIT_BYTES) {
      req.resume();
      return null;
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, size).toString('utf8');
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
        }),
      );
      sendJson(res, 200, saved);
    } catch (error) {
      if (res.headersSent) {
        res.end();
        return;
      }
      const message = messageOf(error);
      const status = /格式|缺少|重复|不是|不可用|不能是|绝对路径/.test(message) ? 400 : 500;
      fail(res, status, status === 400 ? 'bad-request' : 'storage-failed', `保存项目文件夹失败：${message}`);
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
}
