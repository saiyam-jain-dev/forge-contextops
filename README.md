# Forge ContextOps

Forge ContextOps is an Atlassian Forge and Rovo application built for Codegeist 2026. It flags specification drift between Jira issues and linked Confluence pages, and scores downstream blocker blast radius across Jira projects and open pull requests.

## Why I built this

During sprint work, API endpoints, timeout thresholds, and config keys change inside Jira descriptions and comments while the linked Confluence contract stays untouched. Reviewers merge pull requests against stale docs, and a slipped ticket blocks teams in other projects without any warning inside the issue view.

Running a full Confluence crawl inside a Jira panel resolver does not work on Forge because interactive modules time out at 25 seconds and `@forge/kvs` caps transactions at 25 operations and 4 MB. To stay within those limits, I separated indexing from reads: Jira and Confluence triggers enqueue incremental updates onto a Forge async queue, while the issue panel and Rovo actions read pre-sharded graph and TF-IDF records directly.

## What it does

1. Detects specification drift by combining incremental TF-IDF cosine similarity with structured extraction of endpoints (`/v2/sessions`), environment keys (`SESSION_TTL_SEC`), semantic versions, numeric SLA conflicts (`5s` vs `15s`), temporal lag, and deprecation cues.
2. Computes a bounded topological blast radius (`maxDepth = 4`, `maxNodes = 60`) over `BLOCKS`, `IMPLEMENTS`, and `SPECIFIES` edges so cycles cannot hang and downstream impact stays weighted by priority, open status, and drift severity.
3. Exposes four Rovo actions under `contextops-guardian` (`analyze-issue-context`, `detect-spec-drift`, `score-blast-radius`, `propose-doc-patch`) alongside a Jira issue panel UI and a Confluence doc patch staging flow.

Details on data schemas, KVS sharding, and rate-limit backoff live in [docs/SDLC_DESIGN.md](docs/SDLC_DESIGN.md).

## Running locally without cloud deploy

Requires Node.js 22 or newer. No external npm install is needed for the local harness or test suite.

Start the interactive Jira panel preview and Rovo prompt console on `http://127.0.0.1:4173`:

```bash
npm start
```

Run the CLI against the sample multi-project workspace (`PLAT`, `CORE`, `BILL`, `MOBILE`, `OPS`):

```bash
node src/local/cli.js overview
node src/local/cli.js analyze PLAT-104
node src/local/cli.js drift PLAT-104
node src/local/cli.js blast PLAT-104
node src/local/cli.js patch PLAT-104 conf-1001
```

To point the local server or CLI at a real Atlassian Cloud site instead of the built-in fixture, set these environment variables before starting:

```bash
export ATLASSIAN_BASE_URL="https://your-site.atlassian.net"
export ATLASSIAN_EMAIL="you@example.com"
export ATLASSIAN_API_TOKEN="your-api-token"
```

## Deploying to Atlassian Forge

The app targets the `nodejs22.x` Forge runtime in `manifest.yml`. Install dependencies, register your app ID, and deploy to an Atlassian developer site:

```bash
npm install
forge register
forge deploy
forge install
```

## Tests

Run syntax checks and the 20 automated unit, integration, and HTTP preview tests:

```bash
npm run check
npm test
```

## License

MIT. See [LICENSE](LICENSE).
