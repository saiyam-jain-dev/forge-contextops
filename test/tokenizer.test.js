import test from 'node:test';
import assert from 'node:assert/strict';
import {
  stripMarkup,
  tokenizeText,
  extractTechnicalIdentifiers,
  extractNumericClaims,
  extractChangeCues
} from '../src/core/tokenizer.js';

test('stripMarkup removes HTML, Jira code macros, and Markdown formatting', () => {
  const raw = '<p>Call <code>/v2/sessions</code></p> {code:json}{"timeout":15}{code} **breaking**';
  const stripped = stripMarkup(raw);
  assert.match(stripped, /\/v2\/sessions/);
  assert.match(stripped, /breaking/);
  assert.doesNotMatch(stripped, /<p>|\{code/);
});

test('extractTechnicalIdentifiers captures endpoints, env constants, camelCase, and semver', () => {
  const idents = extractTechnicalIdentifiers(
    'Migrate /v1/tokens to /v2/sessions using SESSION_TTL_SEC and rotateRefreshToken in v2.4.0 --strict'
  );
  assert.ok(idents.has('/v1/tokens'));
  assert.ok(idents.has('/v2/sessions'));
  assert.ok(idents.has('SESSION_TTL_SEC'));
  assert.ok(idents.has('rotateRefreshToken'));
  assert.ok(idents.has('v2.4.0'));
  assert.ok(idents.has('--strict'));
});

test('extractNumericClaims normalizes time units and preserves numeric context', () => {
  const claims = extractNumericClaims('Set timeout to 15 seconds and quota at 250 req/min.');
  assert.equal(claims.length, 2);
  assert.deepEqual(claims[0], { context: 'timeout', value: 15, unit: 's', raw: '15s' });
  assert.deepEqual(claims[1], { context: 'quota', value: 250, unit: 'req/min', raw: '250req/min' });
});

test('tokenizeText filters stopwords and applies weights', () => {
  const map = tokenizeText('The auth tokens expire quickly', 2.5);
  assert.equal(map.has('the'), false);
  assert.equal(map.get('auth'), 2.5);
  assert.equal(map.get('token'), 2.5);
});

test('extractChangeCues finds breaking and deprecation terms', () => {
  const cues = extractChangeCues('Breaking: /v1/tokens is deprecated and replaced by /v2/sessions.');
  assert.ok(cues.includes('breaking'));
  assert.ok(cues.includes('deprecated'));
  assert.ok(cues.includes('replaced'));
});
