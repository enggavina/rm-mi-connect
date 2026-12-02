import { existsSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { Bridge } from './engine';
import { adminClient } from '../config';
import { processReceivingNotifications, receivingMailConfiguration } from '../mail/receiving-delivery';

export async function runWorker() {
  if (existsSync('.env')) process.loadEnvFile('.env');
  const once = process.argv.includes('--once');
  let stopping = false;
  let mailReady = false;
  process.once('SIGTERM', () => { stopping = true; });
  process.once('SIGINT', () => { stopping = true; });
  const interval = Math.max(5000, Number(process.env.SYNC_POLL_INTERVAL_MS) || 15000);
  do {
    try {
      const settings = receivingMailConfiguration(process.env);
      if (settings) {
        const db = adminClient();
        const stats = await processReceivingNotifications(settings, async (name, params) => {
          const { data, error } = await db.rpc(name, params);
          if (error) throw new Error('Falha na fila de notificações do Recebimento.');
          return data;
        });
        if (!mailReady) {
          console.info(JSON.stringify({ event: 'receiving_mail_ready', provider: 'brevo', workshops: Object.keys(settings.routes) }));
          mailReady = true;
        }
        if (stats.accepted || stats.retried || stats.failed || stats.review) console.info(JSON.stringify({ event: 'receiving_mail_cycle', ...stats }));
        if (once && (stats.failed || stats.retried || stats.review)) process.exitCode = 1;
      }
    } catch (error) {
      console.error(JSON.stringify({ event: 'receiving_mail_failure', message: error instanceof Error ? error.message : 'falha' }));
      if (once) process.exitCode = 1;
    }
    if (process.env.EM_RECEIVING_MAIL_ONLY !== 'true') {
      try { const result = await new Bridge().cycle(); console.info(JSON.stringify({ event:'bridge_cycle', ...result })); if (once && (result.outbox.failed || result.inbox.errors.length)) process.exitCode = 1; }
      catch (error) { console.error(JSON.stringify({ event:'bridge_failure', message:error instanceof Error ? error.message : 'falha' })); if (once) process.exitCode = 1; }
    }
    if (!once && !stopping) await new Promise(resolve => setTimeout(resolve, interval));
  } while (!once && !stopping);
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) void runWorker();
