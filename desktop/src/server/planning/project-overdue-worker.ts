import { z } from 'zod';

const receiptSchema = z.object({
  state: z.enum(['waiting', 'busy', 'pending', 'completed', 'already_completed']),
  business_day: z.iso.date(),
  updated: z.number().int().min(0).max(200),
  total_updated: z.number().int().nonnegative(),
  next_poll_at: z.iso.datetime({ offset: true }),
}).strict();

type RpcResult = { data: unknown; error: { code?: string } | null };
type Logger = { info(message: string): void; error(message: string): void };
const retryMs = 60_000;

/** Postgres owns the schedule and daily receipt. The loop only polls when needed. */
export function createProjectOverdueTick(run: () => Promise<RpcResult>, now = Date.now, log: Logger = console) {
  let nextPoll = 0;
  return async function tick() {
    if (now() < nextPoll) return true;
    nextPoll = now() + retryMs;
    let code = 'worker_unavailable';
    try {
      const { data, error } = await run();
      if (error) {
        const databaseCode = error.code ?? '';
        code = /^[A-Z0-9_]{1,32}$/.test(databaseCode) ? databaseCode : 'database_unavailable';
        throw new Error('RPC refused');
      }
      code = 'invalid_receipt';
      const result = receiptSchema.parse(data);
      const due = Date.parse(result.next_poll_at);
      if (!Number.isFinite(due) || result.updated > result.total_updated) throw new Error('Invalid receipt');
      nextPoll = Math.max(now() + 1000, due);
      if (result.state === 'pending' || result.state === 'completed') {
        log.info(JSON.stringify({ event: 'project_overdue_cycle', ...result }));
      }
      return true;
    } catch {
      log.error(JSON.stringify({ event: 'project_overdue_failure', code, retry_ms: retryMs }));
      return false;
    }
  };
}
