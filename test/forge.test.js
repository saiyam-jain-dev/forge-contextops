import test from 'node:test';
import assert from 'node:assert/strict';
import { createForgeStorageAdapter } from '../src/forge/storageAdapter.js';
import { createForgeWorkspaceAdapter } from '../src/forge/workspaceAdapter.js';
import { createForgeHandlers } from '../src/forge/handlers.js';

test('A viewer can reopen a private draft without storing the page body', async () => {
  const kvs = new Map();
  const first = createForgeStorageAdapter(kvs, 'first');
  await first.set('patch:APP-1:conf-7', 'draft');
  await first.set('node:conf-7', 'page');
  assert.equal(kvs.size, 1);
  assert.equal(await createForgeStorageAdapter(kvs, 'other').get('patch:APP-1:conf-7'), undefined);
  assert.equal(await createForgeStorageAdapter(kvs, 'first').get('patch:APP-1:conf-7'), 'draft');
});

function sample() {
  const site = 'https://sample.atlassian.net';
  const read = async url => {
    if (url.endsWith('/remotelink')) return Response.json([
      { object: { url: site + '/wiki/spaces/ENG/pages/7/Contract' } },
      { object: { url: 'https://other.atlassian.net/wiki/pages/8' } }
    ]);
    if (url.startsWith('/wiki/')) {
      assert.match(url, /pages\/7\?/);
      return Response.json({ id: '7', title: 'Contract', body: { storage: { value: 'Timeout 5s' } } });
    }
    return Response.json({
      key: 'APP-1', self: site + '/rest/api/3/issue/1',
      fields: { summary: 'Update timeout to 15s', description: 'Migrate to /v2/sessions with timeout 15s.' }
    });
  };
  return { api: { asUser: () => ({ requestJira: read, requestConfluence: read }) },
    route: String.raw, kvs: new Map(), rootKey: 'APP-1' };
}

test('Only a page from the requesting Jira site enters the report', async () => {
  const snapshot = await createForgeWorkspaceAdapter(sample()).getSnapshot();
  assert.deepEqual(snapshot.pages.map(page => page.id), ['conf-7']);
});

test('Rovo receives a flat issue key and returns findings without full page text', async () => {
  const handlers = createForgeHandlers(sample());
  const result = await handlers.analyzeHandler({ issueKey: 'APP-1' }, { accountId: 'first' });
  assert.equal(result.ok, true, result.error);
  assert.equal(result.data.linkedPages[0].body, undefined);
  assert.equal(result.data.drift.reports[0].pageId, 'conf-7');
});
