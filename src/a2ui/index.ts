export {
  A2UI_MIME_TYPE,
  A2UI_PROTOCOL_VERSION,
  ATELIER_CATALOG_ID,
} from './a2uiTypes.ts';
export type {
  A2uiAccessibilityProps,
  A2uiActionEvent,
  A2uiAgentFunctionResponseMessage,
  A2uiAgentToRendererMessage,
  A2uiAgentToRendererMessage as A2uiMessage,
  A2uiCallAgentFunctionMessage,
  A2uiCallRendererFunctionMessage,
  A2uiComponentAction,
  A2uiComponentNode,
  A2uiCreateSurfaceMessage,
  A2uiDeleteSurfaceMessage,
  A2uiDynamicValue,
  A2uiErrorMessage,
  A2uiFunctionExpression,
  A2uiPathBinding,
  A2uiRendererCapabilities,
  A2uiRendererFunctionResponseMessage,
  A2uiRendererToAgentMessage,
  A2uiSafeError,
  A2uiStoreState,
  A2uiSurfaceState,
  A2uiSurfaceTheme,
  A2uiUpdateComponentsMessage,
  A2uiUpdateDataModelMessage,
  A2uiUserActionMessage,
  AtelierComponentType,
  AuthorizedGarmentSummary,
} from './a2uiTypes.ts';

export {
  ALLOWED_STUDIO_SWAP_SLOTS,
  ALLOWED_SWAP_SLOTS,
  ATELIER_APPROVED_CATALOG_IDS,
  ATELIER_COMPONENT_ALLOWLIST,
  ATELIER_FUNCTION_SPECS,
  buildAtelierCatalogPromptDescriptor,
  canInvokeAtelierFunction,
  isSafeA2uiUrl,
  isSafeSwapSlotKey,
} from './a2uiCatalogSpec.ts';
export type { A2uiCallerRole, A2uiFunctionSpec } from './a2uiCatalogSpec.ts';

export {
  getByJsonPointer,
  parseJsonPointer,
  sanitizePlainRecord,
  setByJsonPointerImmutable,
} from './a2uiPointer.ts';

export {
  hydrateAuthorizedGarmentsInDataModel,
  sanitizeA2uiError,
  validateA2uiMessage,
} from './a2uiValidator.ts';
export type { A2uiValidationResult } from './a2uiValidator.ts';

export {
  applyA2uiMessage,
  applyA2uiMessages,
  buildA2uiUserActionMessage,
  createAtelierRendererCapabilities,
  createInitialA2uiStoreState,
  isPathBinding,
  parseA2uiStreamChunk,
  resolveA2uiValue,
} from './a2uiSurfaceStore.ts';
export type { ParsedA2uiStreamResult } from './a2uiSurfaceStore.ts';
