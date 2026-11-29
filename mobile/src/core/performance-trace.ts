type Flow = 'operator_login' | 'operator_screen' | 'enqueue' | 'outbound' | 'media_upload';
type Outcome = 'success' | 'error' | 'skipped';

/** Local Android diagnostics. Callers supply only fixed stage names and operation types. */
export function startPerformanceTrace(flow: Flow, operation?: string) {
  const startedAt = performance.now();
  const elapsedMs: Record<string, number> = {};
  let finished = false;
  return {
    mark(step: string) { elapsedMs[step] = Math.round(performance.now() - startedAt); },
    finish(outcome: Outcome, queueAgeMs?: number) {
      if (finished) return;
      finished = true;
      console.info('EM performance', JSON.stringify({
        flow, operation, outcome, elapsedMs, queueAgeMs, totalMs: Math.round(performance.now() - startedAt),
      }));
    },
  };
}
