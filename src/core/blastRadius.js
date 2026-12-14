const PRIORITY_WEIGHT = {
  Highest: 1.5,
  High: 1.25,
  Medium: 1.0,
  Low: 0.75,
  Lowest: 0.5
};

const TRAVERSABLE_EDGE_TYPES = new Set(['BLOCKS', 'IMPLEMENTS', 'SPECIFIES']);

function isDoneStatus(status = '') {
  const s = status.toLowerCase();
  return s === 'done' || s === 'closed' || s === 'merged' || s === 'resolved';
}

/**
 * Bounded topological BFS scoring downstream blocker blast radius from a root issue.
 */
export function computeBlastRadius(graph, rootId, {
  maxDepth = 4,
  maxNodes = 60,
  driftByIssue = new Map()
} = {}) {
  const root = graph.getNode(rootId);
  if (!root) {
    return {
      rootId,
      score: 0,
      severity: 'LOW',
      impactedCount: 0,
      crossProjectCount: 0,
      maxDepthReached: 0,
      truncated: false,
      criticalPath: [rootId],
      impactedNodes: []
    };
  }

  const boundedDepth = Math.max(1, Math.min(6, Number(maxDepth) || 4));
  const boundedNodes = Math.max(5, Math.min(200, Number(maxNodes) || 60));
  const attenuation = 0.65;

  const queue = [{ id: rootId, depth: 0, path: [rootId] }];
  const bestDepth = new Map([[rootId, 0]]);
  const impacted = new Map();
  let truncated = false;
  let maxDepthReached = 0;

  while (queue.length > 0) {
    const current = queue.shift();
    if (current.depth >= boundedDepth) continue;

    const outgoing = graph.getOutgoing(current.id, TRAVERSABLE_EDGE_TYPES);
    for (const edge of outgoing) {
      const nextId = edge.to;
      if (nextId === rootId) continue;

      const nextDepth = current.depth + 1;
      const prevBest = bestDepth.get(nextId);
      if (prevBest !== undefined && prevBest <= nextDepth) {
        continue;
      }

      if (!impacted.has(nextId) && impacted.size >= boundedNodes) {
        truncated = true;
        continue;
      }

      const targetNode = graph.getNode(nextId);
      if (!targetNode) continue;

      bestDepth.set(nextId, nextDepth);
      maxDepthReached = Math.max(maxDepthReached, nextDepth);

      const priorityMult = PRIORITY_WEIGHT[targetNode.priority] || 1.0;
      const openMult = isDoneStatus(targetNode.status) ? 0.35 : 1.0;
      const typeMult = targetNode.type === 'pr' ? 1.15 : (targetNode.type === 'page' ? 0.85 : 1.0);
      const driftScore = driftByIssue.get(nextId) || 0;
      const driftFactor = driftScore / 100;

      const impactWeight =
        (attenuation ** (nextDepth - 1)) *
        priorityMult *
        openMult *
        typeMult *
        (edge.weight || 1.0) *
        (1 + 0.35 * driftFactor);

      const nextPath = [...current.path, nextId];
      const existing = impacted.get(nextId);
      if (!existing || impactWeight > existing.impactWeight) {
        impacted.set(nextId, {
          id: nextId,
          type: targetNode.type,
          title: targetNode.title || targetNode.summary || nextId,
          status: targetNode.status || 'Unknown',
          priority: targetNode.priority || 'Medium',
          spaceOrProject: targetNode.spaceOrProject || '',
          depth: nextDepth,
          viaEdge: edge.type,
          impactWeight: Number(impactWeight.toFixed(3)),
          path: nextPath
        });
      }

      queue.push({ id: nextId, depth: nextDepth, path: nextPath });
    }
  }

  const impactedNodes = Array.from(impacted.values())
    .sort((a, b) => b.impactWeight - a.impactWeight || a.depth - b.depth);

  const totalWeight = impactedNodes.reduce((sum, item) => sum + item.impactWeight, 0);
  const score = impactedNodes.length === 0
    ? 0
    : Math.min(100, Math.round(100 * (1 - Math.exp(-totalWeight / 4.2))));

  const projects = new Set(
    impactedNodes
      .map((n) => n.spaceOrProject)
      .filter((p) => p && p !== root.spaceOrProject)
  );

  let criticalPath = [rootId];
  let bestPathScore = -1;
  for (const node of impactedNodes) {
    const pathScore = node.impactWeight * (1 + 0.15 * node.depth);
    if (pathScore > bestPathScore) {
      bestPathScore = pathScore;
      criticalPath = node.path;
    }
  }

  const severity = score >= 75
    ? 'CRITICAL'
    : score >= 50
      ? 'HIGH'
      : score >= 25
        ? 'MEDIUM'
        : 'LOW';

  return {
    rootId,
    score,
    severity,
    impactedCount: impactedNodes.length,
    crossProjectCount: projects.size,
    maxDepthReached,
    truncated,
    criticalPath,
    impactedNodes
  };
}
