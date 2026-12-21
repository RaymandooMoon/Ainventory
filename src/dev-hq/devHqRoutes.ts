/**
 * Dependency-free `/dev` + `/dev-office` route predicates.
 * Kept separate from `officeSimEngine.ts` so `src/main.jsx` can route without pulling
 * the dev-HQ desk decor catalog into the app's first-load entry chunk.
 */

/** `/dev` now opens the executive suite; the former 16-person office moved to `/dev-office`. */
export function isDevOfficePathname(pathname: string): boolean {
  return /\/dev-office(?:\/|\/index\.html)?$/.test(String(pathname || '').trim());
}

export function isDevHqPathname(pathname: string): boolean {
  const clean = String(pathname || '').trim();
  return (
    clean === '/dev' ||
    clean === '/dev/' ||
    clean === '/dev/index.html' ||
    /\/dev(?:\/|\/index\.html)?$/.test(clean)
  );
}
