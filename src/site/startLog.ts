export function debugStartEnabled(search: string): boolean {
  const query = new URLSearchParams(search);
  return query.get('debug') === '1' || query.get('debug3d') === '1';
}

type Layer = 'base' | 'snow';

export function createStartLog(enabled: boolean) {
  const marks: { name: string; ms: number }[] = [];
  const reasons = { base: '', snow: '' };
  const warned = new Set<Layer>();
  return {
    enabled,
    mark(name: string, ms?: number) {
      if (!enabled || marks.some(entry => entry.name === name)) return;
      marks.push({ name, ms: Math.round(ms ?? performance.now()) });
    },
    reason(layer: Layer, reason: string) {
      if (enabled) reasons[layer] = reason;
    },
    fallback(layer: Layer, detail: string) {
      const reason = layer + ' ' + detail;
      if (enabled) reasons[layer] = detail;
      if (warned.has(layer)) return;
      warned.add(layer);
      console.warn('[ainvtry-3d]', reason);
    },
    format() {
      if (!enabled) return '';
      return [
        marks.slice().sort((a, b) => a.ms - b.ms).map(m => m.name + ' ' + m.ms).join(' · '),
        ...Object.entries(reasons).filter(([, reason]) => reason).map(pair => pair.join(' ')),
      ].filter(Boolean).join('\n');
    },
  };
}

export const startLog = createStartLog(typeof location !== 'undefined' && debugStartEnabled(location.search));

if (startLog.enabled) {
  const load = () => {
    const navigation = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
    startLog.mark('load', navigation?.loadEventStart || undefined);
  };
  if (document.readyState === 'complete') load();
  else window.addEventListener('load', load, { once: true });
  requestAnimationFrame(() => requestAnimationFrame(() => {
    startLog.mark('paint', performance.getEntriesByName('first-paint')[0]?.startTime);
  }));
}
