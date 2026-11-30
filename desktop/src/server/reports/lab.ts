import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { getWebUser } from '@/server/web/auth';
import { CorporateAuthError } from '@/server/web/sso-policy';
import { reportDefinitionSchema } from './definition';

export const labHeaders = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };

export function reportLabConfig() {
  if (process.env.NODE_ENV !== 'development' || process.env.EM_REPORTS_LAB !== 'true') return null;
  const samples = process.env.EM_REPORT_LAB_SAMPLES_DIR;
  return samples && path.isAbsolute(samples) ? { samples } : null;
}

export async function reportLabAccess() {
  try {
    const session = await getWebUser(['em.portal.read', 'em.form_templates.manage']);
    if (!session) return { ok: false, status: 401 } as const;
    if (session.profile.perfil !== 'administrador') return { ok: false, status: 403 } as const;
    return { ok: true, session } as const;
  } catch (error) {
    return { ok: false, status: error instanceof CorporateAuthError ? error.status : 503 } as const;
  }
}

export const reportLabSamples = [
  { id: '01-relatorio-inicial-peritagem', title: 'Relatório inicial de peritagem' },
  { id: '02-anexo-fotografico', title: 'Anexo fotográfico' },
  { id: '03-comparativo-antes-depois', title: 'Comparativo antes e depois' },
] as const;

export async function readReportLabSample(samples: string, id: typeof reportLabSamples[number]['id']) {
  const raw = await readFile(path.join(samples, `${id}.json`), 'utf8');
  return reportDefinitionSchema.parse(JSON.parse(raw));
}
