import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ContextOpsService } from '../core/contextOpsService.js';
import { createRovoActionHandler } from '../forge/rovoHandlers.js';
import { createTriggerHandler, createConsumerHandler } from '../forge/triggerHandlers.js';
import { MemoryStorage } from './memoryStorage.js';
import { createMockWorkspace } from './mockWorkspace.js';
import { createAtlassianEnvClient } from './atlassianClient.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const STATIC_DIR = path.resolve(__dirname, '../../static/panel');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8'
};

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > 1024 * 1024) {
        reject(new Error('Payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (chunks.length === 0) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new Error('Invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload, null, 2);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

import { routeRovoPrompt } from './routePrompt.js';
export { routeRovoPrompt };

export function createPreviewContext() {
  const liveClient = createAtlassianEnvClient();
  const mockWorkspace = createMockWorkspace();
  const workspace = liveClient || mockWorkspace;
  const storage = new MemoryStorage();
  const service = new ContextOpsService({ workspace, storage });
  const rovoAction = createRovoActionHandler({ service });

  const localQueue = {
    async push({ body }) {
      const consumer = createConsumerHandler({ service });
      return consumer({ body });
    }
  };
  const triggerHandler = createTriggerHandler({ queue: localQueue });

  return {
    mode: liveClient ? 'atlassian-env' : 'local-mock',
    workspace,
    storage,
    service,
    rovoAction,
    triggerHandler
  };
}

export function createPreviewServer(ctx = createPreviewContext()) {
  const server = http.createServer(async (req, res) => {
    if (req.headers.origin && req.headers.origin !== 'http://' + req.headers.host) {
      return sendJson(res, 403, { error: 'Open the preview directly in this browser.' });
    }
    const url = new URL(req.url || '/', 'http://localhost');
    const pathname = url.pathname;

    try {
      if (req.method === 'GET' && pathname === '/api/health') {
        return sendJson(res, 200, { status: 'ok', mode: ctx.mode });
      }

      if (req.method === 'GET' && pathname === '/api/overview') {
        const overview = await ctx.service.listOverview();
        return sendJson(res, 200, { mode: ctx.mode, ...overview });
      }

      if (req.method === 'GET' && pathname.startsWith('/api/issues/')) {
        const issueKey = decodeURIComponent(pathname.slice('/api/issues/'.length)).trim();
        const maxDepth = Number(url.searchParams.get('maxDepth') || 4);
        const analysis = await ctx.service.analyzeIssue(issueKey, { maxDepth });
        return sendJson(res, analysis.found ? 200 : 404, analysis);
      }

      if (req.method === 'POST' && pathname === '/api/sync') {
        const stats = await ctx.service.syncWorkspace();
        return sendJson(res, 200, { synced: true, ...stats });
      }

      if (req.method === 'POST' && pathname === '/api/rovo/action') {
        const body = await readBody(req);
        if (body.prompt && !body.actionKey) {
          const routed = routeRovoPrompt(body.prompt, body.issueKey || 'PLAT-104');
          if (routed.actionKey === 'propose-doc-patch' && !routed.inputs.pageId) {
            const analysis = await ctx.service.analyzeIssue(routed.inputs.issueKey);
            const candidate = analysis.drift?.reports.find(item => item.suggestedPatch);
            if (!candidate) return sendJson(res, 400, { error: 'No linked page needs a specific change.' });
            routed.inputs.pageId = candidate.pageId;
          }
          const result = await ctx.rovoAction(routed);
          return sendJson(res, result.ok ? 200 : 400, { routed, ...result });
        }
        const result = await ctx.rovoAction(body);
        return sendJson(res, result.ok ? 200 : 400, result);
      }

      if (req.method === 'POST' && pathname === '/api/patch') {
        const { issueKey, pageId, expectedSummary } = await readBody(req);
        return sendJson(res, 200, await ctx.service.proposeDocPatch({ issueKey, pageId, expectedSummary }));
      }

      if (req.method === 'POST' && pathname === '/api/events/simulate') {
        const body = await readBody(req);
        if (body.issueKey && body.patch && typeof ctx.workspace.updateIssue === 'function') {
          ctx.workspace.updateIssue(body.issueKey, body.patch);
          const outcome = await ctx.triggerHandler({
            eventType: 'avi:jira:updated:issue',
            issue: { key: body.issueKey }
          });
          return sendJson(res, 200, { simulated: true, outcome });
        }
        if (body.pageId && body.patch && typeof ctx.workspace.updatePage === 'function') {
          ctx.workspace.updatePage(body.pageId, body.patch);
          const cleanId = String(body.pageId).replace(/^conf-/, '');
          const outcome = await ctx.triggerHandler({
            eventType: 'avi:confluence:updated:page',
            content: { id: cleanId }
          });
          return sendJson(res, 200, { simulated: true, outcome });
        }
        return sendJson(res, 400, { error: 'Provide issueKey or pageId with patch object.' });
      }

      // Serve static Custom UI files safely
      const relPath = pathname === '/' ? '/index.html' : pathname;
      const safePath = path.normalize(relPath).replace(/^(\.\.[/\\])+/, '');
      const filePath = path.join(STATIC_DIR, safePath);
      if (!filePath.startsWith(STATIC_DIR)) {
        res.writeHead(403);
        return res.end('Forbidden');
      }

      const content = await fs.readFile(filePath);
      const ext = path.extname(filePath);
      res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
      return res.end(content);
    } catch (err) {
      if (err.code === 'ENOENT') {
        res.writeHead(404);
        return res.end('Not found');
      }
      return sendJson(res, 500, { error: err.message });
    }
  });

  return server;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const port = Number(process.env.PORT || 4174);
  const ctx = createPreviewContext();
  await ctx.service.syncWorkspace();
  const server = createPreviewServer(ctx);
  server.listen(port, '127.0.0.1', () => {
    console.log(`Forge ContextOps preview running at http://127.0.0.1:${port} (${ctx.mode})`);
  });
}
