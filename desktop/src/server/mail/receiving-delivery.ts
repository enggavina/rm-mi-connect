import { makeReceivingEmail, RECEIVING_ATTACHMENT_BREVO, receivingSnapshotV2 } from './receiving-template';
import { configuredMail, linkDays, liveMailEnabled, processMailQueue, queueJob, type MailOptions, type NotificationRpc } from './brevo-queue';

/** The production switch and Railway environment must both authorize live mail. */
export function receivingMailConfiguration(env: NodeJS.ProcessEnv) {
  if (!liveMailEnabled(env, 'EM_RECEIVING_MAIL_ENABLED')) return null;
  try {
    return configuredMail(env, 'EM_RECEIVING_MAIL_RECIPIENTS', linkDays.parse(Number(env.EM_RECEIVING_PHOTO_LINK_DAYS ?? 7)));
  } catch {
    throw new Error('Configuração de e-mail do Recebimento incompleta ou inválida.');
  }
}

export function processReceivingNotifications(options: MailOptions, rpc: NotificationRpc, request = fetch, limit = 10) {
  return processMailQueue(options, {
    claim: 'rm_claim_receiving_notification_with_invoice_v1',
    finish: 'rm_finish_receiving_notification_v1',
    tag: 'em-recebimento',
    schema: queueJob.extend({ snapshot: receivingSnapshotV2 }),
    render: (snapshot, origin) => {
      const message = makeReceivingEmail(snapshot, origin);
      return { ...message, attachment: { ...message.attachment, filename: RECEIVING_ATTACHMENT_BREVO } };
    },
  }, rpc, request, limit);
}
