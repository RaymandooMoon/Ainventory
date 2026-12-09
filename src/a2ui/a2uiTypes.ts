/**
 * src/a2ui/a2uiTypes.ts
 * ---------------------------------------------------------------------------
 * Wire-compatible TypeScript 7 contracts for Google A2UI 1.0 (`application/a2ui+json`).
 *
 * Implements the v1.0 protocol primitives:
 *   - Envelope versioning (`version: '1.0'`)
 *   - Single-pass `createSurface` (optional inline `components` & `dataModel`)
 *   - Incremental `updateComponents`, JSON Pointer `updateDataModel` (explicit-null deletion), `deleteSurface`
 *   - Bidirectional RPC (`callRendererFunction`, `rendererFunctionResponse`, `callAgentFunction`, `agentFunctionResponse`)
 *   - `@path` dynamic bindings, `@call` function expressions, `@accessibility`, `@metadata`
 */

export const A2UI_PROTOCOL_VERSION = '1.0' as const;
export const A2UI_MIME_TYPE = 'application/a2ui+json' as const;
export const ATELIER_CATALOG_ID =
  'https://ainvtry.com/a2ui/v1_0/catalogs/atelier/catalog.json' as const;

export type A2uiSurfaceTheme = 'app' | 'devhq' | 'admin' | 'site';

export type AtelierComponentType =
  | 'Column'
  | 'Row'
  | 'Card'
  | 'Divider'
  | 'Text'
  | 'Badge'
  | 'Button'
  | 'ChoicePicker'
  | 'TextField'
  | 'AtelierGarmentCard'
  | 'AtelierOutfitCard'
  | 'DuplicateVerdictCard'
  | 'AtelierMetricStrip'
  | 'ChecklistGroup'
  | 'ApprovalActionCard';

export type A2uiPathBinding = {
  readonly '@path': string;
};

export type A2uiFunctionExpression = {
  readonly '@call': string;
  readonly catalogId?: string;
  readonly args?: Readonly<Record<string, unknown>>;
};

export type A2uiDynamicValue<T = unknown> = T | A2uiPathBinding | A2uiFunctionExpression;

export interface A2uiAccessibilityProps {
  readonly label?: A2uiDynamicValue<string>;
  readonly role?: string;
  readonly liveRegion?: 'polite' | 'assertive' | 'off';
}

export interface A2uiActionEvent {
  readonly name: string;
  readonly context?: Readonly<Record<string, unknown>>;
}

export interface A2uiComponentAction {
  readonly event?: A2uiActionEvent;
  readonly functionCall?: A2uiFunctionExpression;
}

export interface A2uiComponentNode {
  readonly id: string;
  readonly component: AtelierComponentType;
  readonly child?: string;
  readonly children?: readonly string[];
  readonly action?: A2uiComponentAction;
  readonly '@accessibility'?: A2uiAccessibilityProps;
  readonly '@metadata'?: Readonly<Record<string, unknown>>;
  readonly [prop: string]: unknown;
}

export interface A2uiCreateSurfaceMessage {
  readonly version: typeof A2UI_PROTOCOL_VERSION;
  readonly createSurface: {
    readonly surfaceId: string;
    readonly catalogId: string;
    readonly sendDataModel?: boolean;
    readonly components?: readonly A2uiComponentNode[];
    readonly dataModel?: Readonly<Record<string, unknown>>;
    readonly '@metadata'?: Readonly<Record<string, unknown>>;
  };
}

export interface A2uiUpdateComponentsMessage {
  readonly version: typeof A2UI_PROTOCOL_VERSION;
  readonly updateComponents: {
    readonly surfaceId: string;
    readonly components: readonly A2uiComponentNode[];
  };
}

export interface A2uiUpdateDataModelMessage {
  readonly version: typeof A2UI_PROTOCOL_VERSION;
  readonly updateDataModel: {
    readonly surfaceId: string;
    readonly path: string;
    readonly value: unknown;
  };
}

export interface A2uiDeleteSurfaceMessage {
  readonly version: typeof A2UI_PROTOCOL_VERSION;
  readonly deleteSurface: {
    readonly surfaceId: string;
  };
}

export interface A2uiCallRendererFunctionMessage {
  readonly version: typeof A2UI_PROTOCOL_VERSION;
  readonly callRendererFunction: {
    readonly surfaceId: string;
    readonly functionCallId: string;
    readonly callFunction: A2uiFunctionExpression;
  };
}

export interface A2uiAgentFunctionResponseMessage {
  readonly version: typeof A2UI_PROTOCOL_VERSION;
  readonly agentFunctionResponse: {
    readonly surfaceId: string;
    readonly functionCallId: string;
    readonly result?: unknown;
    readonly error?: A2uiSafeError;
  };
}

export type A2uiAgentToRendererMessage =
  | A2uiCreateSurfaceMessage
  | A2uiUpdateComponentsMessage
  | A2uiUpdateDataModelMessage
  | A2uiDeleteSurfaceMessage
  | A2uiCallRendererFunctionMessage
  | A2uiAgentFunctionResponseMessage;

export interface A2uiUserActionMessage {
  readonly version: typeof A2UI_PROTOCOL_VERSION;
  readonly action: {
    readonly name: string;
    readonly surfaceId: string;
    readonly sourceComponentId: string;
    readonly timestamp: string;
    readonly context: Readonly<Record<string, unknown>>;
  };
}

export interface A2uiCallAgentFunctionMessage {
  readonly version: typeof A2UI_PROTOCOL_VERSION;
  readonly callAgentFunction: {
    readonly surfaceId: string;
    readonly functionCallId: string;
    readonly callFunction: A2uiFunctionExpression;
    readonly userActivated: boolean;
  };
}

export interface A2uiRendererFunctionResponseMessage {
  readonly version: typeof A2UI_PROTOCOL_VERSION;
  readonly rendererFunctionResponse: {
    readonly surfaceId: string;
    readonly functionCallId: string;
    readonly result?: unknown;
    readonly error?: A2uiSafeError;
  };
}

export interface A2uiSafeError {
  readonly code:
    | 'INVALID_ENVELOPE'
    | 'UNSUPPORTED_VERSION'
    | 'UNAPPROVED_CATALOG'
    | 'UNAPPROVED_COMPONENT'
    | 'INVALID_COMPONENT_GRAPH'
    | 'INVALID_POINTER'
    | 'CALLER_FORBIDDEN'
    | 'USER_ACTIVATION_REQUIRED'
    | 'UNSAFE_URL'
    | 'VALIDATION_FAILED'
    | 'RUNTIME_ERROR';
  readonly message: string;
  readonly surfaceId?: string;
  readonly path?: string;
}

export interface A2uiErrorMessage {
  readonly version: typeof A2UI_PROTOCOL_VERSION;
  readonly error: A2uiSafeError;
}

export type A2uiRendererToAgentMessage =
  | A2uiUserActionMessage
  | A2uiCallAgentFunctionMessage
  | A2uiRendererFunctionResponseMessage
  | A2uiErrorMessage;

export interface A2uiSurfaceState {
  readonly surfaceId: string;
  readonly catalogId: string;
  readonly sendDataModel: boolean;
  readonly rootId: string;
  readonly componentsById: Readonly<Record<string, A2uiComponentNode>>;
  readonly componentOrder: readonly string[];
  readonly dataModel: Readonly<Record<string, unknown>>;
  readonly metadata: Readonly<Record<string, unknown>>;
  readonly updatedAt: number;
}

export interface A2uiStoreState {
  readonly surfaces: Readonly<Record<string, A2uiSurfaceState>>;
  readonly surfaceOrder: readonly string[];
  readonly errors: readonly A2uiSafeError[];
}

export interface A2uiRendererCapabilities {
  readonly '1.0': {
    readonly supportedCatalogIds: readonly string[];
  };
}

export interface AuthorizedGarmentSummary {
  readonly id: number;
  readonly name: string;
  readonly brand?: string;
  readonly category?: string;
  readonly subcategory?: string;
  readonly color_name?: string;
  readonly image_url?: string | null;
  readonly wear_count?: number;
  readonly price?: number;
  readonly rarity?: {
    readonly tier?: string;
    readonly labelKo?: string;
    readonly labelEn?: string;
  };
}
