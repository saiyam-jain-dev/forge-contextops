import Resolver from '@forge/resolver';
import api, { route } from '@forge/api';
import { kvs } from '@forge/kvs';
import { Queue } from '@forge/events';
import { ContextOpsService } from '../core/contextOpsService.js';
import { createForgeStorageAdapter } from './storageAdapter.js';
import { createForgeWorkspaceAdapter } from './workspaceAdapter.js';
import { createRovoActionHandler } from './rovoHandlers.js';
import { createTriggerHandler, createConsumerHandler } from './triggerHandlers.js';

const storage = createForgeStorageAdapter(kvs);
const workspace = createForgeWorkspaceAdapter({ api, route });
const service = new ContextOpsService({ workspace, storage });
const queue = new Queue({ key: 'contextops-index-queue' });

const resolver = new Resolver();

resolver.define('analyzeIssue', async (req) => {
  const issueKey = req.payload?.issueKey || req.context?.extension?.issue?.key;
  if (!issueKey) {
    return { found: false, error: 'No issueKey in resolver payload or Jira extension context.' };
  }
  return service.analyzeIssue(issueKey, { maxDepth: req.payload?.maxDepth || 4 });
});

resolver.define('proposePatch', async (req) => {
  const issueKey = req.payload?.issueKey || req.context?.extension?.issue?.key;
  const pageId = req.payload?.pageId;
  return service.proposeDocPatch({
    issueKey,
    pageId,
    applyComment: Boolean(req.payload?.applyComment)
  });
});

resolver.define('syncWorkspace', async () => {
  return service.syncWorkspace();
});

export const panelHandler = resolver.getDefinitions();
export const rovoActionHandler = createRovoActionHandler({ service });
export const triggerHandler = createTriggerHandler({ queue });
export const consumerHandler = createConsumerHandler({ service });
