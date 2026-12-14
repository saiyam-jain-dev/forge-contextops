import test from 'node:test';
import assert from 'node:assert/strict';
import { ContextGraph } from '../src/core/contextGraph.js';
import { computeBlastRadius } from '../src/core/blastRadius.js';

test('computeBlastRadius handles multi-hop cross-project paths and cycles safely', () => {
  const graph = new ContextGraph();
  graph.upsertNode({ id: 'PLAT-1', type: 'issue', spaceOrProject: 'PLAT', title: 'Root', status: 'In Progress', priority: 'Highest' });
  graph.upsertNode({ id: 'CORE-1', type: 'issue', spaceOrProject: 'CORE', title: 'Core blocker', status: 'Blocked', priority: 'High' });
  graph.upsertNode({ id: 'BILL-1', type: 'issue', spaceOrProject: 'BILL', title: 'Billing blocker', status: 'To Do', priority: 'High' });
  graph.upsertNode({ id: 'OPS-1', type: 'issue', spaceOrProject: 'OPS', title: 'Ops rollout', status: 'To Do', priority: 'Medium' });

  graph.addEdge({ from: 'PLAT-1', to: 'CORE-1', type: 'BLOCKS' });
  graph.addEdge({ from: 'CORE-1', to: 'BILL-1', type: 'BLOCKS' });
  graph.addEdge({ from: 'BILL-1', to: 'OPS-1', type: 'BLOCKS' });
  // Cycle back to PLAT-1 and CORE-1
  graph.addEdge({ from: 'OPS-1', to: 'PLAT-1', type: 'BLOCKS' });
  graph.addEdge({ from: 'BILL-1', to: 'CORE-1', type: 'BLOCKS' });

  const result = computeBlastRadius(graph, 'PLAT-1', { maxDepth: 4 });
  assert.equal(result.impactedCount, 3);
  assert.equal(result.crossProjectCount, 3);
  assert.equal(result.maxDepthReached, 3);
  assert.ok(result.score > 40);
  assert.equal(result.criticalPath[0], 'PLAT-1');
});

test('computeBlastRadius enforces maxDepth and maxNodes bounds', () => {
  const graph = new ContextGraph();
  graph.upsertNode({ id: 'A-0', type: 'issue', spaceOrProject: 'A', title: 'Root', status: 'Open', priority: 'High' });
  for (let i = 1; i <= 12; i++) {
    graph.upsertNode({ id: `A-${i}`, type: 'issue', spaceOrProject: 'A', title: `Node ${i}`, status: 'Open', priority: 'Medium' });
    graph.addEdge({ from: `A-${i - 1}`, to: `A-${i}`, type: 'BLOCKS' });
  }

  const depthCapped = computeBlastRadius(graph, 'A-0', { maxDepth: 2, maxNodes: 50 });
  assert.equal(depthCapped.maxDepthReached, 2);
  assert.equal(depthCapped.impactedCount, 2);

  const nodeCapped = computeBlastRadius(graph, 'A-0', { maxDepth: 6, maxNodes: 5 });
  assert.equal(nodeCapped.impactedCount, 5);
  assert.equal(nodeCapped.truncated, true);
});
