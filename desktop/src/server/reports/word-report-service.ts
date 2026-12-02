import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { readHostedWordPdf, signHostedWordOutput, storeHostedWordOutput } from '@/server/web/project-dossier-storage';
import { openSso, sealSso } from '@/server/web/sso-crypto';
import { reportAuthoringSchema, reportCategorySchema } from './authoring';
import { ReportCatalogError } from './catalog';
import { inspectHostedWord, renderHostedWord } from './hosted-word-renderer';
import { reportMcpCommand, type ReportWordSession } from './mcp';
import { canIssueProjectReports } from './project-report-jobs';
import { validateProjectReportWorkshop } from './project-report-data';
import { starterReport } from './starter-templates';

const uuid = z.uuid();
export const wordVersion = z.number().int().positive().max(2147483647);
export const wordRevision = z.number().int().min(0).max(2147483647);
export const wordGenerationReference = z.string().min(80).max(22000);
const hash = z.string().regex(/^[a-f0-9]{64}$/);
export const wordDraftSpec = z.object({
  file: z.string(), sha256: z.string(), fields: z.array(z.string()), mapping: z.record(z.string(), z.unknown()),
}).passthrough();
export const wordDraft = z.object({ revision: wordRevision, source_version: wordVersion, spec: wordDraftSpec });
const renderedInput = z.object({
  spec: wordDraftSpec, values: z.record(z.string(), z.unknown()), pending: z.array(z.unknown()),
  ticket: z.string().nullish(), preview: z.string().nullish(),
});
const artifactScope = z.object({ generation: uuid, project: uuid, workshop: uuid, subject: uuid, expires: z.number().int() });
const downloadScope = artifactScope.extend({ purpose: z.literal('word-download') });
const generationScope = artifactScope.extend({ purpose: z.literal('hosted-generation'), model: uuid,
  number: wordVersion, proof: z.string(), sha256: hash, kind: z.enum(['preview', 'issue']) });
const uploadFields = { nome: z.string().max(140), conteudo_base64: z.string().max(16 * 1024 * 1024) };
export const wordUpload = z.object({ modelo: uuid, versao_fontes: wordVersion, revisao: wordRevision, ...uploadFields }).strict();
export const newWordUpload = z.object({ id: uuid, title: z.string().trim().min(1).max(160), category: reportCategorySchema,
  ...uploadFields }).strict();
const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

async function inspectWordUpload(session: ReportWordSession, input: z.infer<z.ZodObject<typeof uploadFields>>, signal: AbortSignal) {
  if (session.access.profile.perfil !== 'administrador' || !session.access.sso.capabilities.includes('em.form_templates.manage')) {
    throw new ReportCatalogError(403, 'Seu perfil não pode cadastrar modelos.');
  }
  const name = z.string().regex(/^[\p{L}\p{N}][\p{L}\p{N} _().-]*\.docx$/iu).safeParse(input.nome);
  const content = Buffer.from(input.conteudo_base64, 'base64');
  if (!name.success || content.length > 12 * 1024 * 1024 || content.length < 4
    || content.toString('base64') !== input.conteudo_base64 || content.subarray(0, 4).toString('hex') !== '504b0304') {
    throw new ReportCatalogError(400, 'Envie um arquivo .docx válido de até 12 MiB.');
  }
  const fields = await inspectHostedWord(content, signal);
  return { file: name.data, sha256: sha(content), fields, mapping: {} };
}

async function persistWordDraft(session: ReportWordSession, input: z.infer<typeof wordUpload>,
  spec: Awaited<ReturnType<typeof inspectWordUpload>>, signal: AbortSignal) {
  const result = await reportMcpCommand(session, { action: 'save', model: input.modelo, source_version: input.versao_fontes,
    revision: input.revisao, spec, content: input.conteudo_base64 }, signal, true);
  return { status: 'rascunho', ...z.object({ draft: wordDraft }).parse(result) };
}

export async function uploadWordDraft(session: ReportWordSession, input: z.infer<typeof wordUpload>, signal: AbortSignal) {
  return persistWordDraft(session, input, await inspectWordUpload(session, input, signal), signal);
}

export async function createWordDraft(session: ReportWordSession, input: z.infer<typeof newWordUpload>, signal: AbortSignal) {
  const spec = await inspectWordUpload(session, input, signal);
  const initial = starterReport('peritagem');
  const order = initial.layout.schemas[0].find(block => block.name === 'ordem_servico');
  if (!order) throw new Error('Modelo de fontes indisponível.');
  const draft = reportAuthoringSchema.parse({
    definition: { ...initial, conditions: [], layout: { ...initial.layout, schemas: [[order]] } },
    bindings: [{ kind: 'project', field: order.name, key: 'ordem_servico', required: true }],
  });
  const { id, title, category } = input;
  await reportMcpCommand(session, { action: 'em_catalog_write', command: { operation: 'import', formatVersion: 1,
    workshop: session.context.workshop.code, id, title, category, draft } }, signal, true);
  const source = z.object({ version: wordVersion }).parse(await reportMcpCommand(session, { action: 'em_catalog_write',
    command: { operation: 'publish', id, revision: 1 } }, signal, true));
  const result = await persistWordDraft(session, { ...input, modelo: id, versao_fontes: source.version, revisao: 0 }, spec, signal);
  return { ...result, id };
}

function openGeneration(value: string) {
  try { return openSso(wordGenerationReference.parse(value), 'reports-mcp'); }
  catch { throw new ReportCatalogError(404, 'Geração indisponível.'); }
}

function verifyScope(result: z.infer<typeof artifactScope>, session: ReportWordSession, project?: string, useIssueTicket = false) {
  if ((!useIssueTicket && result.expires <= Date.now()) || result.subject !== session.access.sso.subject || result.workshop !== session.context.workshop.id
    || (project !== undefined && result.project !== project)) {
    throw new ReportCatalogError(404, 'Geração indisponível.');
  }
}

function readGeneration(reference: string, session: ReportWordSession, project?: string) {
  const parsed = generationScope.safeParse(openGeneration(reference));
  if (!parsed.success) throw new ReportCatalogError(404, 'Geração indisponível.');
  // The issuance ticket checks the recorded receipt before enforcing its deadline.
  verifyScope(parsed.data, session, project, parsed.data.kind === 'issue');
  return parsed.data;
}

export async function signRenderedWord(session: ReportWordSession, reference: string, type: 'docx' | 'pdf', project?: string, inline = false) {
  const parsed = z.union([downloadScope, generationScope]).safeParse(openGeneration(reference));
  if (!parsed.success) throw new ReportCatalogError(404, 'Geração indisponível.');
  const generation = parsed.data;
  verifyScope(generation, session, project);
  await validateProjectReportWorkshop(session.access, generation.project, generation.workshop);
  const url = await signHostedWordOutput(generation.project, generation.generation, type, inline);
  if (!url) throw new ReportCatalogError(404, 'Arquivo indisponível.');
  return url;
}

export async function generateHostedWord(session: ReportWordSession,
  target: { project: string; model: string; record?: string; records?: string[]; types?: string[] }, number: number, draft: boolean,
  signal: AbortSignal, downloadPath: string) {
  const identifier = draft ? { revision: number } : { version: number };
  const data = renderedInput.parse(await reportMcpCommand(session, { action: draft ? 'preview' : 'generate', ...target, ...identifier }, signal, true));
  if (data.pending.length) return { status: 'pendente' as const, pendencias: data.pending };
  const source = await reportMcpCommand(session, draft ? { action: 'download_draft', model: target.model, ...identifier }
    : { action: 'download_word', project: target.project, model: target.model, ...identifier }, signal, true);
  if (!(source instanceof Response)) throw new ReportCatalogError(404, 'Word indisponível nesta versão.');
  const content = new Uint8Array(await source.arrayBuffer());
  if (sha(content) !== data.spec.sha256) throw new ReportCatalogError(409, 'O Word do catálogo foi alterado.');
  const generated = await renderHostedWord(content, data.spec, data.values, signal);
  const scope = { generation: randomUUID(), project: target.project, workshop: session.context.workshop.id,
    subject: session.access.sso.subject, expires: Date.now() + 55 * 60_000 };
  await validateProjectReportWorkshop(session.access, target.project, scope.workshop);
  await storeHostedWordOutput(target.project, scope.generation, generated);
  const grant = generationScope.parse({ ...scope, purpose: 'hosted-generation', model: target.model, number,
    kind: draft ? 'preview' : 'issue', proof: draft ? data.preview : data.ticket, sha256: sha(generated.pdf) });
  const download = sealSso({ ...scope, purpose: 'word-download' }, 'reports-mcp');
  const link = (format: 'docx' | 'pdf', inline = false) => `${downloadPath}?${new URLSearchParams({
    geracao: download, formato: format, ...(inline ? { visualizar: '1' } : {}),
  })}`;
  return { status: draft ? 'previa' as const : 'gerado' as const, geracao: sealSso(grant, 'reports-mcp'),
    docx: link('docx'), pdf: link('pdf'), previa_pdf: link('pdf', true), sha256: grant.sha256,
    ...(draft ? { revisao: number } : { versao_word: number }) };
}

export async function publishRenderedWord(session: ReportWordSession,
  input: { model: string; revision: number; generation: string; types: string[] }, signal: AbortSignal) {
  const staged = readGeneration(input.generation, session);
  if (staged.kind !== 'preview' || staged.number !== input.revision || staged.model !== input.model) {
    throw new ReportCatalogError(409, 'Gere uma prévia desta revisão.');
  }
  await validateProjectReportWorkshop(session.access, staged.project, staged.workshop);
  return reportMcpCommand(session, { action: 'publish', model: input.model, revision: input.revision,
    preview: staged.proof, types: input.types }, signal, true);
}

export async function issueRenderedWord(session: ReportWordSession, reference: string, signal: AbortSignal, project?: string) {
  if (!canIssueProjectReports(session.access)) throw new ReportCatalogError(403, 'Seu perfil não pode emitir relatórios.');
  const staged = readGeneration(reference, session, project);
  if (staged.kind !== 'issue') throw new ReportCatalogError(409, 'Gere o relatório com o Word publicado.');
  await validateProjectReportWorkshop(session.access, staged.project, staged.workshop);
  const pdf = await readHostedWordPdf(staged.project, staged.generation);
  if (!pdf || sha(pdf) !== staged.sha256) throw new ReportCatalogError(409, 'Gere novamente o documento.');
  const result = z.object({ job: z.object({ id: uuid, revision: wordVersion, status: z.string() }).passthrough(), dossier: z.string() })
    .parse(await reportMcpCommand(session, { action: 'issue', ticket: staged.proof, content: Buffer.from(pdf).toString('base64') }, signal, true));
  return { status: result.job.status, revisao: result.job.revision, documento: result.job.id,
    dossie: result.dossier, pdf: `/api/reports/projects/${staged.project}/jobs/${result.job.id}/pdf` };
}
