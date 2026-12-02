import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BUDGET_RELEASE_ATTACHMENT, BUDGET_RELEASE_EVENT, budgetMailConfiguration, makeBudgetReleaseEmail,
  parseBudgetReleaseAttachment, processBudgetReleaseNotifications, type BudgetReleaseSnapshot } from '../src/server/mail/budget-release';

const id = (suffix: string) => '17300000-0000-4000-8000-' + suffix.padStart(12, '0');
const origin = 'https://em.example.invalid';
const event: BudgetReleaseSnapshot = {
  schema_version: 1,
  event_type: BUDGET_RELEASE_EVENT,
  event_id: id('1'),
  ocorrido_em: '2026-12-01T17:00:00Z',
  origem: 'em_android',
  oficina: { id: id('2'), codigo: 'BMA' },
  projeto: { id: id('3'), os: '2026-11-18255', nome: null, cliente: 'Cliente <teste>', equipamento: 'Motor' },
  liberacao: {
    etapa_id: id('4'), protocolo_mobile: id('5'), celula_origem: { id: id('6'), nome: 'Peritagem' },
    celula_destino: { id: id('7'), nome: 'Orçamentos' }, aprovador: { id: id('8'), nome: 'Responsável' },
    observacoes: 'Primeira linha\nSegunda linha',
  },
};
const recipients = { to: ['orcamentos@example.invalid'], cc: ['planejamento@example.invalid'] };
const env: NodeJS.ProcessEnv = {
  NODE_ENV: 'production', RAILWAY_ENVIRONMENT_NAME: 'production',
  EM_BUDGET_MAIL_ENABLED: 'true', EM_BUDGET_MAIL_RECIPIENTS: JSON.stringify({ BMA: recipients }),
  BREVO_API_KEY: 'test-only', EM_RECEIVING_MAIL_FROM: 'em@example.invalid',
  EM_RECEIVING_MAIL_FROM_NAME: 'EM | MI Electric Brasil', EM_RECEIVING_MAIL_PORTAL_ORIGIN: origin,
};

test('o HTML e o anexo carregam os dados auditáveis e links autorizados para o projeto', () => {
  const mail = makeBudgetReleaseEmail(event, origin);
  assert.equal(mail.subject, 'EM | Liberação de projeto para orçamento – OS 2026-11-18255');
  assert.match(mail.html, /Cliente &lt;teste&gt;/);
  assert.match(mail.html, /Primeira linha<br>Segunda linha/);
  assert.ok(mail.html.includes(origin + '/projetos/' + id('3') + '/qr'));
  assert.match(mail.text, /Etapa de origem: Peritagem/);
  const raw = Buffer.from(mail.attachment.content, 'base64').toString('utf8');
  const parsed = parseBudgetReleaseAttachment(mail.attachment.filename, raw, origin);
  assert.deepEqual(parsed, { ...event, url_projeto: origin + '/projetos/' + id('3'), url_qr: origin + '/projetos/' + id('3') + '/qr' });
  assert.throws(() => parseBudgetReleaseAttachment(BUDGET_RELEASE_ATTACHMENT, raw.replace('/qr', '/documentos'), origin));
  assert.throws(() => parseBudgetReleaseAttachment('em-recebimento-v2.json.txt', raw, origin));
  assert.throws(() => parseBudgetReleaseAttachment(BUDGET_RELEASE_ATTACHMENT, raw, 'https://outside.example.invalid'));
});

test('o worker usa a fila de Orçamentos, o mesmo Brevo e o identificador da decisão', async () => {
  const options = budgetMailConfiguration(env);
  assert.ok(options);
  assert.equal(budgetMailConfiguration({ ...env, EM_BUDGET_MAIL_ENABLED: 'false' }), null);
  assert.equal(budgetMailConfiguration({ ...env, RAILWAY_ENVIRONMENT_NAME: 'staging' }), null);
  assert.throws(() => budgetMailConfiguration({ ...env, EM_BUDGET_MAIL_RECIPIENTS: '{}' }));
  assert.deepEqual(Object.keys(options.routes), ['BMA']);
  const messageId = '<orcamento.123@smtp.example.invalid>';
  const stats = await processBudgetReleaseNotifications(options, async (name, args) => {
    if (name === 'rm_claim_budget_release_notification_v1') {
      assert.deepEqual(args.p_routes, options.routes);
      return { submission_id: event.event_id, lease: id('9'), retry_until: new Date(Date.now() + 120_000).toISOString(),
        snapshot: event, delivery: options.routes.BMA };
    }
    assert.equal(name, 'rm_finish_budget_release_notification_v1');
    assert.deepEqual(args, { p_submission: event.event_id, p_lease: id('9'), p_outcome: 'accepted',
      p_provider_id: messageId, p_error: null });
    return true;
  }, async (url, init) => {
    assert.equal(url, 'https://api.brevo.com/v3/smtp/email');
    assert.equal(new Headers(init?.headers).get('api-key'), options.auth);
    const payload = JSON.parse(String(init?.body));
    assert.deepEqual(payload.to, recipients.to.map(email => ({ email })));
    assert.deepEqual(payload.cc, recipients.cc.map(email => ({ email })));
    assert.equal(payload.headers.IdempotencyKey, event.event_id);
    assert.deepEqual(payload.tags, ['em-liberacao-orcamento']);
    assert.equal(payload.attachment[0].name, BUDGET_RELEASE_ATTACHMENT);
    return Response.json({ messageId }, { status: 201 });
  }, 1);
  assert.deepEqual(stats, { accepted: 1, retried: 0, failed: 0, review: 0 });
});
