import { startPanel } from './app.js';
import { ContextOpsService } from '../../src/core/contextOpsService.js';
import { createMockWorkspace } from '../../src/local/mockWorkspace.js';
import { MemoryStorage } from '../../src/local/memoryStorage.js';
import { routeRovoPrompt } from '../../src/local/routePrompt.js';
import { createRovoActionHandler } from '../../src/forge/rovoHandlers.js';

const workspace = createMockWorkspace();
const service = new ContextOpsService({ workspace, storage: new MemoryStorage() });
const act = createRovoActionHandler({ service });
await service.syncWorkspace();
startPanel({
  overview: async () => ({ mode: 'local-mock', ...await service.listOverview() }),
  analyze: (key, maxDepth) => service.analyzeIssue(key, { maxDepth }),
  sync: () => service.syncWorkspace(),
  stage: (issueKey, pageId, expectedSummary) => service.proposeDocPatch({ issueKey, pageId, expectedSummary }),
  async simulate(id, body) {
    workspace.updatePage(id, { body });
    await service.syncWorkspace();
  },
  async action(key, prompt) {
    const request = routeRovoPrompt(prompt, key);
    if (request.actionKey === 'propose-doc-patch') {
      const report = await service.analyzeIssue(request.inputs.issueKey);
      request.inputs.pageId = report.drift?.reports.find(item => item.suggestedPatch)?.pageId;
      if (!request.inputs.pageId) throw new Error('No linked page needs a correction.');
    }
    const result = await act(request);
    if (!result.ok) throw new Error(result.error);
    return result;
  }
});
