import test from 'node:test';
import assert from 'node:assert/strict';
import { ContextOpsService } from '../src/core/contextOpsService.js';
import { MemoryStorage } from '../src/local/memoryStorage.js';
import { createMockWorkspace } from '../src/local/mockWorkspace.js';

test('ContextOpsService syncs sharded KVS records within 25-op chunks and analyzes PLAT-104', async () => {
  const workspace = createMockWorkspace();
  const storage = new MemoryStorage();
  const service = new ContextOpsService({ workspace, storage });

  const syncStats = await service.syncWorkspace();
  assert.ok(syncStats.nodesIndexed >= 14);
  assert.ok(storage.writeBatches.length >= 2);
  for (const batchSize of storage.writeBatches) {
    assert.ok(batchSize <= 25, `Batch size ${batchSize} exceeded Forge 25-op KVS cap`);
  }

  const analysis = await service.analyzeIssue('PLAT-104');
  assert.equal(analysis.found, true);
  assert.equal(analysis.drift.severity, 'CRITICAL');
  assert.ok(analysis.blastRadius.impactedCount >= 4);
  assert.ok(analysis.pullRequests.some((pr) => pr.id === 'PR-841'));
});

test('ContextOpsService incremental indexEntity updates drift after Confluence page sync', async () => {
  const workspace = createMockWorkspace();
  const storage = new MemoryStorage();
  const service = new ContextOpsService({ workspace, storage });

  await service.syncWorkspace();
  const before = await service.detectSpecDrift({ issueKey: 'PLAT-104' });
  assert.equal(before.severity, 'CRITICAL');

  workspace.updatePage('conf-1001', {
    body: '<p>Migrated /v1/tokens to /v2/sessions with 15s upstream timeout, SESSION_TTL_SEC=3600, rotateRefreshToken, v2.4.0. Breaking replacement complete.</p>',
    updatedAt: '2026-12-11T10:00:00Z'
  });

  const reindexed = await service.indexEntity({ kind: 'page', id: 'conf-1001' });
  assert.equal(reindexed.updated, true);

  const after = await service.detectSpecDrift({ issueKey: 'PLAT-104' });
  assert.ok(after.maxDriftScore < before.maxDriftScore);
  assert.equal(after.reports[0].numericConflicts.length, 0);
});

test('ContextOpsService stages doc patches and records optional Confluence note', async () => {
  const workspace = createMockWorkspace();
  const storage = new MemoryStorage();
  const service = new ContextOpsService({ workspace, storage });
  await service.syncWorkspace();

  const patchRes = await service.proposeDocPatch({
    issueKey: 'PLAT-104',
    pageId: 'conf-1001',
    applyComment: true
  });
  assert.equal(patchRes.staged, true);
  assert.equal(patchRes.patch.status, 'APPLIED_COMMENT');
  assert.equal(workspace.getPageNotes().length, 1);

  const analysis = await service.analyzeIssue('PLAT-104');
  assert.equal(analysis.stagedPatches.length, 1);
});
