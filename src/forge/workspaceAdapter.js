import { RateLimiter } from '../core/rateLimiter.js';

function adfToText(node) {
  if (!node) return '';
  if (typeof node === 'string') return node;
  if (node.type === 'text' && node.text) return node.text;
  if (Array.isArray(node.content)) {
    return node.content.map(adfToText).filter(Boolean).join(' ');
  }
  return '';
}

function extractPageIdFromUrl(url = '') {
  const match = url.match(/\/pages\/(\d+)/);
  return match ? match[1] : null;
}

/**
 * Adapts @forge/api Jira & Confluence REST APIs with rate limiting and Retry-After backoff.
 */
export function createForgeWorkspaceAdapter({ api, route, rateLimiter = new RateLimiter() }) {
  async function requestJira(path) {
    const res = await rateLimiter.execute(() => api.asApp().requestJira(path));
    if (!res.ok) {
      throw new Error(`Jira API error ${res.status} on ${path}`);
    }
    return res.json();
  }

  async function requestConfluence(path, options) {
    const res = await rateLimiter.execute(() => api.asApp().requestConfluence(path, options));
    if (!res.ok) {
      throw new Error(`Confluence API error ${res.status} on ${path}`);
    }
    return res.json();
  }

  async function getIssue(issueKey) {
    const data = await requestJira(
      route`/rest/api/3/issue/${issueKey}?fields=summary,description,status,priority,updated,assignee,labels,issuelinks,comment,project`
    );
    const fields = data.fields || {};
    const comments = (fields.comment?.comments || []).map((c) => adfToText(c.body));
    const linkedEdges = [];

    for (const link of fields.issuelinks || []) {
      if (link.outwardIssue?.key && link.type?.outward?.toLowerCase().includes('block')) {
        linkedEdges.push({ from: data.key, to: link.outwardIssue.key, type: 'BLOCKS', weight: 1.0 });
      }
      if (link.inwardIssue?.key && link.type?.inward?.toLowerCase().includes('block')) {
        linkedEdges.push({ from: link.inwardIssue.key, to: data.key, type: 'BLOCKS', weight: 1.0 });
      }
    }

    try {
      const remotes = await requestJira(route`/rest/api/3/issue/${issueKey}/remotelink`);
      for (const remote of remotes || []) {
        const pageId = extractPageIdFromUrl(remote.object?.url || '');
        if (pageId) {
          linkedEdges.push({ from: `conf-${pageId}`, to: data.key, type: 'SPECIFIES', weight: 1.0 });
        }
      }
    } catch {
      // Remote link scope may be restricted on some sites; ignore gracefully.
    }

    return {
      key: data.key,
      projectKey: fields.project?.key || data.key.split('-')[0],
      summary: fields.summary || '',
      description: adfToText(fields.description),
      comments,
      status: fields.status?.name || 'Open',
      priority: fields.priority?.name || 'Medium',
      updatedAt: fields.updated,
      assignee: fields.assignee?.displayName || 'Unassigned',
      labels: fields.labels || [],
      linkedEdges
    };
  }

  async function getPage(pageId) {
    const cleanId = String(pageId).replace(/^conf-/, '');
    const data = await requestConfluence(
      route`/wiki/api/v2/pages/${cleanId}?body-format=storage`
    );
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

  async function addPageNote(pageId, summary) {
    const cleanId = String(pageId).replace(/^conf-/, '');
    await requestConfluence(route`/wiki/api/v2/footer-comments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        pageId: cleanId,
        body: {
          representation: 'storage',
          value: `<p><strong>ContextOps Drift Note:</strong></p><pre>${summary}</pre>`
        }
      })
    });
  }

  async function getSnapshot() {
    const search = await requestJira(
      route`/rest/api/3/search/jql?maxResults=25&fields=summary,description,status,priority,updated,assignee,labels,issuelinks,project`
    );
    const issues = [];
    const edges = [];
    const pageIds = new Set();

    for (const raw of search.issues || []) {
      const issue = await getIssue(raw.key);
      issues.push(issue);
      for (const edge of issue.linkedEdges) {
        edges.push(edge);
        if (edge.from.startsWith('conf-')) pageIds.add(edge.from);
      }
    }

    const pages = [];
    for (const pid of pageIds) {
      try {
        pages.push(await getPage(pid));
      } catch {
        // Skip unreadable pages without failing the whole sync.
      }
    }

    return { issues, pages, pullRequests: [], edges };
  }

  return {
    getIssue,
    getPage,
    addPageNote,
    getSnapshot
  };
}
