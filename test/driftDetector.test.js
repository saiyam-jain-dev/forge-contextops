import test from 'node:test';
import assert from 'node:assert/strict';
import {
  IncrementalCorpusStats,
  buildIssueTermMap,
  buildPageTermMap,
  evaluateDrift
} from '../src/core/driftDetector.js';

test('IncrementalCorpusStats updates and removes DF counts without drift', () => {
  const stats = new IncrementalCorpusStats();
  stats.updateDocument('doc-1', new Map([['auth', 2], ['token', 1]]));
  stats.updateDocument('doc-2', new Map([['auth', 1], ['billing', 1]]));
  assert.equal(stats.docCount, 2);
  assert.equal(stats.df.get('auth'), 2);
  assert.equal(stats.df.get('token'), 1);

  stats.updateDocument('doc-1', new Map([['auth', 1], ['session', 2]]));
  assert.equal(stats.docCount, 2);
  assert.equal(stats.df.get('token'), undefined);
  assert.equal(stats.df.get('session'), 1);

  stats.removeDocument('doc-2');
  assert.equal(stats.docCount, 1);
  assert.equal(stats.df.get('billing'), undefined);
  assert.equal(stats.df.get('auth'), 1);
});

test('evaluateDrift scores critical drift when endpoints, numeric limits, and cues diverge', () => {
  const stats = new IncrementalCorpusStats();
  const issue = {
    key: 'PLAT-104',
    summary: 'Migrate auth to /v2/sessions with 15s timeout',
    description: 'Breaking change: replace /v1/tokens with /v2/sessions and set SESSION_TTL_SEC=3600.',
    comments: ['Deprecated /v1/tokens after load test; timeout is now 15s.'],
    updatedAt: '2026-12-10T10:00:00Z'
  };
  const page = {
    id: 'conf-1001',
    spaceKey: 'ENG',
    title: 'Auth Gateway API Contract',
    body: '<p>Services call /v1/tokens with a 5s timeout and TOKEN_TTL_SEC.</p>',
    updatedAt: '2026-11-15T10:00:00Z'
  };

  stats.updateDocument(issue.key, buildIssueTermMap(issue));
  stats.updateDocument(page.id, buildPageTermMap(page));

  const report = evaluateDrift(issue, page, stats);
  assert.equal(report.severity, 'CRITICAL');
  assert.ok(report.score >= 75);
  assert.ok(report.missingIdentifiers.includes('/v2/sessions'));
  assert.ok(report.missingIdentifiers.includes('SESSION_TTL_SEC'));
  assert.deepEqual(report.numericConflicts, [
    { context: 'timeout', issueValue: '15s', pageValue: '5s' }
  ]);
  assert.match(report.suggestedPatch, /\/v2\/sessions/);
});

test('evaluateDrift scores aligned when issue and page share identifiers and numbers', () => {
  const stats = new IncrementalCorpusStats();
  const issue = {
    key: 'MOBILE-412',
    summary: 'Refresh OAuth mobile session before 300s expiry window',
    description: 'Call /v1/mobile/refresh 300s prior to expiry using mobileRefreshPolicy.',
    comments: [],
    updatedAt: '2026-12-05T10:00:00Z'
  };
  const page = {
    id: 'conf-1004',
    spaceKey: 'MOBILE',
    title: 'Mobile Token Refresh Guide',
    body: '<p>Refresh OAuth mobile session before 300s expiry window. Call /v1/mobile/refresh 300s prior to expiry using mobileRefreshPolicy.</p>',
    updatedAt: '2026-12-06T10:00:00Z'
  };

  stats.updateDocument(issue.key, buildIssueTermMap(issue));
  stats.updateDocument(page.id, buildPageTermMap(page));

  const report = evaluateDrift(issue, page, stats);
  assert.equal(report.severity, 'ALIGNED');
  assert.ok(report.score < 25);
  assert.equal(report.missingIdentifiers.length, 0);
  assert.equal(report.numericConflicts.length, 0);
});
