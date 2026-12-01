import { z } from 'zod';

export const RECEIVING_EVENT = 'em.recebimento.solicitacao_abertura.criada';
export const RECEIVING_ATTACHMENT = 'em-recebimento-v1.json';
export const RECEIVING_SUBJECT = 'EM | Nova solicitação de abertura de projeto – Recebimento';
const timestamp = z.iso.datetime({ offset: true });
const field = z.string().trim().min(1).max(4000).nullable();
const officeCode = z.string().regex(/^[A-Z][A-Z0-9_-]{1,19}$/);

export const receivingSnapshot = z.strictObject({
  schema_version: z.literal(1),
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
}).refine(value => value.event_id === value.solicitacao.protocolo, 'Identificador de evento divergente.');

const envelopeUrl = z.url({ protocol: /^https$/ });
const emailEvent = receivingSnapshot.safeExtend({ url_solicitacao: envelopeUrl })
  .refine(value => {
    const url = new URL(value.url_solicitacao);
    return !url.username && !url.password && !url.search && !url.hash && url.pathname === `/projetos/${value.solicitacao.projeto_id}`;
  }, 'O endereço não corresponde ao projeto.');

export type ReceivingSnapshot = z.infer<typeof receivingSnapshot>;
export type ReceivingEmailEvent = z.infer<typeof emailEvent>;

/** The mailbox connector verifies the sender and supplies only the decoded attachment. */
export function parseReceivingAttachment(filename: string, text: string, trustedOrigin: string): ReceivingEmailEvent {
  if (filename !== RECEIVING_ATTACHMENT || Buffer.byteLength(text, 'utf8') > 256_000) throw new Error('Anexo EM inválido.');
  const event = emailEvent.parse(JSON.parse(text));
  if (new URL(event.url_solicitacao).origin !== trustedOrigin) throw new Error('Endereço EM não autorizado.');
  return event;
}

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, ch => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]!
));
const localDate = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Sao_Paulo' });

export function makeReceivingEmail(raw: ReceivingSnapshot, portalOrigin: string) {
  const event = emailEvent.parse({ ...raw, url_solicitacao: `${portalOrigin}/projetos/${raw.solicitacao.projeto_id}` });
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
  const text = ['Prezados,', intro, ...rows.map(([key, value]) => `${key}: ${value ?? 'Não informado'}`),
    evidence, `Acessar solicitação no EM: ${event.url_solicitacao}`, footer].join('\n\n');
  const table = rows.map(([key, value]) => `<tr><th scope="row" align="left" style="padding:8px 12px;border-bottom:1px solid #e5e7eb;font-weight:600;color:#38465a">${escapeHtml(key)}</th><td style="padding:8px 12px;border-bottom:1px solid #e5e7eb;overflow-wrap:anywhere">${escapeHtml(value ?? 'Não informado').replace(/\r?\n/g, '<br>')}</td></tr>`).join('');
  const html = `<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
  <body style="margin:0;background:#f4f5f7;color:#142239;font-family:Arial,sans-serif">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:16px">
    <table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px;background:#fff">
    <tr><td style="background:#c72031;color:#fff;padding:16px 20px;font-weight:bold">EM · MI Electric Brasil</td></tr>
    <tr><td style="padding:20px"><h1 style="font-size:22px;margin:0 0 16px">Nova solicitação de abertura de projeto</h1>
    <p>Prezados,</p><p>${intro}</p><table width="100%" cellpadding="0" cellspacing="0" style="font-size:14px;table-layout:fixed">${table}</table>
    <p>${evidence}</p><table role="presentation" cellpadding="0" cellspacing="0"><tr><td bgcolor="#c72031" style="padding:12px 16px">
    <a href="${escapeHtml(event.url_solicitacao)}" style="color:#fff;font-weight:bold;text-decoration:none">Acessar solicitação no EM</a></td></tr></table>
    <p style="font-size:12px;color:#46556b">${footer.replace('\n', '<br>')}</p></td></tr>
    </table></td></tr></table></body></html>`;
  return { subject: RECEIVING_SUBJECT, text, html, attachment: { filename: RECEIVING_ATTACHMENT,
    content: Buffer.from(JSON.stringify(event, null, 2), 'utf8').toString('base64'), content_type: 'application/json' } };
}
