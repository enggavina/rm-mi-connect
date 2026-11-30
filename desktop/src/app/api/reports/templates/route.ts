import { z } from 'zod';
import { reportCatalogCommandSchema, reportQuestionsSchema } from '@/server/reports/authoring';
import { catalogErrorResponse, reportCatalogAccess, reportCatalogOperation, ReportCatalogError, runReportCatalogCommand } from '@/server/reports/catalog';
import { readReportJson } from '@/server/reports/http';

export const runtime = 'nodejs';
const uuid = z.string().uuid();
const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };

export async function GET(request: Request) {
  try {
    const access = await reportCatalogAccess();
    const params = new URL(request.url).searchParams;
    const cell = uuid.safeParse(params.get('celula'));
    const form = uuid.safeParse(params.get('formulario'));
    if (!cell.success || !form.success) throw new ReportCatalogError(400, 'Selecione a célula e a versão do formulário.');
    const result = await reportCatalogOperation(access, 'questions', { cellId: cell.data, formId: form.data });
    return Response.json(reportQuestionsSchema.parse(result), { headers });
  } catch (error) { return catalogErrorResponse(error); }
}

export async function POST(request: Request) {
  try {
    const access = await reportCatalogAccess();
    const command = reportCatalogCommandSchema.safeParse(await readReportJson(request));
    if (!command.success) throw new ReportCatalogError(400, 'Confira o nome, os campos e os vínculos do modelo.');
    const result = await runReportCatalogCommand(access, command.data);
    return Response.json(result, { headers });
  } catch (error) { return catalogErrorResponse(error); }
}
