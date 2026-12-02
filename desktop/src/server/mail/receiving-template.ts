import { z } from 'zod';

export const RECEIVING_EVENT = 'em.recebimento.solicitacao_abertura.criada';
export const RECEIVING_ATTACHMENT = 'em-recebimento-v1.json';
export const RECEIVING_ATTACHMENT_V2 = 'em-recebimento-v2.json';
export const RECEIVING_ATTACHMENT_BREVO = 'em-recebimento-v2.json.txt';
export const RECEIVING_SUBJECT = 'EM | Nova solicitação de abertura de projeto – Recebimento';
export const RECEIVING_PHOTO_PATH = '/api/recebimentos/fotos/';
export const RECEIVING_INVOICE_PHOTO_PATH = '/api/recebimentos/nota-fiscal/';
export const receivingPhotoToken = z.string().regex(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}[.][0-9a-f]{64}$/);
const timestamp = z.iso.datetime({ offset: true });
const field = z.string().trim().min(1).max(4000).nullable();
const officeCode = z.string().regex(/^[A-Z][A-Z0-9_-]{1,19}$/);

const commonSnapshot = z.strictObject({
  event_type: z.literal(RECEIVING_EVENT),
  event_id: z.uuid(),
  ocorrido_em: timestamp,
  origem: z.literal('em_android'),
  status: z.literal('aguardando_validacao'),
  oficina: z.strictObject({ id: z.uuid(), codigo: officeCode }),
  solicitacao: z.strictObject({
    protocolo: z.uuid(),
    projeto_id: z.uuid(),
    os: field,
    chegada_em: timestamp.nullable(),
    nota_fiscal: field,
    solicitante: z.strictObject({ id: z.uuid(), nome: field }),
    cliente: z.strictObject({ id: z.uuid(), nome: field }),
    equipamento: z.strictObject({
      id: z.uuid(), descricao: field, tipo: field, numero_serie: field, fabricante: field, modelo: field,
      placa_motor: field,
    }),
    observacoes: field,
    anexos_pendentes: z.boolean(),
  }),
});

const matchProtocol = (value: z.infer<typeof commonSnapshot>) => value.event_id === value.solicitacao.protocolo;
export const receivingSnapshot = commonSnapshot.extend({ schema_version: z.literal(1) })
  .refine(matchProtocol, 'Identificador de evento divergente.');
const photo = z.strictObject({ titulo: z.string().trim().min(1).max(400), expira_em: timestamp });
const internalPhoto = photo.extend({ token: receivingPhotoToken });
const withPhotos = commonSnapshot.extend({
  schema_version: z.literal(2),
  solicitacao: commonSnapshot.shape.solicitacao.extend({ anexos_pendentes: z.literal(false) }),
});
export const receivingSnapshotV2 = withPhotos.extend({
  fotos: z.array(internalPhoto).max(100),
  nota_fiscal_foto: z.strictObject({ token: receivingPhotoToken, expira_em: timestamp }).optional(),
})
  .refine(matchProtocol, 'Identificador de evento divergente.');

// HTTP only supports explicitly trusted loopback for isolated test messages.
// The live worker requires HTTPS configuration.
const envelopeUrl = z.url().refine(value => {
  const url = new URL(value);
  return !url.username && !url.password && !url.search && !url.hash
    && (url.protocol === 'https:' || (url.protocol === 'http:' && url.hostname === '127.0.0.1'));
});
const projectUrlMatches = (value: { url_solicitacao: string; solicitacao: { projeto_id: string } }) =>
  new URL(value.url_solicitacao).pathname === `/projetos/${value.solicitacao.projeto_id}`;
const emailEvent = receivingSnapshot.safeExtend({ url_solicitacao: envelopeUrl })
  .refine(projectUrlMatches, 'O endereço não corresponde ao projeto.');
const emailEventV2 = withPhotos.extend({
  url_solicitacao: envelopeUrl,
  fotos: z.array(photo.extend({ url: envelopeUrl })).max(100),
}).refine(matchProtocol).refine(projectUrlMatches).refine(value => {
  const origin = new URL(value.url_solicitacao).origin;
  return value.fotos.every(f => {
    const link = new URL(f.url);
    return link.origin === origin && link.pathname.startsWith(RECEIVING_PHOTO_PATH)
      && receivingPhotoToken.safeParse(link.pathname.slice(RECEIVING_PHOTO_PATH.length)).success;
  });
}, 'Link de foto inválido.');

export type ReceivingSnapshot = z.infer<typeof receivingSnapshot>;
export type ReceivingSnapshotV2 = z.infer<typeof receivingSnapshotV2>;
export type ReceivingEmailEvent = z.infer<typeof emailEvent> | z.infer<typeof emailEventV2>;

/** The mailbox connector verifies the sender and supplies only the decoded attachment. */
export function parseReceivingAttachment(filename: string, text: string, trustedOrigin: string): ReceivingEmailEvent {
  const isV2 = filename === RECEIVING_ATTACHMENT_V2 || filename === RECEIVING_ATTACHMENT_BREVO;
  if ((filename !== RECEIVING_ATTACHMENT && !isV2)
    || Buffer.byteLength(text, 'utf8') > 256_000) throw new Error('Anexo EM inválido.');
  const event = (isV2 ? emailEventV2 : emailEvent).parse(JSON.parse(text));
  if (new URL(event.url_solicitacao).origin !== trustedOrigin) throw new Error('Endereço EM não autorizado.');
  return event;
}

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, ch => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]!
));
const localDate = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Sao_Paulo' });

export function makeReceivingEmail(raw: ReceivingSnapshot | ReceivingSnapshotV2, portalOrigin: string) {
  const { nota_fiscal_foto: invoice, ...snapshot } = raw.schema_version === 2 ? raw : { ...raw, nota_fiscal_foto: undefined };
  const url_solicitacao = `${portalOrigin}/projetos/${snapshot.solicitacao.projeto_id}`;
  const event = snapshot.schema_version === 2
    ? emailEventV2.parse({ ...snapshot, url_solicitacao, fotos: snapshot.fotos.map(({ titulo, expira_em, token }) =>
      ({ titulo, expira_em, url: portalOrigin + RECEIVING_PHOTO_PATH + token })) })
    : emailEvent.parse({ ...snapshot, url_solicitacao });
  const { solicitacao: request, oficina } = event;
  const rows: [string, string | null][] = [
    ['Protocolo', request.protocolo], ['Oficina', oficina.codigo], ['Situação', 'Aguardando validação'],
    ['Solicitado em', localDate.format(new Date(event.ocorrido_em))], ['Solicitante', request.solicitante.nome],
    ['Cliente', request.cliente.nome], ['Nota fiscal', request.nota_fiscal],
    ['Chegada do equipamento', request.chegada_em ? localDate.format(new Date(request.chegada_em)) : null],
    ['Descrição do equipamento', request.equipamento.descricao], ['Tipo de equipamento', request.equipamento.tipo],
    ['Número de série', request.equipamento.numero_serie], ['Fabricante', request.equipamento.fabricante],
    ['Modelo', request.equipamento.modelo], ['Placa do motor',
      request.equipamento.placa_motor === 'c___placa' ? 'Com placa' : request.equipamento.placa_motor === 's___placa' ? 'Sem placa' : request.equipamento.placa_motor],
    ['OS', request.os],
    ['Observações', request.observacoes],
  ];
  const intro = 'Uma nova solicitação de abertura de projeto foi registrada no EM pelo aplicativo mobile. Confira os dados e dê continuidade ao recebimento.';
  const evidence = request.anexos_pendentes
    ? 'As fotos e os documentos podem chegar depois da solicitação. Consulte a situação no EM.'
    : 'Consulte as fotos e os documentos disponíveis no EM.';
  const footer = 'Sistema EM · MI Electric Brasil\nEsta é uma mensagem automática. Por favor, não responda.';
  const photos = event.schema_version === 2 ? event.fotos : [];
  const invoiceUrl = invoice ? portalOrigin + RECEIVING_INVOICE_PHOTO_PATH + receivingPhotoToken.parse(invoice.token) : '';
  const linkExpiration = (photos[0] ?? invoice)?.expira_em;
  const expiry = linkExpiration ? `Links disponíveis até ${localDate.format(new Date(linkExpiration))} (horário de Brasília).` : '';
  const photoLines = photos.length ? ['Fotos do recebimento', ...photos.map(f => `${f.titulo}: ${f.url}`)] : [];
  const text = ['Prezados,', intro, ...rows.map(([key, value]) => `${key}: ${value ?? 'Não informado'}`),
    evidence, ...(invoiceUrl ? [`Abrir foto da nota fiscal: ${invoiceUrl}`] : []), ...photoLines,
    ...(expiry ? [expiry] : []), `Acessar solicitação no EM: ${event.url_solicitacao}`, footer].join('\n\n');
  const table = rows.map(([key, value]) => `<tr><th scope="row" align="left" style="padding:8px 12px;border-bottom:1px solid #e5e7eb;font-weight:600;color:#38465a">${escapeHtml(key)}</th><td style="padding:8px 12px;border-bottom:1px solid #e5e7eb;overflow-wrap:anywhere">${escapeHtml(value ?? 'Não informado').replace(/\r?\n/g, '<br>')}</td></tr>`).join('');
  const photoHtml = photos.length ? `<h2 style="font-size:18px">Fotos do recebimento</h2><ul>${photos.map(f =>
    `<li style="padding:5px 0"><a style="color:#a51a2a" href="${escapeHtml(f.url)}">${escapeHtml(f.titulo)}</a></li>`).join('')}</ul>` : '';
  const safeInvoiceUrl = escapeHtml(invoiceUrl);
  const invoiceHtml = invoiceUrl ? `<h2 style="font-size:18px">Foto da nota fiscal</h2>
    <img src="${safeInvoiceUrl}" alt="Foto da nota fiscal" width="520" style="display:block;width:100%;max-width:520px;height:auto;border:1px solid #e5e7eb">
    <p><a href="${safeInvoiceUrl}" style="color:#a51a2a">Abrir foto da nota fiscal</a></p>` : '';
  const html = `<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
  <body style="margin:0;background:#f4f5f7;color:#142239;font-family:Arial,sans-serif">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:16px">
    <table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px;background:#fff">
    <tr><td style="background:#c72031;color:#fff;padding:16px 20px;font-weight:bold">EM · MI Electric Brasil</td></tr>
    <tr><td style="padding:20px"><h1 style="font-size:22px;margin:0 0 16px">Nova solicitação de abertura de projeto</h1>
    <p>Prezados,</p><p>${intro}</p><table width="100%" cellpadding="0" cellspacing="0" style="font-size:14px;table-layout:fixed">${table}</table>
    <p>${evidence}</p>${invoiceHtml}${photoHtml}${expiry ? `<p>${escapeHtml(expiry)}</p>` : ''}<table role="presentation" cellpadding="0" cellspacing="0"><tr><td bgcolor="#c72031" style="padding:12px 16px">
    <a href="${escapeHtml(event.url_solicitacao)}" style="color:#fff;font-weight:bold;text-decoration:none">Acessar solicitação no EM</a></td></tr></table>
    <p style="font-size:12px;color:#46556b">${footer.replace('\n', '<br>')}</p></td></tr>
    </table></td></tr></table></body></html>`;
  return { subject: RECEIVING_SUBJECT, text, html, attachment: { filename: event.schema_version === 2 ? RECEIVING_ATTACHMENT_V2 : RECEIVING_ATTACHMENT,
    content: Buffer.from(JSON.stringify(event, null, 2), 'utf8').toString('base64'), content_type: 'application/json' } };
}
