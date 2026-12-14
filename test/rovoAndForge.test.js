import test from 'node:test';
import assert from 'node:assert/strict';
import { ContextOpsService } from '../src/core/contextOpsService.js';
import { createRovoActionHandler } from '../src/forge/rovoHandlers.js';
import { createTriggerHandler, createConsumerHandler } from '../src/forge/triggerHandlers.js';
import { MemoryStorage } from '../src/local/memoryStorage.js';
import { createMockWorkspace } from '../src/local/mockWorkspace.js';
import { createAtlassianEnvClient } from '../src/local/atlassianClient.js';

test('Rovo action handler routes all four manifest actions and rejects invalid calls', async () => {
  const service = new ContextOpsService({
    workspace: createMockWorkspace(),
    storage: new MemoryStorage()
  });
  await service.syncWorkspace();
  const handler = createRovoActionHandler({ service });

  const analyzeRes = await handler({
    actionKey: 'analyze-issue-context',
    inputs: { issueKey: 'PLAT-104' }
  });
  assert.equal(analyzeRes.ok, true);
  assert.equal(analyzeRes.data.drift.severity, 'CRITICAL');

  const driftRes = await handler({
    actionKey: 'detect-spec-drift',
    inputs: { issueKey: 'CORE-210' }
  });
  assert.equal(driftRes.ok, true);
  assert.ok(driftRes.data.reports.length > 0);

  const blastRes = await handler({
    actionKey: 'score-blast-radius',
    inputs: { issueKey: 'PLAT-104', maxDepth: 3 }
  });
  assert.equal(blastRes.ok, true);
  assert.ok(blastRes.data.impactedCount >= 4);

  const patchRes = await handler({
    actionKey: 'propose-doc-patch',
    inputs: { issueKey: 'PLAT-104', pageId: 'conf-1001' }
  });
  assert.equal(patchRes.ok, true);
  assert.equal(patchRes.data.staged, true);

  const unknownRes = await handler({ actionKey: 'nonexistent', inputs: {} });
  assert.equal(unknownRes.ok, false);
});

test('Forge trigger handler enqueues events and consumer incrementally updates index', async () => {
  const workspace = createMockWorkspace();
  const service = new ContextOpsService({
    workspace,
    storage: new MemoryStorage()
  });
  await service.syncWorkspace();

  const pushed = [];
  const queue = {
    async push(msg) {
      pushed.push(msg);
    }
  };
  const triggerHandler = createTriggerHandler({ queue });
  const consumerHandler = createConsumerHandler({ service });

  workspace.updateIssue('MOBILE-412', {
    summary: 'Migrate mobile OAuth refresh to /v2/mobile/session with 60s window',
    description: 'Breaking change: deprecated /v1/mobile/refresh, replaced with /v2/mobile/session, MOBILE_SESSION_V2, and 60s expiry.',
    updatedAt: '2026-12-12T10:00:00Z'
  });

  const enqueueRes = await triggerHandler({
    eventType: 'avi:jira:updated:issue',
    issue: { key: 'MOBILE-412' }
  });
  assert.equal(enqueueRes.enqueued, true);
  assert.equal(pushed.length, 1);

  const consumeRes = await consumerHandler(pushed[0]);
  assert.equal(consumeRes.processed, true);
  assert.equal(consumeRes.updated, true);

  const driftAfter = await service.detectSpecDrift({ issueKey: 'MOBILE-412' });
  assert.ok(driftAfter.maxDriftScore >= 50);
});

test('createAtlassianEnvClient returns null without env credentials and uses Basic auth when provided', async () => {
  assert.equal(createAtlassianEnvClient({ baseUrl: '', email: '', apiToken: '' }), null);

  let seenAuth = '';
  const client = createAtlassianEnvClient({
    baseUrl: 'https://demo.atlassian.net',
    email: 'dev@example.com',
    apiToken: 'token-123',
    fetchImpl: async (_url, opts) => {
      seenAuth = opts.headers.Authorization;
      return {
        ok: true,
        status: 200,
        json: async () => ({
          key: 'DEMO-1',
          fields: {
            summary: 'Test issue',
            description: 'Demo',
            status: { name: 'Open' },
            priority: { name: 'Medium' },
            updated: '2026-12-01T00:00:00Z'
          }
        })
      };
    }
  });

  const issue = await client.getIssue('DEMO-1');
  assert.equal(issue.key, 'DEMO-1');
  assert.ok(seenAuth.startsWith('Basic '));
});
