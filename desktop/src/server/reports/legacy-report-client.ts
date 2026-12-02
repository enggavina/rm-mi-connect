import { z } from 'zod';
import { BubbleClient } from '@/server/bridge/client';
import { ReportCatalogError } from './catalog';
import { reportDatabase } from './database';

export const legacyReportId = z.string().regex(/^\d+x\d+$/).max(64);

// Call after the report RPC confirms the user's workshop, project and assignment.
export async function openLegacyReportProject(project: string, os: string, signal: AbortSignal) {
  const token = process.env.EM_REPORT_LEGACY_BUBBLE_TOKEN?.trim();
  if (!token) return null;
  const reference = await reportDatabase().from('rm_projetos').select('bubble_id')
    .eq('id', project).eq('numero', os).maybeSingle();
  if (reference.error) throw new ReportCatalogError(503, 'Não foi possível consultar a referência legada da OS.');
  const legacy = legacyReportId.safeParse(reference.data?.bubble_id);
  if (!legacy.success) return null;

  const bubble = new BubbleClient({ baseUrl: 'https://rm.miconnect.app.br/api/1.1', token,
    syncIdField: '', webhookAllowlist: [], webhookToken: undefined, endpointOverrides: {} }, (input, init) => {
    const url = typeof input === 'string' ? new URL(input) : null;
    if (!url || url.origin !== 'https://rm.miconnect.app.br' || (init?.method ?? 'GET') !== 'GET'
      || !/^\/api\/1\.1\/obj\/(?:projetorm\/\d+x\d+|fotosrm|registro_formulario(?:\/\d+x\d+)?|respostas)$/.test(url.pathname)) {
      throw new Error('Consulta legada inválida.');
    }
    return fetch(input, { ...init, cache: 'no-store', signal: AbortSignal.any([signal, init?.signal ?? signal]) });
  });
  const upstream = await bubble.get('projetorm', legacy.data);
  if (upstream.Numero !== os) throw new ReportCatalogError(409, 'O número da OS diverge do projeto no Bubble.');
  return { bubble, project: legacy.data };
}
