/** Detects stale-deploy chunk/module load failures that a page reload fixes. */
const MODULE_LOAD_ERROR_PATTERN =
  /importing a module script failed|failed to fetch dynamically imported module|error loading dynamically imported module|loading (?:css )?chunk \S+ failed/i;

export function isModuleLoadError(error: Error | null): boolean {
  if (!error) return false;
  const name = String(error.name || '');
  const message = String(error.message || '');
  return name === 'ChunkLoadError' || MODULE_LOAD_ERROR_PATTERN.test(message);
}
