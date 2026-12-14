import { createForgeWorkspaceAdapter } from '../forge/workspaceAdapter.js';

export function createAtlassianEnvClient({
  baseUrl = process.env.ATLASSIAN_BASE_URL,
  email = process.env.ATLASSIAN_EMAIL,
  apiToken = process.env.ATLASSIAN_API_TOKEN,
  fetchImpl = globalThis.fetch,
  rateLimiter
} = {}) {
  if (!baseUrl || !email || !apiToken) return null;
  const site = new URL(baseUrl);
  if (site.protocol !== 'https:' || site.username || site.password) {
    throw new Error('Use an HTTPS Atlassian site URL without credentials.');
  }
  const auth = `Basic ${Buffer.from(`${email}:${apiToken}`).toString('base64')}`;
  const request = path => fetchImpl(site.origin + path, {
    redirect: 'error', headers: { Authorization: auth, Accept: 'application/json' }
  });
  const route = (strings, ...values) =>
    strings.reduce((path, part, i) => path + (i ? encodeURIComponent(values[i - 1]) : '') + part, '');
  return createForgeWorkspaceAdapter({
    api: { asUser: () => ({ requestJira: request, requestConfluence: request }) },
    route, rateLimiter, siteUrl: site.origin
  });
}
