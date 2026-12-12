/** Cloudflare Worker entry for Spatial AI HQ realtime (not deployed yet; see README). */
import { handleRealtimeRequest } from './router.js';

export { WorkspaceRoom } from './workspaceRoom.js';

export default {
  /** @param {Request} request @param {Record<string, unknown>} env */
  fetch(request, env) {
    return handleRealtimeRequest(request, env);
  },
};
