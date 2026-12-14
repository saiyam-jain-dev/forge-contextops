import test from 'node:test';
import assert from 'node:assert/strict';
import { createPreviewContext, createPreviewServer } from '../src/local/server.js';

async function startServer() {
  const ctx = createPreviewContext();
  await ctx.service.syncWorkspace();
  const server = createPreviewServer(ctx);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return { server, baseUrl: `http://127.0.0.1:${port}` };
}

test('Preview HTTP server exposes API endpoints, Rovo prompt routing, and Custom UI assets', async () => {
  const { server, baseUrl } = await startServer();

  try {
    const health = await fetch(`${baseUrl}/api/health`).then((r) => r.json());
    assert.equal(health.status, 'ok');
    assert.equal(health.mode, 'local-mock');

    const overview = await fetch(`${baseUrl}/api/overview`).then((r) => r.json());
    assert.ok(overview.totals.issues >= 6);
    assert.equal(overview.issues[0].issueKey, 'PLAT-104');

    const issueRes = await fetch(`${baseUrl}/api/issues/PLAT-104`);
    assert.equal(issueRes.status, 200);
    const issueBody = await issueRes.json();
    assert.equal(issueBody.drift.severity, 'CRITICAL');

    const rovoRes = await fetch(`${baseUrl}/api/rovo/action`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: 'What is the blast radius if PLAT-104 slips?' })
    });
    assert.equal(rovoRes.status, 200);
    const rovoBody = await rovoRes.json();
    assert.equal(rovoBody.routed.actionKey, 'score-blast-radius');
    assert.ok(rovoBody.data.impactedCount >= 4);

    const simRes = await fetch(`${baseUrl}/api/events/simulate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        pageId: 'conf-1001',
        patch: {
          body: '<p>/v2/sessions timeout 15s SESSION_TTL_SEC rotateRefreshToken v2.4.0 breaking replaced</p>',
          updatedAt: '2026-12-12T12:00:00Z'
        }
      })
    });
    assert.equal(simRes.status, 200);
    const simBody = await simRes.json();
    assert.equal(simBody.simulated, true);

    const htmlRes = await fetch(`${baseUrl}/`);
    assert.equal(htmlRes.status, 200);
    const html = await htmlRes.text();
    assert.match(html, /Forge ContextOps/);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
