import { startPanel } from './app.js';

async function request(path, body) {
  const res = await fetch(path, body && {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Could not load issue data.');
  return data;
}

startPanel({
  overview: () => request('/api/overview'),
  sync: () => request('/api/sync', {}),
  analyze: (key, depth) => request(`/api/issues/${encodeURIComponent(key)}?maxDepth=${depth}`),
  stage: (issueKey, pageId, expectedSummary) => request('/api/patch', { issueKey, pageId, expectedSummary }),
  action: (issueKey, prompt) => request('/api/rovo/action', { issueKey, prompt }),
  simulate: (pageId, body) => request('/api/events/simulate', { pageId, patch: { body } })
});
