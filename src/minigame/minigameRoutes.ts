export function isMinigamePathname(pathname: string): boolean {
  const clean = String(pathname || '').trim().toLowerCase();
  return (
    clean === '/minigame' ||
    clean === '/minigame/' ||
    clean === '/minigame/index.html' ||
    /\/minigame(?:\/|\/index\.html)?$/.test(clean)
  );
}
