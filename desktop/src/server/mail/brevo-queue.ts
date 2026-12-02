import { z } from 'zod';

const SEND_TIMEOUT_MS = 20_000;
const messageId = z.string().max(254).regex(/^<[A-Za-z0-9._+-]+@[A-Za-z0-9.-]+>$/);
const mailbox = z.string().trim().toLowerCase().pipe(z.email());
const senderName = z.string().trim().min(1).max(100).regex(/^[^\r\n]+$/);
const portalOrigin = z.url({ protocol: /^https$/ }).refine(value => new URL(value).origin === value);
const recipients = z.strictObject({ to: z.array(mailbox).min(1).max(30), cc: z.array(mailbox).max(20) })
  .refine(value => new Set([...value.to, ...value.cc]).size === value.to.length + value.cc.length);
const storedOrigin = z.string().refine(value => {
  try {
    const parsed = new URL(value);
    return parsed.origin === value && (parsed.protocol === 'https:' || (parsed.protocol === 'http:' && parsed.hostname === '127.0.0.1'));
  } catch { return false; }
});
export const linkDays = z.number().int().min(1).max(30);
const mailRoute = recipients.safeExtend({ from: mailbox, fromName: senderName, portalOrigin: storedOrigin, linkDays: linkDays.optional() });
export const queueJob = z.strictObject({ submission_id: z.uuid(), lease: z.uuid(),
  retry_until: z.iso.datetime({ offset: true }), delivery: mailRoute });

type Envelope = z.infer<typeof queueJob>;
type Message = { subject: string; html: string; text: string; attachment: { filename: string; content: string } };
type Outcome = { state: 'accepted'; providerId: string } | { state: 'retry' | 'failed' | 'review'; code: string };
export type NotificationRpc = (name: string, parameters: Record<string, unknown>) => Promise<unknown>;
export type MailOptions = { auth: string; routes: Record<string, z.infer<typeof mailRoute>> };

export function liveMailEnabled(env: NodeJS.ProcessEnv, switchName: string) {
  return env[switchName] === 'true' && env.RAILWAY_ENVIRONMENT_NAME === 'production' && env.NODE_ENV === 'production';
}

export function configuredMail(env: NodeJS.ProcessEnv, recipientsName: string, days = 7): MailOptions {
  const auth = z.string().trim().min(1).parse(env.BREVO_API_KEY);
  const from = mailbox.parse(env.EM_RECEIVING_MAIL_FROM);
  const fromName = senderName.parse(env.EM_RECEIVING_MAIL_FROM_NAME);
  const origin = portalOrigin.parse(env.EM_RECEIVING_MAIL_PORTAL_ORIGIN);
  const addresses = z.record(z.string().regex(/^[A-Z][A-Z0-9_-]{1,19}$/), recipients).parse(JSON.parse(env[recipientsName] ?? '{}'));
  if (!Object.keys(addresses).length) throw new Error('Destinatários ausentes.');
  return { auth, routes: Object.fromEntries(Object.entries(addresses).map(([office, route]) =>
    [office, { ...route, from, fromName, portalOrigin: origin, ...(days !== 7 && { linkDays: days }) }])) };
}

async function deliver(data: Envelope, message: Message, tag: string, auth: string, request: typeof fetch): Promise<Outcome> {
  const { delivery: route, submission_id: eventId } = data;
  if (Date.now() + SEND_TIMEOUT_MS >= Date.parse(data.retry_until)) {
    return { state: 'review', code: 'delivery_confirmation_expired' };
  }
  let response: Response;
  try {
    response = await request('https://api.brevo.com/v3/smtp/email', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
      headers: { 'api-key': auth, Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sender: { email: route.from, name: route.fromName },
        to: route.to.map(email => ({ email })),
        ...(route.cc.length && { cc: route.cc.map(email => ({ email })) }),
        subject: message.subject,
        htmlContent: message.html,
        textContent: message.text,
        headers: { IdempotencyKey: eventId },
        tags: [tag],
        attachment: [{ name: message.attachment.filename, content: message.attachment.content }],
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
  if (body?.code === 'duplicate_parameter') return { state: 'review', code: 'brevo_duplicate_unconfirmed' };
  if (response.status === 429 || response.status >= 500) return { state: 'retry', code: 'provider_http_' + response.status };
  return { state: 'failed', code: 'provider_http_' + response.status };
}

const leaseIdentity = queueJob.pick({ submission_id: true, lease: true }).loose();

export async function processMailQueue<S extends { event_id: string }>(options: MailOptions, queue: {
  claim: string; finish: string; tag: string; schema: z.ZodType<Envelope & { snapshot: S }>;
  render: (snapshot: S, origin: string) => Message;
}, rpc: NotificationRpc, request: typeof fetch, limit: number) {
  const stats = { accepted: 0, retried: 0, failed: 0, review: 0 };
  for (let step = 0; step < limit; step++) {
    const raw = await rpc(queue.claim, { p_routes: options.routes });
    if (raw === null) break;
    const identity = leaseIdentity.parse(raw);
    const value = queue.schema.safeParse(raw);
    let outcome: Outcome;
    if (!value.success) outcome = { state: 'failed', code: 'invalid_event_or_delivery' };
    else if (value.data.snapshot.event_id !== identity.submission_id) outcome = { state: 'failed', code: 'event_mismatch' };
    else outcome = await deliver(value.data, queue.render(value.data.snapshot, value.data.delivery.portalOrigin), queue.tag, options.auth, request);
    const confirmed = await rpc(queue.finish, {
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
