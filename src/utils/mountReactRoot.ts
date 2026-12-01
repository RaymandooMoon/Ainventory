import type { ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';

const GLOBAL_ROOT_CACHE_KEY = '__AINVTRY_REACT_ROOTS__';

function getRootCache(): WeakMap<Element, Root> {
  const g = globalThis as Record<string, unknown>;
  const existing = g[GLOBAL_ROOT_CACHE_KEY];
  if (existing instanceof WeakMap) {
    return existing as WeakMap<Element, Root>;
  }
  const cache = new WeakMap<Element, Root>();
  g[GLOBAL_ROOT_CACHE_KEY] = cache;
  return cache;
}

/**
 * Safely mounts or re-renders a React 19 root on a DOM container without ever
 * calling `createRoot()` twice on the same element (prevents duplicate-root
 * warnings during module re-evaluation or dev reloads).
 */
export function mountReactRoot(container: Element | null, node: ReactNode): Root | null {
  if (!container) return null;
  const cache = getRootCache();
  let root = cache.get(container);
  if (!root) {
    root = createRoot(container);
    cache.set(container, root);
  }
  root.render(node);
  return root;
}
