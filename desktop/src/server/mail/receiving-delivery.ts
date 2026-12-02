import { z } from 'zod';
import { makeReceivingEmail, RECEIVING_ATTACHMENT_BREVO, receivingSnapshotV2 } from './receiving-template';

const BREVO_SEND_URL = 'https://api.brevo.com/v3/smtp/email';
const SEND_TIMEOUT_MS = 20_000;
const messageId = z.string().max(254).regex(/^<[A-Za-z0-9._+-]+@[A-Za-z0-9.-]+>$/);
const mailbox = z.string().trim().toLowerCase().pipe(z.email());
const senderName = z.string().trim().min(1).max(100).regex(/^[^\r\n]+$/);
const portalOrigin = z.url({ protocol: /^https$/ }).refine(value => new URL(value).origin === value);
const recipients = z.strictObject({ to: z.array(mailbox).min(1).max(30), cc: z.array(mailbox).max(20) })
  .refine(value => new Set([...value.to, ...value.cc]).size === value.to.length + value.cc.length);
const linkDays = z.number().int().min(1).max(30);
const storedOrigin = z.string().refine(value => {
  try {
    const parsed = new URL(value);
    return parsed.origin === value && (parsed.protocol === 'https:' || (parsed.protocol === 'http:' && parsed.hostname === '127.0.0.1'));
  } catch { return false; }
});
const delivery = recipients.safeExtend({ from: mailbox, fromName: senderName, portalOrigin: storedOrigin, linkDays: linkDays.optional() });
const job = z.strictObject({ submission_id: z.uuid(), lease: z.uuid(), retry_until: z.iso.datetime({ offset: true }),
  snapshot: receivingSnapshotV2, delivery });

type Outcome = { state: 'accepted'; providerId: string } | { state: 'retry' | 'failed' | 'review'; code: string };
type Rpc = (name: string, parameters: Record<string, unknown>) => Promise<unknown>;

/** The production switch and Railway environment must both authorize live mail. */
export function receivingMailConfiguration(env: NodeJS.ProcessEnv) {
  if (env.EM_RECEIVING_MAIL_ENABLED !== 'true' || env.RAILWAY_ENVIRONMENT_NAME !== 'production' || env.NODE_ENV !== 'production') return null;
  try {
    const auth = z.string().trim().min(1).parse(env.BREVO_API_KEY);
    const from = mailbox.parse(env.EM_RECEIVING_MAIL_FROM);
    const fromName = senderName.parse(env.EM_RECEIVING_MAIL_FROM_NAME);
    const origin = portalOrigin.parse(env.EM_RECEIVING_MAIL_PORTAL_ORIGIN);
    const days = linkDays.parse(Number(env.EM_RECEIVING_PHOTO_LINK_DAYS ?? 7));
    const addresses = z.record(z.string().regex(/^[A-Z][A-Z0-9_-]{1,19}$/), recipients).parse(JSON.parse(env.EM_RECEIVING_MAIL_RECIPIENTS ?? '{}'));
    if (!Object.keys(addresses).length) throw new Error('Missing recipients');
    return { auth, routes: Object.fromEntries(Object.entries(addresses).map(([office, route]) =>
      [office, { ...route, from, fromName, portalOrigin: origin, ...(days !== 7 && { linkDays: days }) }])) };
  } catch {
    throw new Error('Configuração de e-mail do Recebimento incompleta ou inválida.');
  }
}

async function deliver(data: z.infer<typeof job>, auth: string, request: typeof fetch): Promise<Outcome> {
  const { snapshot, delivery: route, submission_id: protocol } = data;
  if (snapshot.event_id !== protocol) return { state: 'failed', code: 'event_mismatch' };
  if (Date.now() + SEND_TIMEOUT_MS >= Date.parse(data.retry_until)) {
    return { state: 'review', code: 'delivery_confirmation_expired' };
  }
  const message = makeReceivingEmail(snapshot, route.portalOrigin);
  let response: Response;
  try {
    response = await request(BREVO_SEND_URL, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
      headers: { 'api-key': auth, Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sender: { email: route.from, name: route.fromName },
        to: route.to.map(email => ({ email })),
        ...(route.cc.length && { cc: route.cc.map(email => ({ email })) }),
        subject: message.subject,
        htmlContent: message.html,
        textContent: message.text,
        headers: { IdempotencyKey: protocol },
        tags: ['em-recebimento'],
        attachment: [{ name: RECEIVING_ATTACHMENT_BREVO, content: message.attachment.content }],
      }),
    });
  } catch {
    return { state: 'retry', code: 'transport_unconfirmed' };
  }
  const body = await response.json().catch(() => null);
  if (response.status === 201) {
    const providerId = messageId.safeParse(body?.messageId);
    return providerId.success ? { state: 'accepted', providerId: providerId.data } : { state: 'retry', code: 'provider_confirmation_missing' };
  }
  if (body?.code === 'duplicate_parameter') {
    return { state: 'review', code: 'brevo_duplicate_unconfirmed' };
  }
  if (response.status === 429 || response.status >= 500) {
    return { state: 'retry', code: `provider_http_${response.status}` };
  }
  return { state: 'failed', code: `provider_http_${response.status}` };
}

const leaseIdentity = z.object({ submission_id: z.uuid(), lease: z.uuid() });

export async function processReceivingNotifications(options: NonNullable<ReturnType<typeof receivingMailConfiguration>>,
  rpc: Rpc, request = fetch, limit = 10) {
  const stats = { accepted: 0, retried: 0, failed: 0, review: 0 };
  for (let step = 0; step < limit; step++) {
    const raw = await rpc('rm_claim_receiving_notification_v1', { p_routes: options.routes });
    if (raw === null) break;
    const identity = leaseIdentity.parse(raw);
    const value = job.safeParse(raw);
    const outcome: Outcome = value.success ? await deliver(value.data, options.auth, request)
      : { state: 'failed', code: 'invalid_event_or_delivery' };
    const confirmed = await rpc('rm_finish_receiving_notification_v1', {
      p_submission: identity.submission_id, p_lease: identity.lease, p_outcome: outcome.state,
      p_provider_id: outcome.state === 'accepted' ? outcome.providerId : null,
      p_error: outcome.state === 'accepted' ? null : outcome.code,
    });
    if (confirmed !== true) throw new Error('A reserva da notificação expirou antes da confirmação.');
    if (outcome.state === 'accepted') stats.accepted++;
    else if (outcome.state === 'retry') stats.retried++;
    else if (outcome.state === 'review') stats.review++;
    else stats.failed++;
  }
  return stats;
}
