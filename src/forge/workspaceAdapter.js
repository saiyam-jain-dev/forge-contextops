import { RateLimiter } from '../core/rateLimiter.js';

const ISSUE_LIMIT = 12;
const PAGE_LIMIT = 4;
const MAX_TEXT = 48_000;

function adfText(node, urls) {
  if (!node) return '';
  if (typeof node === 'string') return node;
  if (node.attrs?.url) urls.add(node.attrs.url);
  for (const mark of node.marks || []) {
    if (mark.type === 'link' && mark.attrs?.href) urls.add(mark.attrs.href);
  }
  if (node.type === 'text') return node.text || '';
  return (node.content || []).map(child => adfText(child, urls)).filter(Boolean).join(' ');
}

function linkedPageId(value, siteUrl) {
  if (!value || !siteUrl) return null;
  try {
    const site = new URL(siteUrl);
    const url = new URL(value, site.origin);
    if (url.origin !== site.origin || url.protocol !== 'https:') return null;
    const pretty = url.pathname.match(/^\/wiki\/(?:spaces\/[^/]+\/)?pages\/(\d+)(?:\/|$)/);
    if (pretty) return pretty[1];
    const legacy = url.pathname === '/wiki/pages/viewpage.action' && url.searchParams.get('pageId');
    return legacy && /^\d+$/.test(legacy) ? legacy : null;
  } catch {
    return null;
  }
}

export function normalizeIssueKey(value) {
  const key = String(value ?? '').trim().toUpperCase();
  if (!/^[A-Z][A-Z0-9_]{0,63}-[1-9]\d{0,16}$/.test(key)) throw new Error('Enter a Jira issue key such as APP-12.');
  return key;
}

// Each Forge invocation creates a fresh adapter. Never reuse one viewer's results for another.
export function createForgeWorkspaceAdapter({
  api, route, rootKey, siteUrl, maxDepth = 4,
  rateLimiter = new RateLimiter({ maxRetries: 1, maxDelayMs: 800 })
}) {
  const warnings = new Set();
  const depth = Math.max(1, Math.min(6, Math.floor(Number(maxDepth)) || 4));
  async function read(product, path) {
    const response = await rateLimiter.execute(() => {
      const viewer = api.asUser();
      return product === 'Jira' ? viewer.requestJira(path) : viewer.requestConfluence(path);
    });
    if (!response.ok) {
      throw new Error(`${product} returned ${response.status}. Check the connection and your access.`);
    }
    return response.json();
  }

  async function getIssue(key, withPages = true) {
    const issueKey = normalizeIssueKey(key);
    const [data, remotes] = await Promise.all([
      read('Jira', route`/rest/api/3/issue/${issueKey}?fields=summary,description,status,priority,updated,issuelinks,comment,project`),
      withPages ? read('Jira', route`/rest/api/3/issue/${issueKey}/remotelink`).catch(() => {
        warnings.add('Jira web links were unavailable. Check issue linking and permissions.');
        return [];
      }) : []
    ]);
    const fields = data.fields || {};
    const linkedEdges = [];
    for (const link of fields.issuelinks || []) {
      if (!/^(?:blocks|is blocked by)$/i.test(link.type?.outward || '') &&
          !/^blocks$/i.test(link.type?.name || '')) continue;
      const target = link.outwardIssue || link.inwardIssue;
      if (!target?.key) continue;
      const reversed = /^is blocked by$/i.test(link.type?.outward || '');
      const downstream = !!link.outwardIssue !== reversed;
      linkedEdges.push({
        from: downstream ? data.key : target.key,
        to: downstream ? target.key : data.key,
        type: 'BLOCKS'
      });
    }

    const urls = new Set((Array.isArray(remotes) ? remotes : []).map(r => r.object?.url));
    const description = adfText(fields.description, urls);
    const comments = (fields.comment?.comments || []).map(c => adfText(c.body, urls));
    if (fields.comment?.total > comments.length) warnings.add('Only the comments returned with each issue were compared.');
    if (withPages) {
      for (const url of urls) {
        const pageId = linkedPageId(url, siteUrl || data.self);
        if (pageId) linkedEdges.push({ from: `conf-${pageId}`, to: data.key, type: 'SPECIFIES' });
      }
    }
    if (description.length > MAX_TEXT || comments.join(' ').length > MAX_TEXT) {
      warnings.add('Some Jira text was shortened before comparison.');
    }
    return {
      key: data.key,
      projectKey: fields.project?.key || data.key.split('-')[0],
      summary: fields.summary || data.key,
      description: description.slice(0, MAX_TEXT),
      comments: [comments.join(' ').slice(0, MAX_TEXT)],
      status: fields.status?.name || 'Open',
      priority: fields.priority?.name || 'Medium',
      updatedAt: fields.updated,
      linkedEdges
    };
  }

  async function getPage(pageId) {
    const cleanId = String(pageId).replace(/^conf-/, '');
    if (!/^\d+$/.test(cleanId)) throw new Error('A numeric Confluence page ID is required.');
    const data = await read('Confluence', route`/wiki/api/v2/pages/${cleanId}?body-format=storage`);
    const body = data.body?.storage?.value;
    if (typeof body !== 'string') throw new Error('Page content unavailable.');
    if (body.length > MAX_TEXT) warnings.add('Long pages were limited to the first 48,000 storage characters.');
    return {
      id: `conf-${data.id}`,
      spaceKey: data.spaceId || 'DOCS',
      title: data.title || '',
      body: body.slice(0, MAX_TEXT),
      status: data.status || 'current',
      version: data.version?.number || 1,
      updatedAt: data.version?.createdAt
    };
  }

  async function getSnapshot() {
    warnings.clear();
    const issues = [];
    const seen = new Set();
    if (rootKey) {
      const root = await getIssue(rootKey);
      issues.push(root);
      seen.add(root.key);
      let layer = [root];
      for (let hop = 1; hop <= depth && layer.length; hop++) {
        const next = [];
        for (const issue of layer) {
          for (const edge of issue.linkedEdges) {
            if (edge.type !== 'BLOCKS' || edge.from !== issue.key || seen.has(edge.to)) continue;
            if (seen.size >= ISSUE_LIMIT) {
              warnings.add('The analysis reached its limit of 12 Jira issues. Open a downstream ticket to continue.');
              continue;
            }
            seen.add(edge.to);
            next.push(edge.to);
          }
        }
        layer = (await Promise.all(next.map(key => getIssue(key, false).catch(() => {
          warnings.add('Some linked issues could not be read. Impact may be incomplete.');
          return null;
        })))).filter(Boolean);
        issues.push(...layer);
      }
    } else {
      // Only the optional local REST preview uses a project-independent search.
      const search = await read('Jira', route`/rest/api/3/search/jql?jql=${'updated >= -30d ORDER BY updated DESC'}&maxResults=12&fields=key`);
      for (const item of search.issues || []) issues.push(await getIssue(item.key));
    }
    const edges = issues.flatMap(i => i.linkedEdges);
    const ids = [...new Set(edges.filter(e => e.type === 'SPECIFIES').map(e => e.from))];
    if (ids.length > PAGE_LIMIT) warnings.add('Only the first four linked pages were checked.');
    const pages = (await Promise.all(ids.slice(0, PAGE_LIMIT).map(id => getPage(id).catch(() => {
      warnings.add('Some linked pages were unavailable. Connect Confluence and check page permissions.');
      return null;
    })))).filter(Boolean);
    const visible = new Set([...issues.map(i => i.key), ...pages.map(p => p.id)]);
    return { issues, pages, pullRequests: [], edges: edges.filter(e => visible.has(e.from) && visible.has(e.to)) };
  }

  return { getIssue, getPage, getSnapshot, warnings };
}
