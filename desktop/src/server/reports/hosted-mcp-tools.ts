import { createHash, randomUUID } from 'node:crypto';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { getWebUser } from '@/server/web/auth';
import { readSsoWorkshopContext } from '@/server/web/sso-bridge';
import { openSso, sealSso } from '@/server/web/sso-crypto';
import { readHostedWordPdf, signHostedWordOutput, storeHostedWordOutput } from '@/server/web/project-dossier-storage';
import { ReportCatalogError } from './catalog';
import { formExamplePath, formWorkbookFields } from './form-template-workbook';
import { hostedAccess, hostedReportSettings } from './hosted-mcp-auth';
import { inspectHostedWord, renderHostedWord } from './hosted-word-renderer';
import { reportAccess, mcpHeaders } from './mcp-auth';
import { reportMcpCommand } from './mcp';
import { cellQueueFields, operationalPage } from './operational-context';
import { canIssueProjectReports } from './project-report-jobs';
import { projectReportErrorResponse, validateProjectReportWorkshop } from './project-report-data';

type Session = Awaited<ReturnType<typeof hostedAccess>>;
const uuid = z.uuid();
const version = z.number().int().positive().max(2147483647);
const revision = z.number().int().min(0).max(2147483647);
const reference = z.string().min(80).max(4000);
const occurrence = { os: z.string().trim().min(1).max(80), ocorrencia: uuid.optional() };
const selection = { ...occurrence, modelo: uuid };
const draftSpec = z.object({ file: z.string(), sha256: z.string(), fields: z.array(z.string()), mapping: z.record(z.string(), z.unknown()) }).passthrough();
const draftEntry = z.object({ revision, source_version: version, spec: draftSpec });
const renderedInput = z.object({ spec: draftSpec, values: z.record(z.string(), z.unknown()), pending: z.array(z.unknown()),
  ticket: z.string().nullish(), preview: z.string().nullish() });
const generationScope = z.object({ purpose: z.literal('hosted-generation'), generation: uuid, project: uuid, workshop: uuid,
  subject: uuid, model: uuid, number: version, proof: z.string(), sha256: z.string().regex(/^[a-f0-9]{64}$/),
  kind: z.enum(['preview', 'issue']), expires: z.number().int() });
const mapping = z.union([z.object({ tag: z.string().min(1).max(100), dispensar: z.literal(true) }).strict(),
  z.object({ tag: z.string().min(1).max(100), field: z.string().min(1).max(100),
  row: z.number().int().min(0).max(249).optional(), column: z.number().int().min(0).max(11).optional(),
  format: z.enum(['text', 'image', 'number']).optional(), width_mm: z.number().min(5).max(190).optional(),
  first_line: z.boolean().optional() }).strict()]);
export const hostedWordUpload = z.object({ modelo: uuid, versao_fontes: version, revisao: revision,
  nome: z.string().max(140), conteudo_base64: z.string().max(16 * 1024 * 1024) }).strict();
const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

export async function saveHostedWordDraft(session: Session, input: z.infer<typeof hostedWordUpload>, signal: AbortSignal) {
  if (session.access.profile.perfil !== 'administrador' || !session.access.sso.capabilities.includes('em.form_templates.manage')) {
    throw new ReportCatalogError(403, 'Seu perfil não pode cadastrar modelos.');
  }
  const name = z.string().regex(/^[\p{L}\p{N}][\p{L}\p{N} _().-]*\.docx$/iu).parse(input.nome);
  const content = Buffer.from(input.conteudo_base64, 'base64');
  if (content.length > 12 * 1024 * 1024 || content.length < 4 || content.toString('base64') !== input.conteudo_base64
    || content.subarray(0, 4).toString('hex') !== '504b0304') throw new ReportCatalogError(400, 'Envie um arquivo .docx válido de até 12 MiB.');
  const fields = await inspectHostedWord(content, signal);
  const result = await reportMcpCommand(session, { action: 'save', model: input.modelo, source_version: input.versao_fontes,
    revision: input.revisao, spec: { file: name, sha256: sha(content), fields, mapping: {} }, content: input.conteudo_base64 }, signal, true);
  const { draft } = z.object({ draft: draftEntry }).parse(result);
  return { status: 'rascunho', draft, catalogo: `${hostedReportSettings().origin}/modelos-relatorio` };
}

function readGeneration(value: string, session: Pick<Session, 'access' | 'context'>) {
  let result: z.infer<typeof generationScope>;
  try { result = generationScope.parse(openSso(reference.parse(value), 'reports-mcp')); }
  catch { throw new ReportCatalogError(404, 'Geração indisponível.'); }
  if (result.expires <= Date.now() || result.subject !== session.access.sso.subject || result.workshop !== session.context.workshop.id) {
    throw new ReportCatalogError(404, 'Geração indisponível.');
  }
  return result;
}

export async function hostedWordDownload(request: Request) {
  try {
    const settings = hostedReportSettings();
    const parameters = new URL(request.url).searchParams;
    const type = z.enum(['docx', 'pdf']).parse(parameters.get('formato'));
    const user = await getWebUser();
    if (!user?.sso) return new Response(null, { status: 303, headers: { ...mcpHeaders, Location: settings.origin + '/login' } });
    const access = reportAccess({ ...user, state: 'authenticated' });
    const context = await readSsoWorkshopContext(access.sso);
    const generation = readGeneration(parameters.get('geracao') ?? '', { access, context });
    await validateProjectReportWorkshop(access, generation.project, generation.workshop);
    const url = await signHostedWordOutput(generation.project, generation.generation, type);
    if (!url) throw new ReportCatalogError(404, 'Arquivo indisponível.');
    return new Response(null, { status: 303, headers: { ...mcpHeaders, Location: url } });
  } catch (error) { return projectReportErrorResponse(error); }
}

export function hostedReportServer(session: Session, signal: AbortSignal) {
  const { origin } = hostedReportSettings();
  const server = new McpServer({ name: 'em-relatorios', version: '1.0.0' }, {
    instructions: 'Use as consultas operacionais para distinguir apontamentos ativos de etapas previstas. O EM valida os dados do relatório. Use os Word publicados. Só publique ou envie à OS após pedido explícito. Para repetir um envio, reutilize a mesma geração.',
  });
  const command = (data: object) => reportMcpCommand(session, data, signal, true);
  async function project(os: string) {
    return z.object({ project: uuid }).parse(await command({ action: 'project', os })).project;
  }

  function tool<S extends z.ZodRawShape>(name: string, description: string, schema: S,
    handler: (input: z.output<z.ZodObject<S>>) => Promise<object>, readOnly = false) {
    const inputSchema = z.object(schema);
    server.registerTool<z.ZodObject, z.ZodObject>(name, { description, inputSchema, annotations: { readOnlyHint: readOnly,
      destructiveHint: false, openWorldHint: false } }, async (input): Promise<CallToolResult> => {
      try {
        const result = await handler(inputSchema.parse(input));
        return { structuredContent: { ...result }, content: [{ type: 'text', text: JSON.stringify(result) }] };
      } catch (error) {
        return { isError: true, content: [{ type: 'text', text: error instanceof ReportCatalogError
          ? error.message : 'O EM não concluiu a operação. Confira a sessão e os parâmetros.' }] };
      }
    });
  }

  async function render(input: { os: string; modelo: string; ocorrencia?: string }, number: number, draft: boolean) {
    const target = { project: await project(input.os), model: input.modelo, record: input.ocorrencia };
    const identifier = draft ? { revision: number } : { version: number };
    const data = renderedInput.parse(await command({ action: draft ? 'preview' : 'generate', ...target, ...identifier }));
    if (data.pending.length) return { status: 'pendente', pendencias: data.pending };
    const source = await command(draft ? { action: 'download_draft', model: target.model, ...identifier }
      : { action: 'download_word', project: target.project, model: target.model, ...identifier });
    if (!(source instanceof Response)) throw new ReportCatalogError(404, 'Word indisponível nesta versão.');
    const content = new Uint8Array(await source.arrayBuffer());
    if (sha(content) !== data.spec.sha256) throw new ReportCatalogError(409, 'O Word do catálogo foi alterado.');
    const generated = await renderHostedWord(content, data.spec, data.values, signal);
    const generation = randomUUID();
    const grant = generationScope.parse({ purpose: 'hosted-generation', generation, project: target.project,
      model: target.model, number, workshop: session.context.workshop.id, subject: session.access.sso.subject,
      kind: draft ? 'preview' : 'issue', proof: draft ? data.preview : data.ticket, expires: Date.now() + 55 * 60_000,
      sha256: sha(generated.pdf) });
    await storeHostedWordOutput(target.project, generation, generated);
    const id = sealSso(grant, 'reports-mcp');
    const link = (format: string) => `${origin}/mcp/relatorios/arquivo?${new URLSearchParams({ geracao: id, formato: format })}`;
    return { status: draft ? 'previa' : 'gerado', geracao: id, docx: link('docx'), pdf: link('pdf'), sha256: grant.sha256,
      ...(draft ? { revisao: number } : { versao_word: number }) };
  }

  tool('listar_modelos', 'Lista os modelos Word aplicáveis e suas versões na OS.', occurrence,
    async input => z.object({ word: z.array(z.unknown()), workshop: z.string() }).parse(await command({
      action: 'list', project: await project(input.os), record: input.ocorrencia,
    })), true);
  tool('consultar_projeto', 'Consulta a OS, células com apontamento ativo, roteiro, agenda, dependências e aprovações pendentes permitidas.',
    { os: occurrence.os, pagina: operationalPage.optional() },
    async input => Object(await command({ action: 'project_operations', ...input })), true);
  tool('consultar_fila_celula', 'Consulta a fila da célula, apontamentos, bloqueios, chegadas previstas e reservas dos recursos compartilhados.',
    cellQueueFields, async input => Object(await command({ action: 'cell_queue', ...input })), true);
  tool('conferir_emissao_os', 'Confere quais relatórios Word podem ser gerados e aponta pendências por modelo. Use proxima_pagina se houver.',
    { ...occurrence, modelo: uuid.optional(), versao_word: version.optional(), pagina: z.number().int().min(1).max(1000).optional() },
    async input => Object(await command({ action: 'word_readiness', project: await project(input.os),
      record: input.ocorrencia, model: input.modelo, version: input.versao_word, page: input.pagina })), true);
  tool('sugerir_vinculos_word', 'Sugere vínculos por tag para revisão e compara versões do formulário. Para Word publicado, informe a OS e a versão.',
    { modelo: uuid, revisao: revision.optional(), os: occurrence.os.optional(), versao_word: version.optional(),
      formulario_novo: uuid.optional(), formulario_origem: uuid.optional() },
    async input => Object(await command({ action: 'word_suggestions', model: input.modelo,
      project: input.os ? await project(input.os) : undefined, revision: input.revisao, version: input.versao_word,
      next_form: input.formulario_novo, previous_form: input.formulario_origem })), true);
  tool('listar_envios_para_relatorio', 'Lista as ocorrências preenchidas e suas versões de formulário na OS.', { os: occurrence.os },
    async ({ os }) => z.object({ occurrences: z.array(z.unknown()) }).parse(await command({ action: 'submitted_occurrences', project: await project(os) })), true);
  tool('consultar_fontes', 'Lista os vínculos autorizados da versão das fontes de um modelo.', { modelo: uuid, versao: version },
    async input => Object(await command({ action: 'em_model', model: input.modelo, version: input.versao })), true);
  tool('consultar_rascunho', 'Consulta revisão, tags e mapeamento do rascunho Word.', { modelo: uuid },
    async input => z.object({ draft: draftEntry.nullable() }).parse(await command({ action: 'draft', model: input.modelo })), true);
  tool('baixar_exemplo_formulario', 'Devolve a planilha XLSX de exemplo para importar perguntas de um modelo de formulário.', {},
    async () => ({ arquivo: origin + formExamplePath }), true);
  const formUpload = { titulo: formWorkbookFields.titulo, conteudo_base64: formWorkbookFields.content };
  tool('validar_modelo_formulario', 'Confere um XLSX da aba Perguntas e aponta pendências por linha. O conector fornece os bytes do anexo em base64.',
    formUpload, async input => Object(await command({ action: 'form_validate', titulo: input.titulo, content: input.conteudo_base64 })), true);
  tool('importar_modelo_formulario', 'Importa um XLSX validado como rascunho na oficina atual quando o usuário pedir.',
    formUpload, async input => {
      const result = z.object({ editor: z.string().optional() }).passthrough().parse(
        await command({ action: 'form_import', titulo: input.titulo, content: input.conteudo_base64 }));
      return { ...result, ...(result.editor ? { editor: origin + result.editor } : {}) };
    });
  tool('cadastrar_modelo', 'Salva o .docx recebido como rascunho do modelo. O conector de anexos deve fornecer bytes em base64.',
    hostedWordUpload.shape, input => saveHostedWordDraft(session, input, signal));
  tool('mapear_campos', 'Relaciona tags do Word aos campos do modelo. Linha e coluna começam em zero.',
    { modelo: uuid, revisao: revision, vinculos: z.array(mapping).min(1).max(160) }, async input => {
      const { draft } = z.object({ draft: draftEntry.nullable() }).parse(await command({ action: 'draft', model: input.modelo }));
      if (!draft || draft.revision !== input.revisao) throw new ReportCatalogError(409, 'Consulte a revisão atual do rascunho.');
      if (new Set(input.vinculos.map(link => link.tag)).size !== input.vinculos.length) throw new ReportCatalogError(400, 'Informe cada tag uma vez.');
      const links = Object.fromEntries(input.vinculos.map(link => {
        if ('dispensar' in link) return [link.tag, null];
        if (link.row !== undefined && link.column === undefined) throw new ReportCatalogError(400, 'Informe a coluna junto com a linha.');
        return [link.tag, { field: link.field, ...(link.row === undefined ? {} : { cell: { row: link.row, column: link.column } }),
          ...(link.row === undefined && link.column !== undefined ? { column: link.column } : {}),
          ...(link.format ? { as: link.format } : {}), ...(link.width_mm ? { width_mm: link.width_mm } : {}),
          ...(link.first_line ? { first_line: true } : {}) }];
      }));
      return z.object({ draft: draftEntry }).parse(await command({ action: 'save', model: input.modelo, revision: input.revisao,
        source_version: draft.source_version, spec: { ...draft.spec, mapping: { ...draft.spec.mapping, ...links } } }));
    });
  tool('gerar_previa', 'Preenche o Word do rascunho no servidor e devolve links privados da prévia.',
    { ...selection, revisao: version }, input => render(input, input.revisao, true));
  tool('publicar_modelo', 'Publica a versão Word após conferência da prévia e pedido explícito.',
    { modelo: uuid, revisao: version, geracao_previa: reference, tipos_equipamento: z.array(uuid).min(1).max(100), confirmar_publicacao: z.literal(true) }, async input => {
      const staged = readGeneration(input.geracao_previa, session);
      if (staged.kind !== 'preview' || staged.number !== input.revisao || staged.model !== input.modelo) throw new ReportCatalogError(409, 'Gere uma prévia desta revisão.');
      await validateProjectReportWorkshop(session.access, staged.project, staged.workshop);
      return Object(await command({ action: 'publish', model: input.modelo, revision: input.revisao, preview: staged.proof, types: input.tipos_equipamento }));
    });
  tool('gerar_relatorio', 'Gera o Word publicado e seu PDF a partir das fontes validadas da OS.',
    { ...selection, versao_word: version }, input => render(input, input.versao_word, false));
  tool('enviar_pdf', 'Anexa à OS o PDF da geração informada. Repita a mesma geração para consultar a mesma revisão.',
    { geracao: reference, confirmar_envio: z.literal(true) }, async input => {
      if (!canIssueProjectReports(session.access)) throw new ReportCatalogError(403, 'Seu perfil não pode emitir relatórios.');
      const staged = readGeneration(input.geracao, session);
      if (staged.kind !== 'issue') throw new ReportCatalogError(409, 'Gere o relatório com o Word publicado.');
      await validateProjectReportWorkshop(session.access, staged.project, staged.workshop);
      const pdf = await readHostedWordPdf(staged.project, staged.generation);
      if (!pdf || sha(pdf) !== staged.sha256) throw new ReportCatalogError(409, 'Gere novamente o documento.');
      const result = z.object({ job: z.object({ id: uuid, revision: version, status: z.string() }).passthrough(), dossier: z.string() })
        .parse(await command({ action: 'issue', ticket: staged.proof, content: Buffer.from(pdf).toString('base64') }));
      return { status: result.job.status, revisao: result.job.revision, documento: result.job.id,
        dossie: origin + result.dossier, pdf: `${origin}/api/reports/projects/${staged.project}/jobs/${result.job.id}/pdf` };
    });
  tool('historico_relatorios', 'Consulta as revisões e os aceites técnicos registrados na OS.', occurrence,
    async input => Object(await command({ action: 'history', project: await project(input.os), record: input.ocorrencia })), true);
  return server;
}
