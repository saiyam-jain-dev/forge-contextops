import { asUser, route } from '@forge/api';
import { kvs } from '@forge/kvs';
import { createForgeHandlers } from './handlers.js';

export const {
  panelHandler, analyzeHandler, driftHandler, blastHandler, patchHandler
} = createForgeHandlers({ api: { asUser }, route, kvs });
