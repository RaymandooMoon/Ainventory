/**
 * One reading of a GitHub Actions run for the dev monitor: the server's summary and the rows on
 * the screen both use it, so the two can never disagree about what counts as failed.
 */

/** Runs that need someone to act. A cancelled run is not one of them: a newer push replaces older runs. */
const FAILED_CONCLUSIONS = new Set(['failure', 'timed_out', 'startup_failure', 'action_required']);

/**
 * @param {{ status?: unknown, conclusion?: unknown } | null | undefined} run
 * @returns {'running' | 'passed' | 'failed' | 'cancelled' | 'skipped' | 'unknown'}
 */
export function classifyWorkflowRun(run) {
  if (String(run?.status ?? '') !== 'completed') return 'running';
  const conclusion = String(run?.conclusion ?? '');
  if (FAILED_CONCLUSIONS.has(conclusion)) return 'failed';
  if (conclusion === 'success') return 'passed';
  if (conclusion === 'cancelled') return 'cancelled';
  if (conclusion === 'skipped') return 'skipped';
  return 'unknown';
}
