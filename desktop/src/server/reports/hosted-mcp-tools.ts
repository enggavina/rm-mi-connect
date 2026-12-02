import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { getWebUser } from '@/server/web/auth';
import { readSsoWorkshopContext } from '@/server/web/sso-bridge';
import { ReportCatalogError } from './catalog';
import { formExamplePath, formWorkbookFields } from './form-template-workbook';
import { hostedAccess, hostedReportSettings } from './hosted-mcp-auth';
import { reportAccess, mcpHeaders } from './mcp-auth';
import { reportMcpCommand } from './mcp';
import { cellQueueFields, operationalPage } from './operational-context';
import { projectReportErrorResponse } from './project-report-data';
import { generateHostedWord, issueRenderedWord, publishRenderedWord, signRenderedWord, uploadWordDraft,
  wordDraft as draftEntry, wordGenerationReference as reference, wordRevision as revision, wordUpload, wordVersion as version } from './word-report-service';

type Session = Awaited<ReturnType<typeof hostedAccess>>;
const uuid = z.uuid();
const occurrence = { os: z.string().trim().min(1).max(80), ocorrencia: uuid.optional() };
const selection = { ...occurrence, modelo: uuid };
const mapping = z.union([z.object({ tag: z.string().min(1).max(100), dispensar: z.literal(true) }).strict(),
  z.object({ tag: z.string().min(1).max(100), field: z.string().min(1).max(100),
  row: z.number().int().min(0).max(249).optional(), column: z.number().int().min(0).max(11).optional(),
  format: z.enum(['text', 'image', 'number']).optional(), width_mm: z.number().min(5).max(190).optional(),
  first_line: z.boolean().optional() }).strict()]);
export const hostedWordUpload = wordUpload;

export async function saveHostedWordDraft(session: Session, input: z.infer<typeof hostedWordUpload>, signal: AbortSignal) {
  return { ...await uploadWordDraft(session, input, signal), catalogo: `${hostedReportSettings().origin}/modelos-relatorio` };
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
    const url = await signRenderedWord({ access, context }, parameters.get('geracao') ?? '', type);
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
    return generateHostedWord(session, target, number, draft, signal, origin + '/mcp/relatorios/arquivo');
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
      return Object(await publishRenderedWord(session, { model: input.modelo, revision: input.revisao,
        generation: input.geracao_previa, types: input.tipos_equipamento }, signal));
    });
  tool('gerar_relatorio', 'Gera o Word publicado e seu PDF a partir das fontes validadas da OS.',
    { ...selection, versao_word: version }, input => render(input, input.versao_word, false));
  tool('enviar_pdf', 'Anexa à OS o PDF da geração informada. Repita a mesma geração para consultar a mesma revisão.',
    { geracao: reference, confirmar_envio: z.literal(true) }, async input => {
      const result = await issueRenderedWord(session, input.geracao, signal);
      return { ...result, dossie: origin + result.dossie, pdf: origin + result.pdf };
    });
  tool('historico_relatorios', 'Consulta as revisões e os aceites técnicos registrados na OS.', occurrence,
    async input => Object(await command({ action: 'history', project: await project(input.os), record: input.ocorrencia })), true);
  return server;
}
