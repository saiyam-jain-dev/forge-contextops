# Forge ContextOps architecture and engineering design

Forge ContextOps detects documentation drift and computes downstream blocker impact across Jira, Confluence, and Bitbucket pull requests inside Atlassian Forge. It targets the Codegeist 2026 theme ("Build with context. Ship with confidence.") under Apps for Software Teams, with Rovo agent and cross-product graph integrations.

## Problem and scope

Engineering teams keep API contracts, migration runbooks, and architecture decisions in Confluence while implementation details evolve inside Jira issues and pull requests. When a ticket changes an endpoint path, timeout threshold, or feature flag during a sprint, the linked Confluence page often keeps the original draft. Developers and reviewers then merge changes against outdated specifications, and blockers propagate across teams before anyone notices.

Forge imposes strict runtime constraints that prevent naive full-workspace scanning on demand:

1. Interactive Forge resolvers, UI modules, and Rovo actions have a 25-second invocation timeout.
2. Async event consumers get 55 seconds by default (configurable up to 900 seconds) and must handle `429` rate limit responses from Jira and Confluence REST APIs.
3. Forge Key-Value Storage (`@forge/kvs`) caps transactions at 25 operations and 4 MB total payload, with per-item value limits around 240 KiB and key lengths up to 500 characters.

The architecture separates fast read-path queries in the Jira issue panel and Rovo actions from incremental indexing in asynchronous event triggers.

## System architecture

```
+-------------------------------------------------------------------+
| Atlassian Cloud / Local Standalone Runtime                        |
|                                                                   |
|  [Jira Issue Panel] ---> [Panel Resolver]                         |
|  [Rovo Agent]       ---> [Rovo Action Handlers]                   |
|                               |                                   |
|                               v                                   |
|                     [ContextOps Service]                          |
|                      /       |        \                           |
|                     v        v         v                          |
|           [ContextGraph] [DriftDetector] [BlastRadius]            |
|                     \        |         /                          |
|                      v       v        v                           |
|                  [Storage Adapter (KVS / Memory)]                 |
|                              ^                                    |
|                              |                                    |
|  [Jira/Confluence Triggers] -+-> [Async Queue] -> [Indexer]       |
+-------------------------------------------------------------------+
```

The codebase splits into three layers so every algorithm runs identically inside Atlassian Forge (`nodejs22.x`) and inside the local Node.js test and preview harness:

- `src/core/` holds pure JavaScript modules with zero Forge runtime dependencies (`tokenizer.js`, `driftDetector.js`, `contextGraph.js`, `blastRadius.js`, `rateLimiter.js`, `contextOpsService.js`).
- `src/forge/` adapts Forge modules (`@forge/resolver`, `@forge/api`, `@forge/kvs`, `@forge/events`) into the `WorkspacePort` and `StoragePort` interfaces consumed by `ContextOpsService`.
- `src/local/` provides an in-memory and JSON-backed workspace fixture, an optional Atlassian Cloud REST API client configured exclusively via environment variables, a CLI (`src/local/cli.js`), and an HTTP preview server (`src/local/server.js`) serving the Custom UI panel from `static/panel/`.

## Hard constraints and mitigations

### 25-second Forge invocation limit

User-facing Jira panel resolvers and Rovo action handlers never crawl Confluence spaces or traverse the entire project graph at request time. Instead, triggers on `avi:jira:updated:issue` and `avi:confluence:updated:page` emit lightweight async events via `@forge/events`. Each async job updates only the changed entity's tokenized summary and local graph edges, keeping interactive reads under 50 ms on cached graph shards and under 2 seconds when fetching live issue deltas.

### API and KVS rate limits

`src/core/rateLimiter.js` implements a deterministic token-bucket limiter paired with exponential backoff and jitter. When Jira or Confluence returns HTTP `429` or `503`, the client honors `Retry-After` headers first and caps retries so an async consumer yields cleanly instead of burning its invocation budget.

### KVS payload and transaction boundaries

Storing the entire cross-space graph under one key would hit the 240 KiB item ceiling on mid-sized sites. `StoragePort` shards graph state by entity key:

- `node:<nodeId>` stores metadata, updated timestamp, and precomputed term-frequency sketch (typically 1-4 KiB).
- `edges:out:<nodeId>` and `edges:in:<nodeId>` store adjacency lists per entity.
- `stats:df` stores compressed global document frequencies for terms appearing in 2 or more indexed documents, pruned to the top 4,000 terms by frequency to stay well under 240 KiB.
- `drift:<issueKey>:<pageId>` stores the latest drift evaluation and suggested patch status.

Any batch write groups mutations into chunks of at most 20 operations (below the 25-operation KVS transaction ceiling).

### Stale Jira-to-Confluence drift detection

Keyword overlap alone misses subtle specification drift, such as a Jira ticket changing a rate limit from `100 req/min` to `250 req/min` or renaming `/v1/tokens` to `/v2/sessions`. The detector combines lexical similarity with structured technical claim comparison.

## Algorithmic design

### Incremental TF-IDF and technical claim drift detector

Given a Jira issue $I$ (summary, description, recent comments) and a linked Confluence page $P$ (title, body, last updated timestamp):

1. Text normalization (`src/core/tokenizer.js`) strips markup and extracts two feature sets:
   - Weighted bag of stemmed/lowercased words with stopword removal (Jira summary weighted 2.5x, headings weighted 2.0x).
   - Structured technical tokens: HTTP paths (`/v1/...`), config identifiers (`UPPER_SNAKE_CASE`, `camelCase` flags), semantic versions (`v2.4.0`), and numeric quantities with units (`250ms`, `30s`, `500mb`, `99.9%`).
2. Incremental IDF (`src/core/driftDetector.js`) maintains per-document token counts $tf(t, d)$ and global document counts $df(t)$ across $N$ indexed nodes. Updating one issue subtracts its old term set from $df$ and adds its new term set in $O(|T_d|)$ time without re-indexing other documents.
3. Cosine similarity $S_{\text{cos}}(I, P) \in [0, 1]$ measures topic alignment on TF-IDF vectors.
4. Structural divergence scores concrete drift signals:
   - Missing technical identifiers: fraction of identifiers introduced in $I$ (especially recent comments or updated description) absent from $P$.
   - Numeric parameter conflicts: same unit or adjacent key with differing numeric values between $I$ and $P$ (for example `timeout 5s` vs `timeout 15s`).
   - Temporal lag: positive hours/days where $I$ was updated after $P$ without a corresponding page edit, normalized with a saturating curve $1 - e^{-\Delta t / 168\text{h}}$.
   - Explicit change cues: presence of change verbs and deprecation markers (`deprecated`, `replaced`, `breaking`, `renamed`, `moved to`, `removed`) in issue updates.

The composite drift score $D \in [0, 100]$ combines these components:

$$D = \text{clamp}_{0, 100}\Big(100 \cdot \big(0.32(1 - S_{\text{cos}}) + 0.30 M_{\text{ident}} + 0.22 C_{\text{num}} + 0.16 L_{\text{time}}\big) + B_{\text{cue}}\Big)$$

where $B_{\text{cue}} \in [0, 12]$ boosts the score when explicit deprecation or breaking-change phrasing appears in Jira without matching terms in Confluence.

Severity bands map deterministically:

- `0-24`: `ALIGNED`
- `25-49`: `WATCH`
- `50-74`: `DRIFTING`
- `75-100`: `CRITICAL`

### Bounded topological blast-radius scorer

Given a source issue $u_0$, `src/core/blastRadius.js` traverses the cross-space context graph along outgoing dependency edges (`BLOCKS`, `IMPLEMENTS`, `SPECIFIES`) within hard bounds (`maxDepth = 4`, `maxNodes = 60`) to guarantee sub-millisecond execution and predictable memory usage.

Each traversed node $v$ at hop distance $d \ge 1$ receives an attenuated impact contribution:

$$w(v) = \gamma^{d - 1} \cdot \text{baseWeight}(v) \cdot \big(1 + 0.35 \cdot \text{driftFactor}(v)\big)$$

with attenuation factor $\gamma = 0.65$, priority multipliers (`Highest: 1.5`, `High: 1.2`, `Medium: 1.0`, `Low: 0.7`), open-state bonus for unfinished PRs or blocked downstream tickets, and cycle prevention via a `visited` set with best-depth tracking. Aggregating reachable nodes yields:

- Normalized blast-radius score (`0-100`) using $100 \cdot (1 - e^{-\sum w(v) / 8.5})$.
- Critical path chain (highest-weight path from $u_0$).
- Cross-project and cross-space counts showing how many downstream teams or Confluence specs depend on $u_0$.

## Data schemas

### Context graph node

```json
{
  "id": "PLAT-104",
  "type": "issue",
  "spaceOrProject": "PLAT",
  "title": "Migrate token endpoint to /v2/sessions with 15s timeout",
  "status": "In Progress",
  "priority": "Highest",
  "updatedAt": "2026-11-18T14:20:00Z",
  "url": "https://example.atlassian.net/browse/PLAT-104",
  "metadata": {
    "assignee": "s.jain",
    "storyPoints": 5,
    "labels": ["auth", "breaking-change"]
  }
}
```

### Context graph edge

```json
{
  "from": "PLAT-104",
  "to": "CORE-210",
  "type": "BLOCKS",
  "weight": 1.0
}
```

Supported edge types are `BLOCKS`, `RELATES_TO`, `SPECIFIES` (page to issue), `IMPLEMENTS` (PR to issue), and `MENTIONS`.

### Drift report

```json
{
  "issueKey": "PLAT-104",
  "pageId": "conf-1001",
  "pageTitle": "Auth Gateway API Contract",
  "score": 82,
  "severity": "CRITICAL",
  "cosineSimilarity": 0.41,
  "lagDays": 19.4,
  "missingIdentifiers": ["/v2/sessions", "SESSION_TTL_SEC"],
  "numericConflicts": [
    { "context": "timeout", "issueValue": "15s", "pageValue": "5s" }
  ],
  "changeCues": ["breaking", "replaced"],
  "suggestedPatch": "..."
}
```

## Forge manifest and module mapping

`manifest.yml` targets runtime `nodejs22.x` and registers:

- `jira:issuePanel` (`contextops-issue-panel`): renders the interactive drift and blast-radius panel on Jira issue views, backed by `panel-resolver`.
- `rovo:agent` (`contextops-guardian`): Rovo teammate using four `action` modules (`analyze-issue-context`, `detect-spec-drift`, `score-blast-radius`, `propose-doc-patch`).
- `trigger` (`issue-updated-trigger`, `page-updated-trigger`): listens to `avi:jira:updated:issue` and `avi:confluence:updated:page` to schedule incremental re-indexing.
- `consumer` (`context-index-consumer`): processes queued `@forge/events` payloads asynchronously.

Required scopes in `manifest.yml`: `read:jira-work`, `write:jira-work`, `read:confluence-content.all`, `write:confluence-content`, `storage:app`.

## Test plan

1. Unit tests (`test/tokenizer.test.js`, `test/driftDetector.test.js`, `test/blastRadius.test.js`, `test/rateLimiter.test.js`): verify technical token extraction, numeric conflict parsing, incremental IDF add/update/delete consistency, cycle-safe bounded BFS, and backoff/token-bucket behavior.
2. Integration tests (`test/contextOpsService.test.js`, `test/rovoAndForge.test.js`): test full index sync, multi-hop graph traversal across Jira/Confluence/PRs, Rovo action dispatch, KVS batching under the 25-operation cap, and Forge event trigger handling via mocked ports.
3. End-to-end HTTP preview tests (`test/server.test.js`): start the local preview server on an ephemeral port, verify API responses for issue analysis, drift detection, blast-radius computation, doc patch staging, and static Custom UI asset delivery.
