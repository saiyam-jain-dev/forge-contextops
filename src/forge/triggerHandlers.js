/**
 * Enqueues Jira and Confluence update events onto the async indexing queue
 * so interactive resolvers stay well under Forge's 25-second timeout.
 */
export function createTriggerHandler({ queue }) {
  return async function triggerHandler(event) {
    const eventType = event?.eventType || '';
    if (event?.issue?.key) {
      const payload = { kind: 'issue', id: event.issue.key, eventType };
      await queue.push({ body: payload });
      return { enqueued: true, ...payload };
    }
    if (event?.content?.id) {
      const payload = { kind: 'page', id: `conf-${event.content.id}`, eventType };
      await queue.push({ body: payload });
      return { enqueued: true, ...payload };
    }
    return { enqueued: false, reason: 'No issue key or page content id present' };
  };
}

/**
 * Processes queued incremental indexing jobs in Forge's extended async window.
 */
export function createConsumerHandler({ service }) {
  return async function consumerHandler(event) {
    const body = event?.body || event || {};
    if (!body.kind || !body.id) {
      return { processed: false, reason: 'Invalid queue payload' };
    }
    const result = await service.indexEntity({ kind: body.kind, id: body.id });
    return { processed: true, ...result };
  };
}
