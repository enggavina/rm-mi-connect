import { PDFDocument, StandardFonts, degrees, rgb } from '@pdfme/pdf-lib';
import { z } from 'zod';
import { ReportCatalogError } from '@/server/reports/catalog';
import { readReportJson } from '@/server/reports/http';
import { renderReportPdf } from '@/server/reports/pdf';
import { getProjectReportModels, getProjectReportSnapshot, projectReportErrorResponse, requireProjectReports,
  validateProjectReportWorkshop } from '@/server/reports/project-report-data';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const paramsSchema = z.object({ id: z.string().uuid() });
const selector = z.string().uuid().transform(value => value.toLowerCase());
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const inputSchema = z.discriminatedUnion('operation', [
  z.object({ operation: z.literal('check'), model: selector, recordId: selector.optional() }).strict(),
  z.object({ operation: z.literal('preview'), model: selector, digest, recordId: selector.optional() }).strict(),
]);
const privateHeaders = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };

async function projectId(context: { params: Promise<{ id: string }> }) {
  const parsed = paramsSchema.safeParse(await context.params);
  if (!parsed.success) throw new ReportCatalogError(404, 'OS indisponível.');
  return parsed.data.id.toLowerCase();
}

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const access = await requireProjectReports();
    const query = new URL(request.url).searchParams;
    const occurrence = selector.optional().safeParse(query.get('registro') ?? undefined);
    if (!occurrence.success || query.getAll('registro').length > 1) {
      throw new ReportCatalogError(400, 'Confira o registro de formulário selecionado.');
    }
    const models = await getProjectReportModels(access, await projectId(context), occurrence.data);
    return Response.json({ models }, { headers: privateHeaders });
  } catch (error) { return projectReportErrorResponse(error); }
}

async function stampPreview(bytes: Uint8Array) {
  const pdf = await PDFDocument.load(bytes);
  const font = await pdf.embedFont(StandardFonts.HelveticaBold);
  const label = 'PRÉVIA';
  for (const page of pdf.getPages()) {
    const { width, height } = page.getSize();
    const size = Math.min(width, height) * 0.14;
    page.drawText(label, { x: width * 0.5 - font.widthOfTextAtSize(label, size) * 0.44, y: height * 0.4,
      size, color: rgb(0.61, 0.12, 0.18), opacity: 0.2, rotate: degrees(30), font });
  }
  return pdf.save();
}

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const access = await requireProjectReports();
    const id = await projectId(context);
    const parsed = inputSchema.safeParse(await readReportJson(request));
    if (!parsed.success) throw new ReportCatalogError(400, 'Confira o modelo de relatório selecionado.');
    const { operation, model, recordId } = parsed.data;
    const snapshot = await getProjectReportSnapshot(access, id, model, request.signal, recordId);
    if (operation === 'check') {
      await validateProjectReportWorkshop(access, id, snapshot.workshop);
      return Response.json({ model: snapshot.model, checks: snapshot.checks, digest: snapshot.digest }, { headers: privateHeaders });
    }
    if (parsed.data.digest !== snapshot.digest) throw new ReportCatalogError(409, 'As fontes mudaram. Confira novamente para atualizar a prévia.');
    let pdf: Uint8Array;
    try { pdf = await stampPreview(await renderReportPdf(snapshot.definition, snapshot.values)); }
    catch { throw new ReportCatalogError(422, 'Não foi possível gerar a prévia. Confira o layout e as fontes do modelo.'); }
    await validateProjectReportWorkshop(access, id, snapshot.workshop);
    return new Response(new Uint8Array(pdf), { headers: { ...privateHeaders, 'Content-Type': 'application/pdf',
      'Content-Disposition': 'inline; filename="previa-relatorio-EM.pdf"' } });
  } catch (error) { return projectReportErrorResponse(error); }
}
