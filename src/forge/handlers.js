import { makeResolver } from '@forge/resolver';
import { ContextOpsService } from '../core/contextOpsService.js';
import { createForgeStorageAdapter } from './storageAdapter.js';
import { createForgeWorkspaceAdapter, normalizeIssueKey } from './workspaceAdapter.js';
import { createRovoActionHandler } from './rovoHandlers.js';

function publicReport(report) {
  if (!report.found) return report;
  // Do not forward whole page bodies, Jira comments, or descriptions to Rovo or the panel.
  const summary = ({ id, title, status, priority }) => ({ id, title, status, priority });
  return {
    ...report,
    issue: summary(report.issue),
    linkedPages: report.linkedPages.map(summary),
    directBlocking: report.directBlocking.map(summary),
    upstreamBlockers: report.upstreamBlockers.map(summary)
  };
}

export function createForgeHandlers({ api, route, kvs }) {
  function session(issueKey, maxDepth, accountId) {
    const workspace = createForgeWorkspaceAdapter({ api, route, rootKey: issueKey, maxDepth });
    const storage = createForgeStorageAdapter(kvs, accountId);
    return new ContextOpsService({ workspace, storage });
  }

  // The Jira extension supplies the issue. Panel requests can only choose the page and depth.
  const panelHandler = makeResolver({
    async analyzeIssue({ context, payload }) {
      const key = normalizeIssueKey(context.extension?.issue?.key);
      const service = session(key, payload.maxDepth, context.accountId);
      return publicReport(await service.analyzeIssue(key, { maxDepth: payload.maxDepth }));
    },
    async proposePatch({ context, payload }) {
      const issueKey = normalizeIssueKey(context.extension?.issue?.key);
      const service = session(issueKey, 1, context.accountId);
      return service.proposeDocPatch({ issueKey, pageId: payload.pageId, expectedSummary: payload.expectedSummary });
    }
  });

  // Rovo sends flat inputs and a separate invocation context. Bind each action in the manifest.
  const action = actionKey => async (payload = {}, context = {}) => {
    try {
      const issueKey = normalizeIssueKey(payload.issueKey || payload.context?.jira?.issueKey);
      const service = session(issueKey, payload.maxDepth, context.accountId || context.principal?.accountId);
      const invoke = createRovoActionHandler({ service });
      const result = await invoke({ actionKey, inputs: { ...payload, issueKey } });
      if (result.ok && actionKey === 'analyze-issue-context') result.data = publicReport(result.data);
      return { ...result, warnings: [...service.workspace.warnings] };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  };

  return {
    panelHandler,
    analyzeHandler: action('analyze-issue-context'),
    driftHandler: action('detect-spec-drift'),
    blastHandler: action('score-blast-radius'),
    patchHandler: action('propose-doc-patch')
  };
}
