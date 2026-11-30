import { sameOriginPost } from '@/server/web/auth-policy';
import { ReportCatalogError } from './catalog';
import { maxReportDefinitionBytes } from './definition';

export async function readReportJson(request: Request): Promise<unknown> {
  if (!sameOriginPost(request.headers.get('origin'), request.headers.get('host'))) {
    throw new ReportCatalogError(403, 'Origem não autorizada.');
  }
  if (request.headers.get('content-type')?.split(';', 1)[0] !== 'application/json') {
    throw new ReportCatalogError(415, 'Envie uma definição JSON.');
  }
  const header = request.headers.get('content-length');
  if (header !== null && (!/^\d+$/.test(header) || Number(header) > maxReportDefinitionBytes)) {
    throw new ReportCatalogError(413, 'Modelo excede o limite de tamanho.');
  }
  if (!request.body) throw new ReportCatalogError(400, 'Definição inválida.');
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > maxReportDefinitionBytes) throw new ReportCatalogError(413, 'Modelo excede o limite de tamanho.');
      chunks.push(value);
    }
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
  } catch (error) {
    if (error instanceof ReportCatalogError) throw error;
    throw new ReportCatalogError(400, 'Definição inválida.');
  } finally {
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
