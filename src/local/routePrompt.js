/**
 * Lightweight natural-language intent router for local Rovo Guardian preview.
 */
export function routeRovoPrompt(prompt = '', fallbackIssueKey = 'PLAT-104') {
  const keyMatch = prompt.match(/\b([A-Z]{2,10}-\d+)\b/);
  const issueKey = keyMatch ? keyMatch[1] : fallbackIssueKey;
  const lower = prompt.toLowerCase();

  if (lower.includes('patch') || lower.includes('sync') || lower.includes('update doc')) {
    return { actionKey: 'propose-doc-patch', inputs: { issueKey } };
  }
  if (lower.includes('blast') || lower.includes('impact') || lower.includes('slip') || lower.includes('block')) {
    return { actionKey: 'score-blast-radius', inputs: { issueKey } };
  }
  if (lower.includes('drift') || lower.includes('stale') || lower.includes('spec')) {
    return { actionKey: 'detect-spec-drift', inputs: { issueKey } };
  }
  return { actionKey: 'analyze-issue-context', inputs: { issueKey } };
}
