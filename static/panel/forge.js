import { invoke, router } from '@forge/bridge';
import { startPanel } from './app.js';

startPanel({
  analyze: (_, maxDepth) => invoke('analyzeIssue', { maxDepth }),
  stage: (_, pageId, expectedSummary) => invoke('proposePatch', { pageId, expectedSummary }),
  openPage: pageId => router.open('/wiki/pages/viewpage.action?pageId=' + encodeURIComponent(pageId.replace(/^conf-/, ''))),
  openIssue: key => router.open('/browse/' + encodeURIComponent(key))
});
