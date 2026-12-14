/**
 * Realistic multi-project Jira, Confluence, and pull-request workspace fixture.
 */
export function createMockWorkspace({ baseUrl = 'https://acme-eng.atlassian.net' } = {}) {
  const issues = new Map([
    [
      'PLAT-104',
      {
        key: 'PLAT-104',
        projectKey: 'PLAT',
        summary: 'Migrate auth token issuance to /v2/sessions with 15s timeout',
        description:
          'Breaking change: replace legacy /v1/tokens endpoint with /v2/sessions. Set upstream auth timeout to 15s and configure SESSION_TTL_SEC=3600 with rotateRefreshToken enabled.',
        comments: [
          'Deprecated /v1/tokens for external SDKs after security review; clients must switch to /v2/sessions before v2.4.0.',
          'Updated gateway circuit breaker threshold to 15s because cold token verification took longer under peak load.'
        ],
        status: 'In Progress',
        priority: 'Highest',
        updatedAt: '2026-12-10T16:30:00Z',
        assignee: 'Saiyam Jain',
        labels: ['auth', 'breaking-change', 'gateway'],
        url: `${baseUrl}/browse/PLAT-104`
      }
    ],
    [
      'CORE-210',
      {
        key: 'CORE-210',
        projectKey: 'CORE',
        summary: 'Raise public API rate limit to 250 req/min and add RATE_LIMIT_BURST',
        description:
          'Update Edge gateway quota from 100 req/min to 250 req/min per tenant. Expose RATE_LIMIT_BURST=40 and header X-RateLimit-Reset.',
        comments: [
          'Replaced fixed window counter with sliding bucket; default limit is now 250 req/min.'
        ],
        status: 'In Review',
        priority: 'High',
        updatedAt: '2026-12-09T11:15:00Z',
        assignee: 'A. Patel',
        labels: ['gateway', 'quota'],
        url: `${baseUrl}/browse/CORE-210`
      }
    ],
    [
      'BILL-88',
      {
        key: 'BILL-88',
        projectKey: 'BILL',
        summary: 'Switch billing webhook retries to /v2/webhooks/stripe',
        description:
          'Move invoice retry handler to /v2/webhooks/stripe and verify BILLING_SIGNING_SECRET rotation.',
        comments: [
          'Requires session context changes from PLAT-104 before rollout.'
        ],
        status: 'Blocked',
        priority: 'High',
        updatedAt: '2026-12-08T09:00:00Z',
        assignee: 'M. Chen',
        labels: ['billing', 'webhooks'],
        url: `${baseUrl}/browse/BILL-88`
      }
    ],
    [
      'MOBILE-412',
      {
        key: 'MOBILE-412',
        projectKey: 'MOBILE',
        summary: 'Refresh OAuth mobile session before 300s expiry window',
        description:
          'Client app calls /v1/mobile/refresh 300s prior to expiry using mobileRefreshPolicy and exponential backoff.',
        comments: [
          'Validated against the mobile token refresh guide.'
        ],
        status: 'In Progress',
        priority: 'Medium',
        updatedAt: '2026-12-05T14:00:00Z',
        assignee: 'R. Gomez',
        labels: ['mobile', 'oauth'],
        url: `${baseUrl}/browse/MOBILE-412`
      }
    ],
    [
      'OPS-301',
      {
        key: 'OPS-301',
        projectKey: 'OPS',
        summary: 'Increase Postgres pool size to 45 and set PG_IDLE_TIMEOUT_MS',
        description:
          'Worker nodes hit pool exhaustion at 20 connections. Raise pool max to 45 connections and configure PG_IDLE_TIMEOUT_MS=10000ms.',
        comments: [
          'Removed legacy static pool cap of 20 connections across eu-west workers.'
        ],
        status: 'To Do',
        priority: 'High',
        updatedAt: '2026-12-11T08:45:00Z',
        assignee: 'K. Okafor',
        labels: ['database', 'ops'],
        url: `${baseUrl}/browse/OPS-301`
      }
    ],
    [
      'CORE-215',
      {
        key: 'CORE-215',
        projectKey: 'CORE',
        summary: 'Enable tenant audit export job after billing webhook cutover',
        description: 'Depends on BILL-88 webhook schema stabilization for audit trail ingestion.',
        comments: [],
        status: 'To Do',
        priority: 'Medium',
        updatedAt: '2026-12-06T12:00:00Z',
        assignee: 'L. Novak',
        labels: ['audit', 'compliance'],
        url: `${baseUrl}/browse/CORE-215`
      }
    ]
  ]);

  const pages = new Map([
    [
      'conf-1001',
      {
        id: 'conf-1001',
        spaceKey: 'ENG',
        title: 'Auth Gateway API Contract',
        body:
          '<h1>Auth Gateway API Contract</h1><p>All services call <code>/v1/tokens</code> to issue short-lived bearer tokens. Upstream auth timeout is 5s across gateway proxies. Token lifetime follows <code>TOKEN_TTL_SEC</code>.</p>',
        status: 'Current',
        version: 4,
        owner: 'Platform Security',
        updatedAt: '2026-11-15T10:00:00Z',
        url: `${baseUrl}/wiki/spaces/ENG/pages/1001`
      }
    ],
    [
      'conf-1002',
      {
        id: 'conf-1002',
        spaceKey: 'ENG',
        title: 'Gateway Rate Limiter Runbook',
        body:
          '<h1>Gateway Rate Limiter Runbook</h1><p>Default tenant quota is 100 req/min using fixed 60s buckets. Contact platform ops before changing limits.</p>',
        status: 'Current',
        version: 2,
        owner: 'Core Infrastructure',
        updatedAt: '2026-11-20T12:00:00Z',
        url: `${baseUrl}/wiki/spaces/ENG/pages/1002`
      }
    ],
    [
      'conf-1003',
      {
        id: 'conf-1003',
        spaceKey: 'ENG',
        title: 'Billing Webhook Spec',
        body:
          '<h1>Billing Webhook Spec</h1><p>Invoice retries arrive on <code>/v1/webhooks/stripe</code> with HMAC verification.</p>',
        status: 'Current',
        version: 3,
        owner: 'Billing Team',
        updatedAt: '2026-11-28T15:00:00Z',
        url: `${baseUrl}/wiki/spaces/ENG/pages/1003`
      }
    ],
    [
      'conf-1004',
      {
        id: 'conf-1004',
        spaceKey: 'MOBILE',
        title: 'Mobile Token Refresh Guide',
        body:
          '<h1>Mobile Token Refresh Guide</h1><p>Mobile clients invoke <code>/v1/mobile/refresh</code> 300s before token expiry using <code>mobileRefreshPolicy</code> and exponential backoff.</p>',
        status: 'Current',
        version: 5,
        owner: 'Mobile Platform',
        updatedAt: '2026-12-06T09:30:00Z',
        url: `${baseUrl}/wiki/spaces/MOBILE/pages/1004`
      }
    ],
    [
      'conf-1005',
      {
        id: 'conf-1005',
        spaceKey: 'OPS',
        title: 'Database Connection Runbook',
        body:
          '<h1>Database Connection Runbook</h1><p>Production worker pool size is capped at 20 connections per pod with default socket timeout.</p>',
        status: 'Current',
        version: 1,
        owner: 'SRE',
        updatedAt: '2026-11-10T08:00:00Z',
        url: `${baseUrl}/wiki/spaces/OPS/pages/1005`
      }
    ]
  ]);

  const pullRequests = [
    {
      id: 'PR-841',
      repo: 'acme/auth-gateway',
      title: 'feat(auth): implement /v2/sessions token exchange with 15s upstream timeout',
      status: 'OPEN',
      author: 's.jain',
      branch: 'feat/v2-sessions',
      updatedAt: '2026-12-10T17:00:00Z',
      url: 'https://bitbucket.org/acme/auth-gateway/pull-requests/841'
    },
    {
      id: 'PR-849',
      repo: 'acme/edge-proxy',
      title: 'chore(quota): sliding window 250 req/min rate limiter',
      status: 'OPEN',
      author: 'a.patel',
      branch: 'feat/sliding-quota',
      updatedAt: '2026-12-09T14:20:00Z',
      url: 'https://bitbucket.org/acme/edge-proxy/pull-requests/849'
    },
    {
      id: 'PR-855',
      repo: 'acme/billing-worker',
      title: 'fix(webhooks): route stripe retries to /v2/webhooks/stripe',
      status: 'OPEN',
      author: 'm.chen',
      branch: 'fix/stripe-v2',
      updatedAt: '2026-12-08T10:15:00Z',
      url: 'https://bitbucket.org/acme/billing-worker/pull-requests/855'
    }
  ];

  const edges = [
    { from: 'conf-1001', to: 'PLAT-104', type: 'SPECIFIES', weight: 1.0 },
    { from: 'conf-1002', to: 'CORE-210', type: 'SPECIFIES', weight: 1.0 },
    { from: 'conf-1003', to: 'BILL-88', type: 'SPECIFIES', weight: 1.0 },
    { from: 'conf-1004', to: 'MOBILE-412', type: 'SPECIFIES', weight: 1.0 },
    { from: 'conf-1005', to: 'OPS-301', type: 'SPECIFIES', weight: 1.0 },

    { from: 'PR-841', to: 'PLAT-104', type: 'IMPLEMENTS', weight: 1.0 },
    { from: 'PR-849', to: 'CORE-210', type: 'IMPLEMENTS', weight: 1.0 },
    { from: 'PR-855', to: 'BILL-88', type: 'IMPLEMENTS', weight: 1.0 },

    { from: 'PLAT-104', to: 'CORE-210', type: 'BLOCKS', weight: 1.0 },
    { from: 'PLAT-104', to: 'BILL-88', type: 'BLOCKS', weight: 1.0 },
    { from: 'PLAT-104', to: 'MOBILE-412', type: 'BLOCKS', weight: 0.9 },
    { from: 'CORE-210', to: 'OPS-301', type: 'BLOCKS', weight: 0.85 },
    { from: 'BILL-88', to: 'CORE-215', type: 'BLOCKS', weight: 1.0 }
  ];

  const pageNotes = [];

  return {
    async getSnapshot() {
      return {
        issues: Array.from(issues.values()),
        pages: Array.from(pages.values()),
        pullRequests: pullRequests.slice(),
        edges: edges.slice()
      };
    },
    async getIssue(key) {
      return issues.get(key) || null;
    },
    async getPage(id) {
      return pages.get(id) || null;
    },
    async addPageNote(pageId, note) {
      pageNotes.push({ pageId, note, createdAt: new Date().toISOString() });
    },
    getPageNotes() {
      return pageNotes.slice();
    },
    updateIssue(key, patch) {
      const existing = issues.get(key);
      if (!existing) throw new Error(`Unknown issue ${key}`);
      const next = { ...existing, ...patch, updatedAt: patch.updatedAt || new Date().toISOString() };
      issues.set(key, next);
      return next;
    },
    updatePage(id, patch) {
      const existing = pages.get(id);
      if (!existing) throw new Error(`Unknown page ${id}`);
      const next = { ...existing, ...patch, updatedAt: patch.updatedAt || new Date().toISOString() };
      pages.set(id, next);
      return next;
    }
  };
}
