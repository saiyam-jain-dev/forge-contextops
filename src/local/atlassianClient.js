import { RateLimiter } from '../core/rateLimiter.js';

/**
 * Optional Atlassian Cloud REST adapter driven strictly by environment variables.
 * Never embeds or hardcodes credentials.
 */
export function createAtlassianEnvClient({
  baseUrl = process.env.ATLASSIAN_BASE_URL,
  email = process.env.ATLASSIAN_EMAIL,
  apiToken = process.env.ATLASSIAN_API_TOKEN,
  fetchImpl = globalThis.fetch,
  rateLimiter = new RateLimiter()
} = {}) {
  if (!baseUrl || !email || !apiToken) {
    return null;
  }

  const normalizedBase = baseUrl.replace(/\/+$/, '');
  const authHeader = `Basic ${Buffer.from(`${email}:${apiToken}`).toString('base64')}`;

  async function requestJson(path, options = {}) {
    const res = await rateLimiter.execute(() =>
      fetchImpl(`${normalizedBase}${path}`, {
        ...options,
        headers: {
          Authorization: authHeader,
          Accept: 'application/json',
          'Content-Type': 'application/json',
          ...(options.headers || {})
        }
      })
    );
    if (!res.ok) {
      throw new Error(`Atlassian REST API ${res.status} on ${path}`);
    }
    return res.json();
  }

  async function getIssue(issueKey) {
    const data = await requestJson(
      `/rest/api/3/issue/${encodeURIComponent(issueKey)}?fields=summary,description,status,priority,updated,assignee,labels,issuelinks,comment,project`
    );
    const fields = data.fields || {};
    return {
      key: data.key,
      projectKey: fields.project?.key || data.key.split('-')[0],
      summary: fields.summary || '',
      description: JSON.stringify(fields.description || ''),
      comments: (fields.comment?.comments || []).map((c) => JSON.stringify(c.body || '')),
      status: fields.status?.name || 'Open',
      priority: fields.priority?.name || 'Medium',
      updatedAt: fields.updated,
      assignee: fields.assignee?.displayName || 'Unassigned',
      labels: fields.labels || [],
      url: `${normalizedBase}/browse/${data.key}`
    };
  }

  async function getPage(pageId) {
    const cleanId = String(pageId).replace(/^conf-/, '');
    const data = await requestJson(`/wiki/api/v2/pages/${encodeURIComponent(cleanId)}?body-format=storage`);
    return {
      id: `conf-${data.id}`,
      spaceKey: data.spaceId || 'DOCS',
      title: data.title || '',
      body: data.body?.storage?.value || '',
      status: data.status || 'current',
      version: data.version?.number || 1,
      updatedAt: data.version?.createdAt || new Date().toISOString()
    };
  }

  async function getSnapshot() {
    const search = await requestJson('/rest/api/3/search/jql?maxResults=20&fields=summary,status,priority,updated,project');
    const issues = [];
    for (const item of search.issues || []) {
      issues.push(await getIssue(item.key));
    }
    return { issues, pages: [], pullRequests: [], edges: [] };
  }

  return {
    getIssue,
    getPage,
    getSnapshot
  };
}
