/**
 * src/a2ui/a2uiRefinementChoices.ts
 * Refinement-chip extraction kept outside the renderer component module so React fast refresh
 * can hot-swap A2uiSurfaceRenderer.tsx (component-only file).
 */
import { applyA2uiMessages, createInitialA2uiStoreState, resolveA2uiValue } from './a2uiSurfaceStore.ts';
import type { A2uiAgentToRendererMessage } from './a2uiTypes.ts';

export interface A2uiRefinementChoice {
  readonly id: string;
  readonly label: string;
  readonly prompt: string;
  readonly surfaceId: string;
}

/**
 * Extracts refinement chips from the latest valid A2UI surface so the sheet
 * can pin them directly above the composer dock (Polished Variant A).
 */
export function extractRefinementChoicesFromMessages(
  messages: ReadonlyArray<A2uiAgentToRendererMessage> | undefined
): A2uiRefinementChoice[] {
  if (!Array.isArray(messages) || messages.length === 0) return [];
  const store = applyA2uiMessages(createInitialA2uiStoreState(), messages);
  const surfaceIds = Object.keys(store.surfaces);
  if (surfaceIds.length === 0) return [];

  const surface = store.surfaces[surfaceIds[surfaceIds.length - 1]];
  if (!surface) return [];

  for (const node of Object.values(surface.componentsById)) {
    if (node.component !== 'ChoicePicker') continue;
    const rawOptions = resolveA2uiValue(node.options, surface.dataModel);
    if (!Array.isArray(rawOptions)) continue;
    return rawOptions
      .filter((o): o is Record<string, unknown> => Boolean(o && typeof o === 'object'))
      .map((o, idx) => ({
        id: typeof o.id === 'string' && o.id ? o.id : `chip_${idx}`,
        label: typeof o.label === 'string' ? o.label : '',
        prompt:
          typeof o.prompt === 'string' && o.prompt
            ? o.prompt
            : typeof o.label === 'string'
              ? o.label
              : '',
        surfaceId: surface.surfaceId,
      }))
      .filter((c) => Boolean(c.label));
  }
  return [];
}
