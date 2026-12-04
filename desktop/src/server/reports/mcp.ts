import { createHash, randomUUID } from 'node:crypto';
import { projectNumberSearch } from '@/shared/project-number';
import { PDFDocument } from '@pdfme/pdf-lib';
import { z } from 'zod';
import { hasWebCapability } from '@/server/web/auth-policy';
import { createFormTemplateData } from '@/server/web/form-template-data';
import { createFormTemplateActions } from '@/server/web/form-template-mutations';
import { mutate, type WebActionResult } from '@/server/web/mutation';
import { readSsoWorkshopContext, ssoWorkshopRead } from '@/server/web/sso-bridge';
import { openSso, sealSso } from '@/server/web/sso-crypto';
import { readStoredWordReportModel, signProjectReport, storeProjectReport, storeWordReportModel } from '@/server/web/project-dossier-storage';
import { reportAuthoringSchema, reportCatalogCommandSchema, reportSourcesSchema } from './authoring';
import { ReportCatalogError, reportCatalogOperation, runReportCatalogCommand } from './catalog';
import { reportDatabase } from './database';
import { formWorkbookFields, maxFormWorkbook, validateFormWorkbook } from './form-template-workbook';
import { mcpHeaders, type readMcpAccess } from './mcp-auth';
import { cellQueueFields, operationalPage, readCellOperationalContext, readProjectOperationalContext } from './operational-context';
import { canIssueProjectReports, getProjectReportReceipt, projectReportJobOperation, reportJobSchema } from './project-report-jobs';
import { getProjectReportModels, getProjectReportSnapshot, getSubmittedReportOccurrences, reportApprovalContext } from './project-report-data';
import { getDossierSources } from './project-dossier-data';
import { ReportSourceLimitError } from './project-sources';
import { stableReportId } from './legacy-report-gallery';
import type { ReportValue } from './definition';
import { boundFormIds, compareWordFormVersion, suggestWordBindings } from './word-mapping-suggestions';
import { wordCoverage } from './word-coverage';

export type ReportWordSession = Awaited<ReturnType<typeof readMcpAccess>>;
type Session = ReportWordSession;
const uuid = z.uuid().transform(value => value.toLowerCase());
const version = z.number().int().positive().max(2147483647);
const revision = z.number().int().min(0).max(2147483647);
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const base64 = z.string().min(4).regex(/^[A-Za-z0-9+/]+={0,2}$/);
const fileName = z.string().min(6).max(140).regex(/^[\p{L}\p{N}][\p{L}\p{N} _().-]*\.docx$/iu)
  .refine(value => !/^(CON|PRN|AUX|NUL|COM[0-9]|LPT[0-9])\./i.test(value));
const name = z.string().regex(/^[\p{L}_][\p{L}\p{N}_]{0,99}$/u).refine(value => !value.startsWith('_') && value !== 'constructor');
const column = z.number().int().min(0).max(11);
const cell = z.object({ row: z.number().int().min(0).max(249), column }).strict();
const from = z.object({
  field: z.string().min(1).max(100),
  cell: cell.optional(),
  column: column.optional(),
  as: z.enum(['text', 'number', 'image']).optional(),
  width_mm: z.number().min(5).max(190).optional(),
  first_line: z.boolean().optional(),
}).strict().refine(value => !(value.cell && value.column !== undefined) && (!value.width_mm || value.as === 'image')
  && (!value.first_line || !value.as || value.as === 'text'));
const mapping = z.record(name, from.nullable());
const spec = z.object({ file: fileName, sha256: digest, original_sha256: digest.optional(),
  fields: z.array(name).min(1).max(160), mapping }).strict()
  .refine(value => new Set(value.fields).size === value.fields.length
    && Object.keys(value.mapping).every(field => value.fields.includes(field)));
const catalogEntry = z.object({ workshop_id: uuid, template_id: uuid, source_version: version, spec });
const draftEntry = catalogEntry.extend({ revision });
const wordEntry = catalogEntry.extend({ version, draft_revision: revision, equipment_types: z.array(uuid) });
const publishedWord = z.object({ template_id: uuid, file: fileName, sha256: digest, source_version: version,
  version, title: z.string(), current_source: z.boolean() });
const project = { project: uuid };
const model = { model: uuid };
const selection = { ...project, ...model, record: uuid.optional() };
const word = { ...project, ...model, version };
export const wordRecordSelection = {
  record: uuid.optional(),
  records: z.array(uuid).min(1).max(120)
    .refine(ids => new Set(ids).size === ids.length, 'Informe cada envio uma vez.')
    .transform(ids => ids.sort()).optional(),
};
const wordSelection = { ...project, ...model, ...wordRecordSelection };
type WordSelection = { project: string; model: string; record?: string; records?: string[] };
const oneSelection = (input: Pick<WordSelection, 'record' | 'records'>) => !(input.record && input.records);
export const wordEquipmentTypes = z.array(uuid).min(1).max(100)
  .refine(ids => new Set(ids).size === ids.length).transform(ids => ids.sort());
const proof = z.string().min(60).max(10000);
const command = z.discriminatedUnion('action', [
  z.object({ action: z.literal('project'), os: z.string().trim().min(1).max(80) }).strict(),
  z.object({ action: z.literal('project_operations'), os: z.string().trim().min(1).max(80), pagina: operationalPage.optional() }).strict(),
  z.object({ action: z.literal('cell_queue'), ...cellQueueFields }).strict(),
  z.object({ action: z.literal('list'), ...project, record: uuid.optional() }).strict(),
  z.object({ action: z.literal('word_readiness'), ...project, ...wordRecordSelection, model: uuid.optional(),
    version: version.optional(), page: z.number().int().min(1).max(1000).optional() }).strict()
    .refine(input => oneSelection(input) && (!(input.version || input.records) || input.model !== undefined)),
  z.object({ action: z.literal('word_suggestions'), ...model, project: uuid.optional(), version: version.optional(),
    revision: revision.optional(), next_form: uuid.optional(), previous_form: uuid.optional() }).strict()
    .refine(input => (input.version === undefined || (input.project && input.revision === undefined))
      && (input.previous_form === undefined || input.next_form !== undefined)),
  z.object({ action: z.literal('occurrences'), ...project }).strict(),
  z.object({ action: z.literal('submitted_occurrences'), ...project }).strict(),
  z.object({ action: z.literal('sources') }).strict(),
  z.object({ action: z.literal('questions'), cellId: uuid, formId: uuid }).strict(),
  z.object({ action: z.literal('em_model'), ...model, version }).strict(),
  z.object({ action: z.literal('em_catalog_write'), command: reportCatalogCommandSchema }).strict(),
  z.object({ action: z.literal('draft'), ...model }).strict(),
  z.object({ action: z.literal('save'), ...model, revision, source_version: version,
    spec, content: base64.optional() }).strict(),
  z.object({ action: z.literal('publish'), ...model, revision, preview: proof,
    types: wordEquipmentTypes }).strict(),
  z.object({ action: z.literal('draft_sources'), ...project, ...model, revision, types: wordEquipmentTypes }).strict(),
  z.object({ action: z.literal('preview'), ...wordSelection, revision, types: wordEquipmentTypes.optional() }).strict().refine(oneSelection),
  z.object({ action: z.literal('generate'), ...wordSelection, version }).strict().refine(oneSelection),
  z.object({ action: z.literal('download_word'), ...word }).strict(),
  z.object({ action: z.literal('download_draft'), ...model, revision }).strict(),
  z.object({ action: z.literal('issue'), ticket: proof, content: base64 }).strict(),
  z.object({ action: z.literal('native_check'), ...selection, allowLegacyGallery: z.boolean() }).strict(),
  z.object({ action: z.literal('native_issue'), ...selection, allowLegacyGallery: z.boolean(), requestId: uuid.optional() }).strict(),
  z.object({ action: z.literal('history'), ...project, record: uuid.optional() }).strict(),
  z.object({ action: z.literal('receipt'), ...project, job: uuid }).strict(),
  z.object({ action: z.literal('dossier'), ...project, job: uuid }).strict(),
  z.object({ action: z.literal('download_pdf'), ...project, job: uuid }).strict(),
  z.object({ action: z.literal('form_validate'), ...formWorkbookFields }).strict(),
  z.object({ action: z.literal('form_import'), ...formWorkbookFields }).strict(),
]);

const maxPdf = 20 * 1024 * 1024;
const maxWord = 12 * 1024 * 1024;
export const reportMcpBodyLimit = Math.ceil(maxPdf / 3) * 4 + 8192;
const sha256 = (value: Uint8Array | string) => createHash('sha256').update(value).digest('hex');

const scope = z.object({ workshop: uuid, subject: uuid, expires: z.number().int() });
const issueTicket = scope.extend({ purpose: z.literal('issue'), project: uuid, model: uuid, version,
  ...wordRecordSelection, id: uuid, digest, origin: z.literal('word-hosted').optional() }).refine(oneSelection);
const previewTicket = scope.extend({ purpose: z.literal('preview'), model: uuid, revision, spec_hash: digest, types: wordEquipmentTypes.optional() });

function readTicket<T extends z.infer<typeof scope>>(session: Session, ticket: string, schema: z.ZodType<T>) {
  let data: T;
  try { data = schema.parse(openSso(ticket, 'reports-mcp')); }
  catch { throw new ReportCatalogError(409, 'Comprovante inválido. Execute novamente a geração ou a prévia.'); }
  if (data.subject !== session.access.sso.subject || data.workshop !== session.context.workshop.id) {
    throw new ReportCatalogError(403, 'O comprovante pertence a outra identidade ou oficina.');
  }
  return data;
}

function managing(session: Session) {
  return session.access.profile.perfil === 'administrador' && hasWebCapability(session.access, 'em.form_templates.manage');
}

function requireManage(session: Session) {
  if (!managing(session)) throw new ReportCatalogError(403, 'Seu perfil não pode gerenciar modelos.');
}

function rpcError(error: { code: string }) {
  switch (error.code) {
    case 'PT404': throw new ReportCatalogError(404, 'Registro indisponível nesta oficina ou nesta OS.');
    case '42501': throw new ReportCatalogError(403, 'Operação indisponível para esta conta ou oficina.');
    case 'PT409': case '23505': throw new ReportCatalogError(409, 'O pedido, a revisão ou as fontes mudaram. Confira os dados novamente.');
    case '22023': throw new ReportCatalogError(400, 'Confira os dados informados.');
    default: throw new ReportCatalogError(503, 'A API de Relatórios está indisponível.');
  }
}

async function catalog(session: Session, action: string, data: object = {}) {
  const context = await readSsoWorkshopContext(session.access.sso);
  if (context.workshop.id !== session.context.workshop.id) throw new ReportCatalogError(403, 'A oficina da sessão foi alterada.');
  const result = await reportDatabase().rpc('rm_sso_report_word_catalog_v1', {
    p_session_hash: session.access.sso.sessionHash, p_context: context, p_action: action, p_data: data,
    p_manage: managing(session), p_forms: hasWebCapability(session.access, 'em.forms.read'),
  });
  if (result.error) rpcError(result.error);
  return result.data as unknown;
}

async function projectByNumber(session: Session, number: string) {
  try {
    return uuid.parse(await catalog(session, 'project', { os: number }));
  } catch (error) {
    const withoutPrefix = projectNumberSearch(number);
    if (!(error instanceof ReportCatalogError) || error.status !== 404 || withoutPrefix === number) throw error;
    return uuid.parse(await catalog(session, 'project', { os: withoutPrefix }));
  }
}

async function readDraft(session: Session, model: string, expected?: number) {
  const draft = draftEntry.nullable().parse(await catalog(session, 'draft', { model }));
  if (expected === undefined) return draft;
  if (!draft || draft.revision !== expected) throw new ReportCatalogError(409, 'O rascunho mudou. Consulte a revisão atual.');
  return draft;
}

async function readWord(session: Session, input: { project: string; model: string; version: number }) {
  return wordEntry.parse(await catalog(session, 'version', { project: input.project, model: input.model, version: input.version }));
}

async function readEmModel(session: Session, model: string, version: number) {
  requireManage(session);
  const definition = reportAuthoringSchema.parse(
    await reportCatalogOperation(session.access.sso, 'version', { id: model, version }, session.context.workshop.code));
  return { definition, version };
}

async function listProjectWord(session: Session, input: { project: string; record?: string }) {
  const models = await getProjectReportModels(session.access, input.project, input.record, session.context.workshop.id);
  const published = z.array(publishedWord).parse(await catalog(session, 'list', { project: input.project }));
  return { models, workshop: session.context.workshop.code,
    word: published.filter(item => !input.record || models.some(model => model.id === item.template_id)) };
}

async function wordSuggestions(session: Session, input: Extract<z.infer<typeof command>, { action: 'word_suggestions' }>) {
  requireManage(session);
  if (!hasWebCapability(session.access, 'em.form_templates.read')) {
    throw new ReportCatalogError(403, 'Sem permissão para ler os modelos de formulário.');
  }
  const item = input.version === undefined ? await readDraft(session, input.model, input.revision)
    : await readWord(session, { project: input.project!, model: input.model, version: input.version });
  if (!item) throw new ReportCatalogError(404, 'Rascunho Word indisponível.');
  const { definition: { bindings } } = await readEmModel(session, input.model, item.source_version);
  const data = createFormTemplateData(session.access.client, session.access.sso.capabilities,
    ssoWorkshopRead(session.access.sso, session.access.client, session.context.workshop.id));
  const ids = boundFormIds(bindings);
  const forms = new Map<string, NonNullable<Awaited<ReturnType<typeof data.getPublishedFormTemplate>>>>();
  for (let index = 0; index < ids.length; index += 6) {
    const batch = await Promise.all(ids.slice(index, index + 6).map(id => data.getPublishedFormTemplate(id)));
    for (const form of batch) if (form) forms.set(form.form.id, form);
  }
  const proposals = suggestWordBindings(item.spec, bindings, new Map([...forms].map(([id, form]) => [id, form.content.questions])));
  let impact;
  if (input.next_form) {
    const published = await data.getPublishedFormTemplate(input.next_form);
    const draft = published ? null : (await data.getFormTemplate(input.next_form))?.draft;
    const next = published ?? draft;
    if (!next) throw new ReportCatalogError(404, 'Nova versão de formulário indisponível nesta oficina.');
    const family = [...forms.values()].filter(form => next.family_id && form.family_id === next.family_id
      && form.form.id !== input.next_form);
    const previousId = input.previous_form ?? draft?.source_form_id ?? (family.length === 1 ? family[0].form.id : undefined);
    if (!previousId || !forms.has(previousId) || previousId === input.next_form) {
      throw new ReportCatalogError(400, 'Informe a versão de origem do formulário vinculada ao modelo Word.');
    }
    const previous = forms.get(previousId)!;
    impact = { formulario_origem: previousId, versao_origem: previous.version, formulario_novo: input.next_form,
      versao_nova: published?.version ?? null, rascunho: !!draft,
      campos: compareWordFormVersion(bindings, item.spec, previousId, previous.content.questions, next.content.questions) };
  }
  const latest = await readSsoWorkshopContext(session.access.sso);
  if (latest.workshop.id !== session.context.workshop.id) throw new ReportCatalogError(403, 'A oficina da sessão foi alterada.');
  return { modelo: input.model, versao_fontes: item.source_version, ...('revision' in item ? { revisao: item.revision } : { versao_word: item.version }),
    formularios_indisponiveis: ids.filter(id => !forms.has(id)), ...proposals, ...(impact ? { impacto_nova_versao: impact } : {}) };
}

function decode(content: string, limit: number) {
  if (content.length > Math.ceil(limit / 3) * 4) throw new ReportCatalogError(413, 'Arquivo excede o limite.');
  const bytes = Buffer.from(content, 'base64');
  if (bytes.length > limit || bytes.toString('base64') !== content) throw new ReportCatalogError(400, 'Arquivo inválido.');
  return bytes;
}

function bytesResponse(content: Uint8Array, type: string) {
  return new Response(new Uint8Array(content), { headers: { ...mcpHeaders, 'Content-Type': type } });
}

const wordMime = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

function requireDraftMutation(result: WebActionResult) {
  if (result.ok) return result.data;
  const status = result.code === '42501' || result.code === 'CORP_FORBIDDEN' ? 403
    : ['23505', '40001', 'PT409'].includes(result.code) ? 409 : 503;
  throw new ReportCatalogError(status, result.error);
}

function entryPath(item: Pick<z.infer<typeof catalogEntry>, 'workshop_id' | 'template_id' | 'spec'>) {
  return `web-reports/word/${item.workshop_id}/${item.template_id}/${item.spec.sha256}.docx`;
}

async function downloadWord(item: z.infer<typeof catalogEntry>) {
  const content = await readStoredWordReportModel(entryPath(item), item.spec.sha256);
  if (!content) throw new ReportCatalogError(404, 'O arquivo Word da versão está indisponível.');
  return bytesResponse(content, wordMime);
}

function ensureMapping(item: z.infer<typeof spec>, source: z.infer<typeof reportAuthoringSchema>) {
  const fields = new Map(source.bindings.map(binding => [binding.field, binding]));
  const tables = new Map(source.definition.layout.schemas.flat().filter(block => block.type === 'table').map(block => [block.name, block]));
  for (const [tag, link] of Object.entries(item.mapping)) {
    if (!link) continue;
    const binding = fields.get(link.field);
    if (!binding) throw new ReportCatalogError(400, `A tag ${tag} aponta para um campo sem vínculo na versão das fontes.`);
    const columnIndex = link.cell?.column ?? link.column;
    if (columnIndex === undefined) continue;
    const table = tables.get(link.field);
    const rowCount = binding.kind === 'measurements' ? binding.formRows?.length ?? binding.checklistRows?.length : undefined;
    if (!Array.isArray(table?.head) || columnIndex >= table.head.length
      || (link.cell && rowCount !== undefined && link.cell.row >= rowCount)) {
      throw new ReportCatalogError(400, `A tag ${tag} aponta para uma linha ou coluna fora da tabela vinculada.`);
    }
  }
}

function wordValues(item: z.infer<typeof spec>, snapshot: Awaited<ReturnType<typeof getProjectReportSnapshot>>) {
  const pending = snapshot.checks.filter(check => check.state === 'blocked')
    .map(({ field, label, message }) => ({ field, label, message }));
  const checks = new Map(snapshot.checks.map(check => [check.field, check]));
  const values: Record<string, ReportValue> = {};
  if (!Object.values(item.mapping).some(Boolean)) {
    pending.push({ field: 'modelo', label: 'Modelo Word', message: 'Vincule ao menos um campo às fontes da OS.' });
  }
  for (const field of item.fields) {
    if (!Object.hasOwn(item.mapping, field)) {
      pending.push({ field, label: field, message: 'Revise o vínculo do campo Word.' });
      continue;
    }
    const link = item.mapping[field];
    if (!link || !checks.has(link.field)) {
      values[field] = null;
      continue;
    }
    const original = snapshot.values[link.field];
    const value = link.cell ? (Array.isArray(original) ? original[link.cell.row]?.[link.cell.column] : null)
      : link.column !== undefined ? (Array.isArray(original) ? original.map(row => [row[link.column!] ?? '']) : null)
      : original;
    if ((link.cell || link.column !== undefined) && !Array.isArray(original)) {
      pending.push({ field, label: field, message: 'Confira a tabela vinculada ao campo Word.' });
    }
    values[field] = value ?? null;
  }
  return { values, pending };
}

function scopeFor(session: Session, ttl: number) {
  return { workshop: session.context.workshop.id, subject: session.access.sso.subject, expires: Date.now() + ttl };
}

async function wordSnapshot(session: Session, input: WordSelection,
  item: z.infer<typeof catalogEntry>, signal: AbortSignal, draft?: { revision: number; types: string[] }) {
  const snapshot = await getProjectReportSnapshot(session.access, input.project, input.model, signal, input.record,
    { allowLegacyGallery: true, expectedWorkshop: session.context.workshop.id, submitted: true, records: input.records,
      draft: draft && { ...draft, version: item.source_version } });
  if (snapshot.workshop !== session.context.workshop.id || snapshot.model.version !== item.source_version) {
    throw new ReportCatalogError(409, 'A versão atribuída às fontes não é a versão usada pelo Word.');
  }
  const data = wordValues(item.spec, snapshot);
  return { ...data, source: snapshot, references: snapshot.references, coverage: wordCoverage(item.spec, snapshot, data.values),
    digest: sha256(JSON.stringify([snapshot.digest, item.spec.sha256, item.spec.mapping, input.records ?? input.record ?? null])) };
}

async function wordReadiness(session: Session, input: Extract<z.infer<typeof command>, { action: 'word_readiness' }>, signal: AbortSignal) {
  const { models, word, workshop } = await listProjectWord(session, input);
  const applicable = input.model ? models.filter(model => model.id === input.model) : models;
  if (input.model && !applicable.length) throw new ReportCatalogError(404, 'Modelo indisponível para esta OS e ocorrência.');
  const page = input.page ?? 1;
  const pageSize = 3;
  const offset = (page - 1) * pageSize;
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(60_000)]);
  const reports = await Promise.all(applicable.slice(offset, offset + pageSize).map(async model => {
    const base = { modelo: model.id, nome: model.title, versao_fontes_atual: model.version };
    const versions = word.filter(item => item.template_id === model.id);
    const candidate = input.version === undefined ? (versions.find(item => item.current_source) ?? versions[0])
      : versions.find(item => item.version === input.version);
    if (!candidate) {
      if (input.version !== undefined) throw new ReportCatalogError(404, 'Versão Word indisponível para esta OS e ocorrência.');
      return { ...base, status: 'sem_word_publicado' };
    }
    const selected = { ...base, versao_word: candidate.version, versao_fontes: candidate.source_version,
      arquivo: candidate.file, sha256: candidate.sha256 };
    if (!candidate.current_source) return { ...selected, status: 'versao_fontes_alterada' };
    try {
      const target = { project: input.project, model: model.id, record: input.record, records: input.records, version: candidate.version };
      const publication = await readWord(session, target);
      const { pending, source, references, coverage } = await wordSnapshot(session, target, publication, deadline);
      if (deadline.aborted) throw new ReportCatalogError(503, 'A conferência demorou demais. Tente filtrar por modelo.');
      const occurrences = new Map<string, { ocorrencia: string; formulario: string; celula: string }>();
      for (const items of Object.values(references)) for (const ref of items) {
        if (ref.kind === 'form') occurrences.set(ref.id, { ocorrencia: ref.id, formulario: ref.formId, celula: ref.cellId });
      }
      const checks = pending.map(check => {
        const rule = source.bindings.find(binding => binding.field === check.field);
        const origin = source.checks.find(item => item.field === check.field && item.state === 'blocked');
        const missing = origin ? source.missingInputs[check.field] : undefined;
        const details = rule && { tipo: rule.kind, ...('cellId' in rule ? { celula: rule.cellId } : {}),
          ...('formId' in rule ? { formulario: rule.formId } : {}), ...('questionId' in rule ? { pergunta: rule.questionId } : {}),
          ...('key' in rule ? { campo_os: rule.key } : {}), ...('destinationCellId' in rule ? { destino: rule.destinationCellId } : {}),
          ...('title' in rule ? { titulo: rule.title } : {}), ...('stage' in rule ? { etapa: rule.stage } : {}),
          ...('beforeStage' in rule ? { antes: rule.beforeStage, depois: rule.afterStage } : {}),
          ...('selectedOnly' in rule ? { selecionadas: rule.selectedOnly } : {}) };
        return { ...check, ...(origin ? { revisar_em: origin.href } : {}),
          ...(origin && details ? { fonte: details } : {}),
          ...(missing ? { total_itens: missing.length, itens: missing.slice(0, 30) } : {}) };
      });
      const resolved = { ...selected, ocorrencias: [...occurrences.values()], cobertura: coverage, fontes_formularios: source.formSources };
      if (checks.length) return { ...resolved, status: 'pendente', pendencias: checks };
      const available = await readStoredWordReportModel(entryPath(publication), publication.spec.sha256);
      return { ...resolved, status: available ? 'pronto' : 'word_indisponivel',
        disponibilidade: available ? 'catálogo EM' : 'arquivo ausente ou divergente no catálogo' };
    } catch (error) {
      if (error instanceof ReportSourceLimitError) {
        return { ...selected, status: 'pendente', motivo: 'As fontes excedem o limite do relatório. Restrinja as fotos ou os blocos.' };
      }
      if (!(error instanceof ReportCatalogError) || error.status === 403) throw error;
      return { ...selected, status: error.status >= 500 ? 'conferencia_indisponivel' : 'pendente', motivo: error.message };
    }
  }));
  const latest = await readSsoWorkshopContext(session.access.sso);
  if (latest.workshop.id !== session.context.workshop.id) throw new ReportCatalogError(403, 'A oficina da sessão foi alterada.');
  return { projeto: input.project, oficina: workshop, ocorrencia_solicitada: input.record ?? null,
    pode_enviar_pdf: canIssueProjectReports(session.access), total: applicable.length, pagina: page,
    proxima_pagina: offset + reports.length < applicable.length ? page + 1 : null, relatorios: reports };
}

async function issuePdf(session: Session, input: { ticket: string; content: string }, signal: AbortSignal) {
  if (!canIssueProjectReports(session.access)) throw new ReportCatalogError(403, 'Seu perfil não pode emitir relatórios.');
  const ticket = readTicket(session, input.ticket, issueTicket);
  const pdf = decode(input.content, maxPdf);
  if (pdf.subarray(0, 5).toString('ascii') !== '%PDF-') throw new ReportCatalogError(400, 'Envie o PDF gerado pelo Word.');
  const data = { ...ticket, word_version: ticket.version, sha256: sha256(pdf), bytes: pdf.length };
  const query = async (finish: boolean, sources?: unknown) => {
    const context = await readSsoWorkshopContext(session.access.sso);
    if (context.workshop.id !== session.context.workshop.id) throw new ReportCatalogError(403, 'A oficina da sessão foi alterada.');
    const result = await reportDatabase().rpc('rm_sso_report_word_issue_v1', {
      p_session_hash: session.access.sso.sessionHash, p_context: reportApprovalContext(session.access, context),
      p_project: ticket.project, p_finish: finish, p_manage: true, p_data: { ...data, sources },
      p_forms: hasWebCapability(session.access, 'em.forms.read'), p_photos: hasWebCapability(session.access, 'em.photos.read'),
    });
    if (result.error) rpcError(result.error);
    return reportJobSchema.nullable().parse(result.data);
  };
  const existing = await query(false);
  if (existing) return { job: existing, dossier: `/projetos/${ticket.project}?tab=relatorios` };
  if (ticket.expires <= Date.now()) throw new ReportCatalogError(409, 'Prazo de envio vencido. Gere novamente com as fontes atuais.');
  try {
    const pdfDocument = await PDFDocument.load(pdf);
    if (!pdfDocument.getPageCount() || pdfDocument.getPageCount() > 250) throw new Error();
  } catch { throw new ReportCatalogError(400, 'PDF inválido ou fora do limite de páginas.'); }
  const item = await readWord(session, ticket);
  const snapshot = await wordSnapshot(session, ticket, item, signal);
  if (snapshot.digest !== ticket.digest || snapshot.pending.length) {
    throw new ReportCatalogError(409, 'As fontes da OS mudaram ou têm pendências. Gere novamente.');
  }
  await storeProjectReport(ticket.project, ticket.id, pdf);
  return { job: await query(true, snapshot.references), dossier: `/projetos/${ticket.project}?tab=relatorios` };
}

async function nativeReport(session: Session,
  input: Extract<z.infer<typeof command>, { action: 'native_check' | 'native_issue' }>, signal: AbortSignal) {
  if (input.action === 'native_issue' && !canIssueProjectReports(session.access)) {
    throw new ReportCatalogError(403, 'Seu perfil não pode emitir relatórios.');
  }
  const workshop = session.context.workshop.id;
  const snapshot = await getProjectReportSnapshot(session.access, input.project, input.model, signal, input.record,
    { allowLegacyGallery: input.allowLegacyGallery, expectedWorkshop: workshop, submitted: true });
  const result = { model: snapshot.model, checks: snapshot.checks, legacyPhotos: snapshot.legacyPhotos ?? null,
    dossier: `/projetos/${input.project}?tab=relatorios` };
  if (input.action === 'native_check' || snapshot.checks.some(entry => entry.state === 'blocked')) return { ...result, job: null };
  const requested = input.requestId ?? stableReportId(['mcp-native-report', workshop, session.access.sso.subject,
    input.project, input.model, input.record ?? '', snapshot.digest]);
  const identity = { modelId: input.model, requestId: requested, digest: snapshot.digest };
  const existing = await projectReportJobOperation(session.access, input.project, 'find', identity, workshop);
  const job = reportJobSchema.parse(existing ?? await projectReportJobOperation(session.access, input.project, 'enqueue', {
    ...identity, version: snapshot.model.version, sources: snapshot.references, values: snapshot.values,
  }, workshop));
  if (job.status === 'failed' && job.error !== 'render') {
    const retried = await projectReportJobOperation(session.access, input.project, 'retry',
      { jobId: job.id, ...(input.record ? { recordId: input.record } : {}) }, workshop);
    return { ...result, job: reportJobSchema.parse(retried) };
  }
  return { ...result, job };
}

export async function reportMcpCommand(session: Session, raw: unknown, signal: AbortSignal, hosted = false) {
  const parsed = command.safeParse(raw);
  if (!parsed.success) throw new ReportCatalogError(400, 'Confira a operação e os dados informados.');
  const input = parsed.data;
  const { access } = session;
  switch (input.action) {
    case 'form_validate': case 'form_import': {
      requireManage(session);
      const bytes = decode(input.content, maxFormWorkbook);
      const id = stableReportId(['form-workbook', session.context.workshop.id, access.sso.subject, input.titulo, sha256(bytes)]);
      const validated = await validateFormWorkbook(bytes, input.titulo, id);
      if (input.action === 'form_validate' || !validated.content) return validated.result;
      const actions = createFormTemplateActions({ actionUser: async () => {
        const context = await readSsoWorkshopContext(access.sso);
        if (context.workshop.id !== session.context.workshop.id) throw new ReportCatalogError(403, 'A oficina da sessão foi alterada.');
        return access;
      }, mutate });
      const created = requireDraftMutation(await actions.createFormTemplate({
        id, submissionId: stableReportId([id, 'create']), kind: 'new', source_form_id: null,
      }));
      const draft = requireDraftMutation(await actions.saveFormTemplate({
        id, submissionId: stableReportId([id, 'save']), expected_updated_at: created.updated_at, content: validated.content,
      }));
      return { ...validated.result, status: 'rascunho', id, oficina: session.context.workshop.code,
        revisao: draft.updated_at, editor: `/modelos-formularios/${id}`, reaproveitado: draft.idempotent_replay };
    }
    case 'project':
      return { project: await projectByNumber(session, input.os), workshop: session.context.workshop.code };
    case 'project_operations':
      return readProjectOperationalContext(session, await projectByNumber(session, input.os), input.pagina);
    case 'cell_queue':
      return readCellOperationalContext(session, input);
    case 'list':
      return listProjectWord(session, input);
    case 'word_readiness':
      return wordReadiness(session, input, signal);
    case 'word_suggestions':
      return wordSuggestions(session, input);
    case 'sources':
      requireManage(session);
      return reportSourcesSchema.parse(await reportCatalogOperation(access.sso, 'sources', {}, session.context.workshop.code));
    case 'occurrences':
      return { occurrences: await catalog(session, 'occurrences', { project: input.project }) };
    case 'submitted_occurrences':
      return { occurrences: await getSubmittedReportOccurrences(access, input.project, session.context.workshop.id) };
    case 'questions':
      requireManage(session);
      return reportCatalogOperation(access.sso, 'questions', { cellId: input.cellId, formId: input.formId }, session.context.workshop.code);
    case 'em_model':
      return readEmModel(session, input.model, input.version);
    case 'em_catalog_write':
      requireManage(session);
      return runReportCatalogCommand(access.sso, input.command, session.context.workshop.code);
    case 'draft':
      return { draft: await readDraft(session, input.model) };
    case 'save': {
      const em = await readEmModel(session, input.model, input.source_version);
      ensureMapping(input.spec, em.definition);
      const path = entryPath({ workshop_id: session.context.workshop.id, template_id: input.model, spec: input.spec });
      if (input.content) await storeWordReportModel(path, decode(input.content, maxWord), input.spec.sha256);
      else if (!await readStoredWordReportModel(path, input.spec.sha256)) throw new ReportCatalogError(404, 'Envie o Word desta versão.');
      return { draft: draftEntry.parse(await catalog(session, 'save', { model: input.model, revision: input.revision,
        source_version: input.source_version, spec: input.spec })) };
    }
    case 'draft_sources':
    case 'preview': {
      const draft = await readDraft(session, input.model, input.revision);
      if (!draft) throw new ReportCatalogError(404, 'Rascunho Word indisponível.');
      const snapshot = await wordSnapshot(session, input, draft, signal, input.types && { revision: input.revision, types: input.types });
      if (input.action === 'draft_sources') {
        return { fontes_formularios: snapshot.source.formSources,
          occurrences: await getSubmittedReportOccurrences(access, input.project, session.context.workshop.id) };
      }
      const preview = snapshot.pending.length ? null : sealSso({ ...scopeFor(session, 60 * 60_000), purpose: 'preview',
        model: input.model, revision: draft.revision, spec_hash: sha256(JSON.stringify(draft.spec)), types: input.types }, 'reports-mcp');
      return { spec: draft.spec, values: snapshot.values, pending: snapshot.pending, preview,
        cobertura: snapshot.coverage, fontes_formularios: snapshot.source.formSources };
    }
    case 'publish': {
      const token = readTicket(session, input.preview, previewTicket);
      const draft = await readDraft(session, input.model, input.revision);
      if (!draft || token.model !== input.model || token.revision !== input.revision || token.expires <= Date.now()
        || token.spec_hash !== sha256(JSON.stringify(draft.spec))
        || (token.types && JSON.stringify(token.types) !== JSON.stringify(input.types))) {
        throw new ReportCatalogError(409, 'Gere uma prévia atualizada do rascunho para os tipos selecionados.');
      }
      return { word: wordEntry.parse(await catalog(session, 'publish', { model: input.model, revision: input.revision,
        types: input.types, spec: draft.spec, ...(token.types ? { assign_after_preview: true } : {}) })) };
    }
    case 'generate': {
      const item = await readWord(session, input);
      const snapshot = await wordSnapshot(session, input, item, signal);
      const ticket = snapshot.pending.length ? null : sealSso({ ...scopeFor(session, 7 * 24 * 60 * 60_000), purpose: 'issue',
        project: input.project, model: input.model, version: input.version, record: input.record, records: input.records,
        id: randomUUID(), digest: snapshot.digest, ...(hosted ? { origin: 'word-hosted' } : {}) }, 'reports-mcp');
      return { spec: item.spec, values: snapshot.values, pending: snapshot.pending, ticket,
        cobertura: snapshot.coverage, fontes_formularios: snapshot.source.formSources };
    }
    case 'download_word':
      return downloadWord(await readWord(session, input));
    case 'download_draft': {
      const draft = await readDraft(session, input.model, input.revision);
      if (!draft) throw new ReportCatalogError(404, 'Rascunho indisponível.');
      return downloadWord(draft);
    }
    case 'issue':
      return issuePdf(session, input, signal);
    case 'native_check':
    case 'native_issue':
      return nativeReport(session, input, signal);
    case 'history':
      return { jobs: z.array(reportJobSchema).parse(await projectReportJobOperation(access, input.project, 'list',
        input.record ? { recordId: input.record } : {}, session.context.workshop.id)) };
    case 'receipt':
      return getProjectReportReceipt(access, input.project, input.job, session.context.workshop.id);
    case 'dossier': {
      const result = await getDossierSources(access, input.project, session.context.workshop.id);
      const source = result.sources.find(item => item.id === input.job && item.source === 'report');
      if (!source) throw new ReportCatalogError(404, 'Esta revisão não está disponível para o dossiê da OS.');
      return { source };
    }
    case 'download_pdf': {
      const job = reportJobSchema.parse(await projectReportJobOperation(access, input.project, 'download',
        { jobId: input.job }, session.context.workshop.id));
      if (job.document_id !== input.job) throw new ReportCatalogError(404, 'PDF indisponível.');
      const signed = await signProjectReport(input.project, input.job);
      if (!signed) throw new ReportCatalogError(503, 'Não foi possível abrir o PDF.');
      return { url: signed, sha256: job.sha256 };
    }
  }
}
