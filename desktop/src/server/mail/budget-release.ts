import { z } from 'zod';
import { configuredMail, liveMailEnabled, processMailQueue, queueJob, type MailOptions, type NotificationRpc } from './brevo-queue';

export const BUDGET_RELEASE_EVENT = 'em.orcamento.projeto_liberado';
export const BUDGET_RELEASE_ATTACHMENT = 'em-orcamento-liberacao-v1.json.txt';

const optionalText = (max: number) => z.string().trim().min(1).max(max).nullable();
const person = z.strictObject({ id: z.uuid(), nome: optionalText(4000) });
const cell = z.strictObject({ id: z.uuid(), nome: z.string().trim().min(1).max(400) });
const snapshotSchema = z.strictObject({
  schema_version: z.literal(1),
  event_type: z.literal(BUDGET_RELEASE_EVENT),
  event_id: z.uuid(),
  ocorrido_em: z.iso.datetime({ offset: true }),
  origem: z.literal('em_android'),
  oficina: z.strictObject({ id: z.uuid(), codigo: z.string().regex(/^[A-Z][A-Z0-9_-]{1,19}$/) }),
  projeto: z.strictObject({ id: z.uuid(), os: optionalText(100), nome: optionalText(4000),
    cliente: optionalText(4000), equipamento: optionalText(4000) }),
  liberacao: z.strictObject({
    etapa_id: z.uuid(), protocolo_mobile: z.uuid(), celula_origem: cell, celula_destino: cell, aprovador: person,
    observacoes: optionalText(10000),
  }),
});
export type BudgetReleaseSnapshot = z.infer<typeof snapshotSchema>;
const attachmentSchema = snapshotSchema.extend({ url_projeto: z.url(), url_qr: z.url() });
const displayDate = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Sao_Paulo' });

function portalLinks(projectId: string, origin: string) {
  const url_projeto = origin + '/projetos/' + projectId;
  return { url_projeto, url_qr: url_projeto + '/qr' };
}

export function parseBudgetReleaseAttachment(filename: string, text: string, origin: string) {
  if (filename !== BUDGET_RELEASE_ATTACHMENT || Buffer.byteLength(text, 'utf8') > 256_000) throw new Error('Anexo EM inválido.');
  const event = attachmentSchema.parse(JSON.parse(text));
  const links = portalLinks(event.projeto.id, origin);
  if (event.url_projeto !== links.url_projeto || event.url_qr !== links.url_qr) throw new Error('Endereço EM não autorizado.');
  return event;
}

const entities: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escape = (value: string) => value.replace(/[&<>"']/g, char => entities[char]);

export function makeBudgetReleaseEmail(snapshot: BudgetReleaseSnapshot, origin: string) {
  const { projeto, oficina, liberacao, ocorrido_em } = snapshot;
  const links = portalLinks(projeto.id, origin);
  const subject = 'EM | Liberação de projeto para orçamento' + (projeto.os ? ' – OS ' + projeto.os.replace(/[\r\n]+/g, ' ') : '');
  const intro = 'O projeto foi liberado para a célula de Orçamentos após a aprovação de etapa no EM.';
  const data: [string, string][] = [
    ['OS', projeto.os ?? 'Sem OS'],
    ['Projeto', projeto.nome ?? projeto.id],
    ['Cliente', projeto.cliente ?? 'Não informado'],
    ['Equipamento', projeto.equipamento ?? 'Não informado'],
    ['Oficina', oficina.codigo],
    ['Etapa de origem', liberacao.celula_origem.nome],
    ['Célula de destino', liberacao.celula_destino.nome],
    ['Aprovador', liberacao.aprovador.nome ?? 'Não informado'],
    ['Data da liberação', displayDate.format(new Date(ocorrido_em))],
    ['Observações', liberacao.observacoes ?? 'Não informado'],
  ];
  const rows = data.map(([label, value]) => '<tr><th scope="row" style="text-align:left;padding:8px;border-bottom:1px solid #e2e8f0">'
    + escape(label) + '</th><td style="padding:8px;border-bottom:1px solid #e2e8f0">' + escape(value).replace(/\r?\n/g, '<br>') + '</td></tr>');
  const html = '<!doctype html><html lang="pt-BR"><meta charset="utf-8"><body style="margin:0;background:#f1f5f9;color:#172435;font-family:Arial,sans-serif">'
    + '<div style="max-width:650px;margin:0 auto;background:#fff;padding:22px">'
    + '<p style="color:#c42132;font-weight:bold">EM · MI Electric Brasil</p><h1 style="font-size:23px">Liberação de projeto para orçamento</h1>'
    + '<p>Prezados,</p><p>' + intro + '</p><table style="width:100%;border-collapse:collapse;font-size:14px">' + rows.join('') + '</table>'
    + '<p style="margin-top:24px"><a href="' + escape(links.url_projeto)
    + '" style="display:inline-block;background:#c42132;color:#fff;padding:12px 16px;text-decoration:none;border-radius:6px">Abrir projeto no EM</a></p>'
    + '<p><a href="' + escape(links.url_qr) + '">Consultar QR do projeto</a></p>'
    + '<p style="font-size:12px;color:#475569">Mensagem automática do Sistema EM.</p></div></body></html>';
  const text = ['Prezados,', '', intro, '', ...data.map(([label, value]) => label + ': ' + value), '',
    'Abrir projeto no EM: ' + links.url_projeto, 'Consultar QR do projeto: ' + links.url_qr].join('\n');
  const attachment = { filename: BUDGET_RELEASE_ATTACHMENT,
    content: Buffer.from(JSON.stringify({ ...snapshot, ...links }, null, 2), 'utf8').toString('base64') };
  return { subject, html, text, attachment };
}

export function budgetMailConfiguration(env: NodeJS.ProcessEnv) {
  if (!liveMailEnabled(env, 'EM_BUDGET_MAIL_ENABLED')) return null;
  try {
    return configuredMail(env, 'EM_BUDGET_MAIL_RECIPIENTS');
  } catch {
    throw new Error('Configuração de e-mail de Orçamentos incompleta ou inválida.');
  }
}

export function processBudgetReleaseNotifications(options: MailOptions, rpc: NotificationRpc, request = fetch, limit = 10) {
  return processMailQueue(options, {
    claim: 'rm_claim_budget_release_notification_v1',
    finish: 'rm_finish_budget_release_notification_v1',
    schema: queueJob.extend({ snapshot: snapshotSchema }),
    render: makeBudgetReleaseEmail,
    tag: 'em-liberacao-orcamento',
  }, rpc, request, limit);
}
