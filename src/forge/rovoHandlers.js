/**
 * Routes Rovo Agent action payloads to ContextOpsService operations.
 */
export function createRovoActionHandler({ service }) {
  return async function rovoActionHandler(event) {
    const actionKey = event?.actionKey || event?.context?.actionKey || event?.moduleKey || '';
    const inputs = event?.inputs || event?.input || event?.payload?.inputs || {};

    try {
      switch (actionKey) {
        case 'analyze-issue-context': {
          if (!inputs.issueKey) {
            return { ok: false, error: 'issueKey is required' };
          }
          const report = await service.analyzeIssue(inputs.issueKey);
          return { ok: true, action: actionKey, data: report };
        }

        case 'detect-spec-drift': {
          if (!inputs.issueKey) {
            return { ok: false, error: 'issueKey is required' };
          }
          const drift = await service.detectSpecDrift({
            issueKey: inputs.issueKey,
            pageId: inputs.pageId || null
          });
          return { ok: true, action: actionKey, data: drift };
        }

        case 'score-blast-radius': {
          if (!inputs.issueKey) {
            return { ok: false, error: 'issueKey is required' };
          }
          const blast = await service.scoreBlastRadius({
            issueKey: inputs.issueKey,
            maxDepth: inputs.maxDepth || 4
          });
          return { ok: true, action: actionKey, data: blast };
        }

        case 'propose-doc-patch': {
          if (!inputs.issueKey || !inputs.pageId) {
            return { ok: false, error: 'issueKey and pageId are required' };
          }
          const patch = await service.proposeDocPatch({
            issueKey: inputs.issueKey,
            pageId: inputs.pageId
          });
          return { ok: true, action: actionKey, data: patch };
        }

        default:
          return { ok: false, error: `Unknown Rovo action: ${actionKey}` };
      }
    } catch (error) {
      return {
        ok: false,
        action: actionKey,
        error: error.message || 'Rovo action execution failed'
      };
    }
  };
}
