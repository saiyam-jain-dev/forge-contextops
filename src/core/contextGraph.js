export const EDGE_TYPES = new Set([
  'BLOCKS',
  'RELATES_TO',
  'SPECIFIES',
  'IMPLEMENTS',
  'MENTIONS'
]);

/**
 * Sharded cross-space context graph linking Jira issues, Confluence pages, and pull requests.
 */
export class ContextGraph {
  constructor() {
    this.nodes = new Map();
    this.outgoing = new Map();
    this.incoming = new Map();
  }

  upsertNode(node) {
    if (!node || !node.id) {
      throw new Error('ContextGraph node must have an id');
    }
    const existing = this.nodes.get(node.id) || {};
    const merged = {
      ...existing,
      ...node,
      metadata: {
        ...(existing.metadata || {}),
        ...(node.metadata || {})
      }
    };
    this.nodes.set(node.id, merged);
    if (!this.outgoing.has(node.id)) this.outgoing.set(node.id, []);
    if (!this.incoming.has(node.id)) this.incoming.set(node.id, []);
    return merged;
  }

  addEdge({ from, to, type = 'RELATES_TO', weight = 1.0 }) {
    if (!from || !to) {
      throw new Error('Edge requires both from and to ids');
    }
    if (!EDGE_TYPES.has(type)) {
      throw new Error(`Unsupported edge type: ${type}`);
    }
    if (!this.outgoing.has(from)) this.outgoing.set(from, []);
    if (!this.incoming.has(to)) this.incoming.set(to, []);

    const outList = this.outgoing.get(from);
    const exists = outList.find((e) => e.to === to && e.type === type);
    if (exists) {
      exists.weight = weight;
      return exists;
    }
    const edge = { from, to, type, weight };
    outList.push(edge);
    this.incoming.get(to).push(edge);
    return edge;
  }

  getNode(id) {
    return this.nodes.get(id) || null;
  }

  getOutgoing(id, allowedTypes = null) {
    const list = this.outgoing.get(id) || [];
    if (!allowedTypes) return list.slice();
    return list.filter((e) => allowedTypes.has(e.type));
  }

  getIncoming(id, allowedTypes = null) {
    const list = this.incoming.get(id) || [];
    if (!allowedTypes) return list.slice();
    return list.filter((e) => allowedTypes.has(e.type));
  }

  /**
   * Collect linked Confluence pages and pull requests directly connected to an issue.
   */
  getIssueNeighborhood(issueKey) {
    const issue = this.getNode(issueKey);
    const pages = [];
    const pullRequests = [];
    const blockers = [];
    const blocking = [];

    const seenPages = new Set();
    const seenPrs = new Set();

    for (const edge of this.getIncoming(issueKey)) {
      const src = this.getNode(edge.from);
      if (!src) continue;
      if (src.type === 'page' && !seenPages.has(src.id)) {
        seenPages.add(src.id);
        pages.push(src);
      } else if (src.type === 'pr' && !seenPrs.has(src.id)) {
        seenPrs.add(src.id);
        pullRequests.push(src);
      } else if (src.type === 'issue' && edge.type === 'BLOCKS') {
        blockers.push(src);
      }
    }

    for (const edge of this.getOutgoing(issueKey)) {
      const dst = this.getNode(edge.to);
      if (!dst) continue;
      if (dst.type === 'page' && !seenPages.has(dst.id)) {
        seenPages.add(dst.id);
        pages.push(dst);
      } else if (dst.type === 'pr' && !seenPrs.has(dst.id)) {
        seenPrs.add(dst.id);
        pullRequests.push(dst);
      } else if (dst.type === 'issue' && edge.type === 'BLOCKS') {
        blocking.push(dst);
      }
    }

    return { issue, pages, pullRequests, blockers, blocking };
  }

  /**
   * Export sharded key-value records sized for Forge KVS (each shard well under 240 KiB).
   */
  toStorageShards() {
    const entries = [];
    const nodeIds = Array.from(this.nodes.keys()).sort();
    entries.push({ key: 'graph:index', value: { nodeIds, updatedAt: new Date().toISOString() } });

    for (const id of nodeIds) {
      entries.push({ key: `node:${id}`, value: this.nodes.get(id) });
      entries.push({ key: `edges:out:${id}`, value: this.outgoing.get(id) || [] });
      entries.push({ key: `edges:in:${id}`, value: this.incoming.get(id) || [] });
    }
    return entries;
  }

  static async loadFromStorage(storage) {
    const graph = new ContextGraph();
    const index = await storage.get('graph:index');
    if (!index || !Array.isArray(index.nodeIds)) {
      return graph;
    }

    for (const id of index.nodeIds) {
      const [node, outEdges, inEdges] = await Promise.all([
        storage.get(`node:${id}`),
        storage.get(`edges:out:${id}`),
        storage.get(`edges:in:${id}`)
      ]);
      if (node) graph.nodes.set(id, node);
      graph.outgoing.set(id, Array.isArray(outEdges) ? outEdges : []);
      graph.incoming.set(id, Array.isArray(inEdges) ? inEdges : []);
    }
    return graph;
  }
}
