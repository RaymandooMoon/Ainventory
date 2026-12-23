import { lazy, type ComponentType, type LazyExoticComponent } from 'react';

const CHUNK_LOAD_ERROR_PATTERN =
  /importing a module script failed|failed to fetch dynamically imported module|error loading dynamically imported module|loading (?:css )?chunk \S+ failed/i;

export function isChunkImportFailure(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const err = error as { name?: unknown; message?: unknown };
  const name = String(err.name || '');
  const message = String(err.message || '');
  return name === 'ChunkLoadError' || CHUNK_LOAD_ERROR_PATTERN.test(message);
}

/**
 * Wraps `React.lazy` with a single 350ms retry for transient chunk-fetch failures
 * (e.g., rolling deploys or flaky mobile networks) before propagating to an ErrorBoundary.
 */
export function lazyWithChunkRetry<P extends object = Record<string, unknown>>(
  importer: () => Promise<{ default: ComponentType<P> }>
): LazyExoticComponent<ComponentType<P>> {
  return lazy(async () => {
    try {
      return await importer();
    } catch (firstError) {
      if (!isChunkImportFailure(firstError)) {
        throw firstError;
      }
      await new Promise<void>((resolve) => {
        setTimeout(resolve, 350);
      });
      return importer();
    }
  });
}

/** For optional scene modules, including non-component imports and Safari's generic load errors. */
export async function importSceneChunk<T>(importer: () => Promise<T>): Promise<T> {
  try {
    return await importer();
  } catch {
    await new Promise(resolve => setTimeout(resolve, 1000));
    return importer();
  }
}
