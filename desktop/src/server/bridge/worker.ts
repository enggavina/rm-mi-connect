import { existsSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { Bridge } from './engine';
import { adminClient } from '../config';
import { processReceivingNotifications, receivingMailConfiguration } from '../mail/receiving-delivery';
import { budgetMailConfiguration, processBudgetReleaseNotifications } from '../mail/budget-release';
import { createProjectOverdueTick } from '../planning/project-overdue-worker';

const mailQueues = [
  { event: 'receiving_mail', config: receivingMailConfiguration, process: processReceivingNotifications },
  { event: 'budget_release_mail', config: budgetMailConfiguration, process: processBudgetReleaseNotifications },
];

export async function runWorker() {
  if (existsSync('.env')) process.loadEnvFile('.env');
  const once = process.argv.includes('--once');
  let stopping = false;
  const readyQueues = new Set<string>();
  const tickProjectOverdue = createProjectOverdueTick(async () =>
    adminClient().rpc('rm_process_project_overdue_v1').abortSignal(AbortSignal.timeout(20_000)));
  process.once('SIGTERM', () => { stopping = true; });
  process.once('SIGINT', () => { stopping = true; });
  const interval = Math.max(5000, Number(process.env.SYNC_POLL_INTERVAL_MS) || 15000);
  do {
    if (process.env.EM_PROJECT_OVERDUE_ENABLED === 'true') {
      const ok = await tickProjectOverdue();
      if (!ok && once) process.exitCode = 1;
    }
    for (const queue of mailQueues) {
      try {
        const settings = queue.config(process.env);
        if (!settings) continue;
        const db = adminClient();
        const stats = await queue.process(settings, async (name, params) => {
          const { data, error } = await db.rpc(name, params);
          if (error) throw new Error('Falha ao consultar ou confirmar a fila de notificações.');
          return data;
        });
        if (!readyQueues.has(queue.event)) {
          console.info(JSON.stringify({ event: queue.event + '_ready', provider: 'brevo', workshops: Object.keys(settings.routes) }));
          readyQueues.add(queue.event);
        }
        if (stats.accepted || stats.retried || stats.failed || stats.review) console.info(JSON.stringify({ event: queue.event + '_cycle', ...stats }));
        if (once && (stats.failed || stats.retried || stats.review)) process.exitCode = 1;
      } catch (error) {
        console.error(JSON.stringify({ event: queue.event + '_failure', message: error instanceof Error ? error.message : 'falha' }));
        if (once) process.exitCode = 1;
      }
    }
    if (process.env.EM_RECEIVING_MAIL_ONLY !== 'true') {
      try { const result = await new Bridge().cycle(); console.info(JSON.stringify({ event:'bridge_cycle', ...result })); if (once && (result.outbox.failed || result.inbox.errors.length)) process.exitCode = 1; }
      catch (error) { console.error(JSON.stringify({ event:'bridge_failure', message:error instanceof Error ? error.message : 'falha' })); if (once) process.exitCode = 1; }
    }
    if (!once && !stopping) await new Promise(resolve => setTimeout(resolve, interval));
  } while (!once && !stopping);
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) void runWorker();
