/**
 * server/devHqRouter.js
 * ---------------------------------------------------------------------------
 * Dual-Tier CISA Access & Governance Ledger Router for `ainvtry.com/dev`.
 *
 * Security Invariants (Option B Dual-Tier Disclosure Policy):
 *   - Tier 1 (`public_investor`): Projects ONLY sanitized public governance,
 *     self-created employee characters, weighted quorum rules (`18.0x`), ARO Kudos,
 *     and public verification metrics (`895` tests, `-96%` WebP). Zero private
 *     aliases, zero internal file paths, zero raw KRW balances/unit costs, and
 *     zero Chairman command controls ever leave the server.
 *   - Tier 2 (`chairman`): Unlocked strictly via verified Chairman Google OAuth
 *     session (`raymond@ainvtry.com` / admin) or constant-time SHA-256 pre-hashed
 *     `DEV_HQ_CHAIRMAN_TOKEN` header with distributed rate-limit protection.
 */

import { registerDevHqStateRoutes } from './devHq/stateRoutes.js';
import { registerAinTalkChatRoutes } from './devHq/ainTalkChatRoutes.js';
import { registerAgentBridgeRoutes } from './devHq/agentBridgeRoutes.js';
import { registerDirectiveApprovalRoutes } from './devHq/directiveApprovalRoutes.js';
import { registerDevMonitorRoutes } from './devHq/devMonitorRoutes.js';

export {
  verifyConstantTimeToken,
  evaluateExactTwoThirdsQuorum,
  ensureDevHqTables,
  projectTier1PublicState,
  projectTier1PublicMinutes,
  resolveDevHqAccessTier,
} from './devHq/devHqShared.js';

/**
 * @param {any} router
 * @param {Record<string, any>} [options]
 */
export function registerDevHqRoutes(
  router,
  {
    db = null,
    env = process.env,
    resolveOptionalSessionUser = null,
    fetchImpl = fetch,
  } = {}
) {
  registerDevHqStateRoutes(router, {
    db,
    env,
    fetchImpl,
    resolveOptionalSessionUser,
  });

  // Approval helpers (signed links + email) are used by the chat routes, so register them first.
  const {
    buildAinTalkApprovalUrl,
    sendAinTalkApprovalEmail,
  } = registerDirectiveApprovalRoutes(router, {
    db,
    env,
    fetchImpl,
    resolveOptionalSessionUser,
  });

  const { AIN_TALK_ALLOWED_ROOMS } = registerAinTalkChatRoutes(router, {
    buildAinTalkApprovalUrl,
    db,
    env,
    fetchImpl,
    resolveOptionalSessionUser,
    sendAinTalkApprovalEmail,
  });

  registerAgentBridgeRoutes(router, {
    AIN_TALK_ALLOWED_ROOMS,
    db,
    env,
    fetchImpl,
  });

  registerDevMonitorRoutes(router, {
    db,
    env,
    fetchImpl,
    resolveOptionalSessionUser,
  });
}
