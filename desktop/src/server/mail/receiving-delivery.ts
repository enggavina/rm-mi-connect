import { z } from 'zod';
import { makeReceivingEmail, receivingSnapshotV2 } from './receiving-template';

const mailbox = z.string().trim().toLowerCase().pipe(z.email());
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
const delivery = recipients.safeExtend({ from: mailbox, portalOrigin: storedOrigin, linkDays: linkDays.optional() });
const job = z.strictObject({ submission_id: z.uuid(), lease: z.uuid(), snapshot: receivingSnapshotV2, delivery });

type Outcome = { state: 'accepted'; providerId: string } | { state: 'retry' | 'failed'; code: string };
type Rpc = (name: string, parameters: Record<string, unknown>) => Promise<unknown>;

/** The production switch and Railway environment must both authorize live mail. */
export function receivingMailConfiguration(env: NodeJS.ProcessEnv) {
  if (env.EM_RECEIVING_MAIL_ENABLED !== 'true' || env.RAILWAY_ENVIRONMENT_NAME !== 'production' || env.NODE_ENV !== 'production') return null;
  try {
    const auth = z.string().trim().min(1).parse(env.EM_RECEIVING_MAIL_API_KEY);
    const from = mailbox.parse(env.EM_RECEIVING_MAIL_FROM);
    const origin = portalOrigin.parse(env.EM_RECEIVING_MAIL_PORTAL_ORIGIN);
    const days = linkDays.parse(Number(env.EM_RECEIVING_PHOTO_LINK_DAYS ?? 7));
    const addresses = z.record(z.string().regex(/^[A-Z][A-Z0-9_-]{1,19}$/), recipients).parse(JSON.parse(env.EM_RECEIVING_MAIL_RECIPIENTS ?? '{}'));
    if (!Object.keys(addresses).length) throw new Error('Missing recipients');
    return { auth, routes: Object.fromEntries(Object.entries(addresses).map(([office, route]) =>
      [office, { ...route, from, portalOrigin: origin, ...(days !== 7 && { linkDays: days }) }])) };
  } catch {
    throw new Error('Configuração de e-mail do Recebimento incompleta ou inválida.');
  }
}

async function deliver(data: z.infer<typeof job>, auth: string, request: typeof fetch): Promise<Outcome> {
  const { snapshot, delivery: route, submission_id: protocol } = data;
  if (snapshot.event_id !== protocol) return { state: 'failed', code: 'event_mismatch' };
  const message = makeReceivingEmail(snapshot, route.portalOrigin);
  let response: Response;
  try {
    response = await request('https://api.resend.com/emails', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(20_000),
      headers: { Authorization: `Bearer ${auth}`, 'Content-Type': 'application/json', 'Idempotency-Key': `em-recebimento-v1/${protocol}` },
      body: JSON.stringify({ from: route.from, to: route.to, cc: route.cc, subject: message.subject, text: message.text,
        html: message.html, attachments: [message.attachment] }),
    });
  } catch {
    return { state: 'retry', code: 'transport_unconfirmed' };
  }
  const body = await response.json().catch(() => null);
  if (response.ok) {
    const providerId = z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/).safeParse(body?.id);
    return providerId.success ? { state: 'accepted', providerId: providerId.data } : { state: 'retry', code: 'provider_confirmation_missing' };
  }
  if (response.status === 429 || response.status >= 500 ||
    response.status === 409 && body?.name === 'concurrent_idempotent_requests') {
    return { state: 'retry', code: `provider_http_${response.status}` };
  }
  return { state: 'failed', code: `provider_http_${response.status}` };
}

const leaseIdentity = z.object({ submission_id: z.uuid(), lease: z.uuid() });

export async function processReceivingNotifications(options: NonNullable<ReturnType<typeof receivingMailConfiguration>>,
  rpc: Rpc, request = fetch, limit = 10) {
  const stats = { accepted: 0, retried: 0, failed: 0 };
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
    else stats.failed++;
  }
  return stats;
}
