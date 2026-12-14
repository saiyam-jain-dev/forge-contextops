import { ContextGraph } from './contextGraph.js';
import {
  IncrementalCorpusStats,
  buildIssueTermMap,
  buildPageTermMap,
  evaluateDrift
} from './driftDetector.js';
import { computeBlastRadius } from './blastRadius.js';
import { chunkOperations } from './rateLimiter.js';

export class ContextOpsService {
  constructor({ workspace, storage, now = () => new Date().toISOString() }) {
    if (!workspace) throw new Error('ContextOpsService requires a workspace port');
    if (!storage) throw new Error('ContextOpsService requires a storage port');
    this.workspace = workspace;
    this.storage = storage;
    this.now = now;
  }

  async writeShards(entries) {
    const chunks = chunkOperations(entries, 20);
    for (const chunk of chunks) {
      if (typeof this.storage.setMany === 'function') {
        await this.storage.setMany(chunk);
      } else {
        await Promise.all(chunk.map(({ key, value }) => this.storage.set(key, value)));
      }
    }
  }

  async loadGraphAndStats() {
    const [graph, rawStats] = await Promise.all([
      ContextGraph.loadFromStorage(this.storage),
      this.storage.get('stats:df')
    ]);
    const stats = new IncrementalCorpusStats(rawStats);
    return { graph, stats };
  }

  /**
   * Index all workspace items into sharded storage (used at startup or manual full sync).
   */
  async syncWorkspace() {
    const snapshot = await this.workspace.getSnapshot();
    const graph = new ContextGraph();
    const stats = new IncrementalCorpusStats();

    for (const issue of snapshot.issues || []) {
      const id = issue.key || issue.id;
      graph.upsertNode({
        id,
        type: 'issue',
        spaceOrProject: issue.projectKey || id.split('-')[0],
        title: issue.summary || issue.title,
        summary: issue.summary || issue.title,
        description: issue.description || '',
        comments: issue.comments || [],
        status: issue.status || 'Open',
        priority: issue.priority || 'Medium',
        updatedAt: issue.updatedAt || this.now(),
        url: issue.url || '',
        metadata: {
          assignee: issue.assignee || 'Unassigned',
          labels: issue.labels || []
        }
      });
      stats.updateDocument(id, buildIssueTermMap(issue));
    }

    for (const page of snapshot.pages || []) {
      graph.upsertNode({
        id: page.id,
        type: 'page',
        spaceOrProject: page.spaceKey || 'DOCS',
        title: page.title,
        body: page.body || '',
        status: page.status || 'Current',
        priority: 'Medium',
        updatedAt: page.updatedAt || this.now(),
        url: page.url || '',
        metadata: {
          owner: page.owner || 'Unknown',
          version: page.version || 1
        }
      });
      stats.updateDocument(page.id, buildPageTermMap(page));
    }

    for (const pr of snapshot.pullRequests || []) {
      graph.upsertNode({
        id: pr.id,
        type: 'pr',
        spaceOrProject: pr.repo || 'repo',
        title: pr.title,
        status: pr.status || 'OPEN',
        priority: 'High',
        updatedAt: pr.updatedAt || this.now(),
        url: pr.url || '',
        metadata: {
          author: pr.author || '',
          branch: pr.branch || ''
        }
      });
    }

    for (const edge of snapshot.edges || []) {
      graph.addEdge(edge);
    }

    const entries = [
      ...graph.toStorageShards(),
      { key: 'stats:df', value: stats.toJSON() },
      { key: 'meta:lastSyncAt', value: this.now() }
    ];
    await this.writeShards(entries);

    return {
      nodesIndexed: graph.nodes.size,
      edgesIndexed: (snapshot.edges || []).length,
      termsTracked: stats.df.size
    };
  }

  /**
   * Incrementally re-index a single Jira issue or Confluence page on async trigger.
   */
  async indexEntity({ kind, id }) {
    const { graph, stats } = await this.loadGraphAndStats();
    let updatedNode = null;

    if (kind === 'issue') {
      const issue = await this.workspace.getIssue(id);
      if (!issue) return { updated: false, reason: 'Issue not found' };
      const issueId = issue.key || issue.id;
      updatedNode = graph.upsertNode({
        id: issueId,
        type: 'issue',
        spaceOrProject: issue.projectKey || issueId.split('-')[0],
        title: issue.summary || issue.title,
        summary: issue.summary || issue.title,
        description: issue.description || '',
        comments: issue.comments || [],
        status: issue.status || 'Open',
        priority: issue.priority || 'Medium',
        updatedAt: issue.updatedAt || this.now(),
        url: issue.url || '',
        metadata: {
          assignee: issue.assignee || 'Unassigned',
          labels: issue.labels || []
        }
      });
      stats.updateDocument(issueId, buildIssueTermMap(issue));

      if (Array.isArray(issue.linkedEdges)) {
        for (const edge of issue.linkedEdges) {
          if (graph.getNode(edge.from) && graph.getNode(edge.to)) {
            graph.addEdge(edge);
          }
        }
      }
    } else if (kind === 'page') {
      const page = await this.workspace.getPage(id);
      if (!page) return { updated: false, reason: 'Page not found' };
      updatedNode = graph.upsertNode({
        id: page.id,
        type: 'page',
        spaceOrProject: page.spaceKey || 'DOCS',
        title: page.title,
        body: page.body || '',
        status: page.status || 'Current',
        priority: 'Medium',
        updatedAt: page.updatedAt || this.now(),
        url: page.url || '',
        metadata: {
          owner: page.owner || 'Unknown',
          version: page.version || 1
        }
      });
      stats.updateDocument(page.id, buildPageTermMap(page));
    } else {
      throw new Error(`Unsupported entity kind: ${kind}`);
    }

    await this.writeShards([
      { key: `node:${updatedNode.id}`, value: updatedNode },
      { key: `edges:out:${updatedNode.id}`, value: graph.getOutgoing(updatedNode.id) },
      { key: `edges:in:${updatedNode.id}`, value: graph.getIncoming(updatedNode.id) },
      { key: 'stats:df', value: stats.toJSON() }
    ]);

    return { updated: true, id: updatedNode.id, kind };
  }

  async ensureHydrated(graph) {
    if (graph.nodes.size === 0) {
      await this.syncWorkspace();
      return this.loadGraphAndStats();
    }
    return null;
  }

  async detectSpecDrift({ issueKey, pageId = null }) {
    let { graph, stats } = await this.loadGraphAndStats();
    const reloaded = await this.ensureHydrated(graph);
    if (reloaded) ({ graph, stats } = reloaded);

    const neighborhood = graph.getIssueNeighborhood(issueKey);
    if (!neighborhood.issue) {
      return { found: false, issueKey, reports: [], maxDriftScore: 0, severity: 'UNCHECKED' };
    }

    const target = /^\d+$/.test(pageId) ? `conf-${pageId}` : pageId;
    const candidatePages = target
      ? neighborhood.pages.filter((p) => p.id === target)
      : neighborhood.pages;

    const reports = candidatePages
      .map((page) => evaluateDrift(neighborhood.issue, page, stats))
      .sort((a, b) => b.score - a.score);

    const maxDriftScore = reports.length > 0 ? reports[0].score : 0;
    const severity = reports.length > 0 ? reports[0].severity : 'UNCHECKED';

    if (reports.length > 0) {
      const cacheEntries = reports.map((r) => ({
        key: `drift:${issueKey}:${r.pageId}`,
        value: { ...r, evaluatedAt: this.now() }
      }));
      await this.writeShards(cacheEntries);
    }

    return {
      found: true,
      issueKey,
      reports,
      maxDriftScore,
      severity
    };
  }

  async scoreBlastRadius({ issueKey, maxDepth = 4 }) {
    let { graph, stats } = await this.loadGraphAndStats();
    const reloaded = await this.ensureHydrated(graph);
    if (reloaded) ({ graph, stats } = reloaded);

    const driftByIssue = new Map();
    for (const node of graph.nodes.values()) {
      if (node.type !== 'issue') continue;
      const nb = graph.getIssueNeighborhood(node.id);
      if (nb.pages.length > 0) {
        const worst = Math.max(...nb.pages.map((p) => evaluateDrift(node, p, stats).score));
        driftByIssue.set(node.id, worst);
      }
    }

    return computeBlastRadius(graph, issueKey, {
      maxDepth,
      maxNodes: 60,
      driftByIssue
    });
  }

  async analyzeIssue(issueKey, { maxDepth = 4, pageId = null } = {}) {
    let { graph } = await this.loadGraphAndStats();
    const reloaded = await this.ensureHydrated(graph);
    if (reloaded) ({ graph } = reloaded);

    const neighborhood = graph.getIssueNeighborhood(issueKey);
    if (!neighborhood.issue) {
      return {
        found: false,
        issueKey,
        error: `Issue ${issueKey} was not found in the context graph.`
      };
    }

    const [driftResult, blastRadius] = await Promise.all([
      this.detectSpecDrift({ issueKey, pageId }),
      this.scoreBlastRadius({ issueKey, maxDepth })
    ]);

    const stagedPatches = [];
    for (const report of driftResult.reports) {
      const patch = await this.storage.get(`patch:${issueKey}:${report.pageId}`);
      if (patch && patch.summary === report.suggestedPatch) stagedPatches.push(patch);
    }

    return {
      found: true,
      issue: neighborhood.issue,
      linkedPages: neighborhood.pages,
      pullRequests: neighborhood.pullRequests,
      upstreamBlockers: neighborhood.blockers,
      directBlocking: neighborhood.blocking,
      drift: {
        maxScore: driftResult.maxDriftScore,
        severity: driftResult.severity,
        reports: driftResult.reports
      },
      blastRadius,
      stagedPatches,
      warnings: [...(this.workspace.warnings || [])],
      analyzedAt: this.now()
    };
  }

  async proposeDocPatch({ issueKey, pageId, applyComment = false, expectedSummary }) {
    if (!pageId) return { staged: false, reason: 'Choose a linked page first.' };
    const drift = await this.detectSpecDrift({ issueKey, pageId });
    if (!drift.found || drift.reports.length === 0) {
      return {
        staged: false,
        reason: `No linked drift report found for ${issueKey} and page ${pageId}.`
      };
    }

    const report = drift.reports[0];
    pageId = report.pageId;
    const patchSummary = report.suggestedPatch;
    if (!patchSummary) return { staged: false, reason: 'No specific change to propose.' };
    if (expectedSummary !== undefined && expectedSummary !== patchSummary) {
      return { staged: false, reason: 'The evidence changed. Refresh the report and review the new draft.' };
    }
    if (applyComment) {
      if (!this.workspace.addPageNote) return { staged: false, reason: 'This workspace is read-only.' };
      await this.workspace.addPageNote(pageId, patchSummary);
    }

    const patchRecord = {
      id: `patch:${issueKey}:${pageId}`,
      issueKey,
      pageId,
      pageTitle: report.pageTitle,
      driftScore: report.score,
      severity: report.severity,
      summary: patchSummary,
      missingIdentifiers: report.missingIdentifiers,
      numericConflicts: report.numericConflicts,
      status: applyComment ? 'APPLIED_COMMENT' : 'STAGED',
      createdAt: this.now()
    };

    await this.storage.set(patchRecord.id, patchRecord);

    return {
      staged: true,
      patch: patchRecord
    };
  }

  async listOverview() {
    let { graph } = await this.loadGraphAndStats();
    const reloaded = await this.ensureHydrated(graph);
    if (reloaded) ({ graph } = reloaded);

    const issues = [];
    for (const node of graph.nodes.values()) {
      if (node.type === 'issue') issues.push(node);
    }

    const summaries = [];
    for (const issue of issues) {
      const [drift, blast] = await Promise.all([
        this.detectSpecDrift({ issueKey: issue.id }),
        this.scoreBlastRadius({ issueKey: issue.id })
      ]);
      summaries.push({
        issueKey: issue.id,
        title: issue.title,
        project: issue.spaceOrProject,
        status: issue.status,
        priority: issue.priority,
        driftScore: drift.maxDriftScore,
        driftSeverity: drift.severity,
        blastScore: blast.score,
        blastSeverity: blast.severity,
        impactedCount: blast.impactedCount,
        combinedRisk: Math.round(0.55 * drift.maxDriftScore + 0.45 * blast.score)
      });
    }

    summaries.sort((a, b) => b.combinedRisk - a.combinedRisk);

    return {
      totals: {
        nodes: graph.nodes.size,
        issues: issues.length,
        pages: Array.from(graph.nodes.values()).filter((n) => n.type === 'page').length,
        pullRequests: Array.from(graph.nodes.values()).filter((n) => n.type === 'pr').length
      },
      issues: summaries
    };
  }
}
