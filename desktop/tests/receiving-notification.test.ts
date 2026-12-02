import assert from 'node:assert/strict';
import { test } from 'node:test';
import { processReceivingNotifications, receivingMailConfiguration } from '../src/server/mail/receiving-delivery';
import { makeReceivingEmail, parseReceivingAttachment, RECEIVING_ATTACHMENT, RECEIVING_ATTACHMENT_V2, RECEIVING_EVENT,
  RECEIVING_PHOTO_PATH, RECEIVING_SUBJECT, type ReceivingSnapshot, type ReceivingSnapshotV2 } from '../src/server/mail/receiving-template';
import { openReceivingPhoto } from '../src/server/mail/receiving-photo-link';

const id = (n: number) => '16800000-0000-4000-8000-' + String(n).padStart(12, '0');
const origin = 'https://em.example.invalid';
const event: ReceivingSnapshot = {
  schema_version: 1, event_type: RECEIVING_EVENT, event_id: id(1), ocorrido_em: '2026-12-01T14:02:00Z',
  origem: 'em_android', status: 'aguardando_validacao', oficina: { id: id(2), codigo: 'BMA' },
  solicitacao: { protocolo: id(1), projeto_id: id(3), os: null, chegada_em: '2026-12-01T13:30:00Z',
    nota_fiscal: '00042', solicitante: { id: id(4), nome: 'Operador de homologação' },
    cliente: { id: id(5), nome: 'Cliente de exemplo' },
    equipamento: { id: id(6), descricao: 'Motor de teste <8 kW>', tipo: null, numero_serie: '00-A',
      fabricante: null, modelo: null, placa_motor: null },
    observacoes: 'Verificar bucha.\nConferir desenho.', anexos_pendentes: true },
};
const to = Array.from({ length: 7 }, (_, i) => `para${i + 1}@example.invalid`);
const cc = Array.from({ length: 3 }, (_, i) => `copia${i + 1}@example.invalid`);
const options = { auth: 'test-only', routes: { BMA: { to, cc, from: 'em@example.invalid', portalOrigin: origin } } };
const photoToken = id(18) + '.' + 'a'.repeat(64);
const complete: ReceivingSnapshotV2 = { ...event, schema_version: 2, solicitacao: { ...event.solicitacao, anexos_pendentes: false },
  fotos: [{ titulo: 'Foto frontal <teste>', token: photoToken, expira_em: '2026-12-08T14:02:00Z' }] };
const item = { submission_id: id(1), lease: id(7), snapshot: complete, delivery: options.routes.BMA };

test('HTML, texto e anexo representam a mesma solicitação, com link para o projeto e dados opcionais', () => {
  const email = makeReceivingEmail(event, origin);
  assert.equal(email.subject, RECEIVING_SUBJECT);
  assert.match(email.html, /Motor de teste &lt;8 kW&gt;/);
  assert.match(email.html, /Verificar bucha\.<br>Conferir desenho\./);
  assert.match(email.text, /Nota fiscal: 00042/);
  assert.match(email.text, /OS: Não informado/);
  assert.match(email.html, /As fotos e os documentos podem chegar depois/);
  assert.doesNotMatch(email.html, /undefined|null/);
  const source = Buffer.from(email.attachment.content, 'base64').toString('utf8');
  const data = parseReceivingAttachment(RECEIVING_ATTACHMENT, source, origin);
  assert.deepEqual(data, { ...event, url_solicitacao: `${origin}/projetos/${id(3)}` });
  assert.throws(() => parseReceivingAttachment('arquivo.json', source, origin));
  assert.throws(() => parseReceivingAttachment(RECEIVING_ATTACHMENT, source, 'https://other.example.invalid'));
  assert.throws(() => parseReceivingAttachment(RECEIVING_ATTACHMENT, source.replace(id(3), id(99)), origin));
  assert.throws(() => parseReceivingAttachment(RECEIVING_ATTACHMENT, source.replace('"schema_version": 1', '"schema_version": 2'), origin));
});

test('V2 includes labeled photo links in HTML, text and the versioned attachment', () => {
  const email = makeReceivingEmail(complete, origin);
  const url = origin + RECEIVING_PHOTO_PATH + photoToken;
  assert.equal(email.attachment.filename, RECEIVING_ATTACHMENT_V2);
  assert.match(email.html, /Foto frontal &lt;teste&gt;/);
  assert.ok(email.html.includes(`href="${url}"`));
  assert.ok(email.text.includes(url));
  const raw = Buffer.from(email.attachment.content, 'base64').toString('utf8');
  const parsed = parseReceivingAttachment(RECEIVING_ATTACHMENT_V2, raw, origin);
  assert.equal(parsed.schema_version, 2);
  if (parsed.schema_version === 2) assert.deepEqual(parsed.fotos, [{ titulo: complete.fotos[0].titulo,
    expira_em: complete.fotos[0].expira_em, url }]);
  assert.throws(() => parseReceivingAttachment(RECEIVING_ATTACHMENT_V2, raw.replace(url, 'https://outside.example.invalid' + RECEIVING_PHOTO_PATH + photoToken), origin));
  assert.throws(() => parseReceivingAttachment(RECEIVING_ATTACHMENT, raw, origin));
});

test('public photo route redirects only the exact verified private image', async () => {
  const path = `mobile-oficina/${id(2)}/${id(1)}/${id(19)}.png`;
  const signed = `${origin}/storage/v1/object/sign/rm-documentos/${path}?token=short-storage-credential`;
  const dependencies = { storageOrigin: origin, lookup: async () => path, sign: async () => signed };
  const response = await openReceivingPhoto(photoToken, dependencies);
  assert.equal(response.status, 302);
  assert.equal(response.headers.get('Location'), signed);
  assert.equal(response.headers.get('Referrer-Policy'), 'no-referrer');
  assert.equal(response.headers.get('Cache-Control'), 'private, no-store, max-age=0');
  assert.equal((await openReceivingPhoto('invalid', { ...dependencies, lookup: async () => assert.fail() })).status, 404);
  assert.equal((await openReceivingPhoto(photoToken, { ...dependencies, lookup: async () => null })).status, 404);
  assert.equal((await openReceivingPhoto(photoToken, { ...dependencies, lookup: async () => path.replace('.png', '.pdf'),
    sign: async () => assert.fail() })).status, 404);
  assert.equal((await openReceivingPhoto(photoToken, { ...dependencies,
    sign: async () => signed.replace(origin, 'https://outside.example.invalid') })).status, 404);
  assert.equal((await openReceivingPhoto(photoToken, { ...dependencies,
    sign: async () => signed.replace(id(19), id(20)) })).status, 404);
});

test('gate impede envio real em desenvolvimento, teste e worker desativado', () => {
  const config: NodeJS.ProcessEnv = { EM_RECEIVING_MAIL_ENABLED: 'true', RAILWAY_ENVIRONMENT_NAME: 'production', NODE_ENV: 'production',
    EM_RECEIVING_MAIL_API_KEY: options.auth, EM_RECEIVING_MAIL_FROM: options.routes.BMA.from,
    EM_RECEIVING_MAIL_PORTAL_ORIGIN: origin, EM_RECEIVING_MAIL_RECIPIENTS: JSON.stringify({ BMA: { to, cc } }) };
  assert.deepEqual(receivingMailConfiguration(config), options);
  assert.equal(receivingMailConfiguration({ ...config, RAILWAY_ENVIRONMENT_NAME: 'dev' }), null);
  assert.equal(receivingMailConfiguration({ ...config, NODE_ENV: 'test' }), null);
  assert.equal(receivingMailConfiguration({ ...config, NODE_ENV: 'development' }), null);
  assert.equal(receivingMailConfiguration({ ...config, EM_RECEIVING_MAIL_ENABLED: 'false' }), null);
  assert.throws(() => receivingMailConfiguration({ ...config, EM_RECEIVING_MAIL_RECIPIENTS: '{"BMA":{"to":[],"cc":[]}}' }), /inválida/);
  assert.throws(() => receivingMailConfiguration({ ...config, EM_RECEIVING_PHOTO_LINK_DAYS: '0' }), /inválida/);
});

test('retry temporário conserva corpo, Para, Cc e ID do evento após renovação da reserva', async () => {
  const sends: { key: string | null; body: string }[] = [], outcomes: unknown[] = [];
  const worker = (lease: string) => processReceivingNotifications(options, async (name, input) => {
    if (name === 'rm_claim_receiving_notification_v1') return { ...item, lease };
    outcomes.push(input);
    return true;
  }, async (_request, init) => {
    sends.push({ key: new Headers(init?.headers).get('Idempotency-Key'), body: String(init?.body) });
    return sends.length === 1 ? Response.json({}, { status: 503 }) : Response.json({ id: 'provider-1' });
  }, 1);
  assert.deepEqual(await worker(id(7)), { accepted: 0, retried: 1, failed: 0 });
  assert.deepEqual(await worker(id(8)), { accepted: 1, retried: 0, failed: 0 });
  assert.deepEqual(sends[0], sends[1]);
  assert.equal(sends[0].key, `em-recebimento-v1/${id(1)}`);
  assert.deepEqual(JSON.parse(sends[0].body).to, to);
  assert.deepEqual(JSON.parse(sends[0].body).cc, cc);
  assert.equal(JSON.parse(sends[0].body).attachments[0].filename, RECEIVING_ATTACHMENT_V2);
  assert.deepEqual(outcomes.map(o => (o as { p_outcome: string }).p_outcome), ['retry', 'accepted']);
});

test('um contrato incompleto da versão anterior não aciona o provedor', async () => {
  const stats = await processReceivingNotifications(options, async (name, params) => {
    if (name === 'rm_claim_receiving_notification_v1') return { ...item, snapshot: event };
    assert.equal(params.p_error, 'invalid_event_or_delivery');
    return true;
  }, async () => assert.fail('Rede indisponível para os testes'), 1);
  assert.deepEqual(stats, { accepted: 0, retried: 0, failed: 1 });
});
