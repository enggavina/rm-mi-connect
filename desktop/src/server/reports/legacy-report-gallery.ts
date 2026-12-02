import { createHash } from 'node:crypto';
import { z } from 'zod';
import { BubbleClient } from '@/server/bridge/client';
import { relayLegacyWorkshopImage } from '@/server/web/workshop-media';
import { ReportCatalogError } from './catalog';
import { reportDatabase } from './database';
import { readReportImageContent, reportPhotoByteBudget } from './photo-content';
import { maxReportPhotos, ReportSourceLimitError, type ProjectReportSources, type ReportPhotoContent } from './project-sources';

const bubbleApi = 'https://rm.miconnect.app.br/api/1.1';
const bubblePhotoHost = '5dd428bcc7becd1b94f9a1fac504e910.cdn.bubble.io';
const bubbleId = z.string().regex(/^\d+x\d+$/).max(64);
const photoOrder = z.number().finite().nullish();
const bubblePhoto = z.object({
  _id: bubbleId, ProjetoRM: bubbleId, Lixeira: z.boolean().nullish(),
  Seleçao_relatorio: z.literal(true), foto: z.string().max(2048).nullish(),
  Numero: photoOrder, 'Modified Date': z.string().datetime({ offset: true }),
  Titulo: z.string().nullish(), Legenda: z.string().nullish(), descrição: z.string().nullish(),
});

export function stableReportId(parts: string[]) {
  const bytes = createHash('sha256').update(JSON.stringify(parts)).digest().subarray(0, 16);
  bytes[6] = (bytes[6] & 15) | 128;
  bytes[8] = (bytes[8] & 63) | 128;
  const s = bytes.toString('hex');
  return `${s.slice(0, 8)}-${s.slice(8, 12)}-${s.slice(12, 16)}-${s.slice(16, 20)}-${s.slice(20)}`;
}

export function legacyGalleryEligible(category: string, photoCount: number, bindings: ProjectReportSources['blueprint']['bindings']) {
  const media = bindings.filter(binding => ['gallery', 'photo', 'comparison'].includes(binding.kind));
  return category === 'fotos' && photoCount === 0 && media.length > 0
    && media.every(binding => binding.kind === 'gallery' && binding.required && binding.selectedOnly
      && !binding.cellId && !binding.title && !binding.stage);
}

export function legacyGalleryUrl(value: string | null | undefined) {
  if (!value || /[\\\u0000-\u001f]/.test(value)) return null;
  try {
    const url = new URL(value.startsWith('//') ? `https:${value}` : value);
    if (url.origin !== `https://${bubblePhotoHost}` || url.username || url.password || url.hash
      || !/\.(?:jpe?g|png)$/i.test(url.pathname)) return null;
    return url.href;
  } catch {
    return null;
  }
}

export function legacyGalleryRows(raw: unknown[], localProject: string, legacyProject: string) {
  const seen = new Set<string>();
  const selected = [];
  for (const row of raw) {
    const data = bubblePhoto.safeParse(row);
    if (!data.success || data.data.ProjetoRM !== legacyProject || seen.has(data.data._id)) {
      throw new ReportCatalogError(409, 'Não foi possível confirmar os vínculos das fotos no acervo legado.');
    }
    const entry = data.data;
    seen.add(entry._id);
    if (entry.Lixeira) continue;
    const text = (value: string | null | undefined) => value?.trim().slice(0, 300) || null;
    const photo = {
      id: stableReportId(['bubble-photo', localProject, entry._id]), projeto_id: localProject,
      celula_id: null, titulo: text(entry.Titulo), legenda: text(entry.Legenda), descricao: text(entry.descrição),
      etapa: null, tipo_recebimento: null, identificador_foto_key: null, numero: entry.Numero ?? null,
      selecao_relatorio: true, updated_at: new Date(entry['Modified Date']).toISOString(), cell_name: null,
    };
    selected.push({ photo, url: legacyGalleryUrl(entry.foto), bubbleId: entry._id });
  }
  return selected.sort((a, b) => (a.photo.numero ?? Infinity) - (b.photo.numero ?? Infinity)
    || a.bubbleId.localeCompare(b.bubbleId));
}

async function hasEmGalleryRecords(project: string) {
  const { data, error } = await reportDatabase().from('rm_fotos').select('id').eq('projeto_id', project).limit(1);
  if (error) throw new ReportCatalogError(503, 'Não foi possível conferir o histórico da galeria do EM.');
  return Boolean(data?.length);
}

export async function legacyReportGallery(sources: ProjectReportSources, signal: AbortSignal) {
  if (!legacyGalleryEligible(sources.model.category, sources.photos.length, sources.blueprint.bindings)) return null;
  const token = process.env.EM_REPORT_LEGACY_BUBBLE_TOKEN?.trim();
  if (!token) return null;
  const project = sources.project.id;
  const os = sources.project.numero;
  if (typeof os !== 'string' || !os.trim()) return null;
  // An empty visible gallery can still represent a deliberate deletion in the EM.
  if (await hasEmGalleryRecords(project)) return null;
  // Called only after the report source RPC checked the project, assignment and current workshop.
  const reference = await reportDatabase().from('rm_projetos').select('bubble_id')
    .eq('id', project).eq('numero', os).maybeSingle();
  if (reference.error) throw new ReportCatalogError(503, 'Não foi possível consultar a referência legada da OS.');
  const legacy = bubbleId.safeParse(reference.data?.bubble_id);
  if (!legacy.success) return null;
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(55_000)]);
  const bubble = new BubbleClient({
    baseUrl: bubbleApi, token, syncIdField: '', webhookAllowlist: [], webhookToken: undefined, endpointOverrides: {},
  }, (input, init) => {
    const url = typeof input === 'string' ? new URL(input) : null;
    if (!url || url.origin !== 'https://rm.miconnect.app.br' || (init?.method ?? 'GET') !== 'GET'
      || !/^\/api\/1\.1\/obj\/(?:projetorm\/\d+x\d+|fotosrm)$/.test(url.pathname)) {
      throw new Error('Consulta legada inválida.');
    }
    return fetch(input, { ...init, cache: 'no-store', signal: AbortSignal.any([deadline, init?.signal ?? deadline]) });
  });
  try {
    const upstream = await bubble.get('projetorm', legacy.data);
    if (upstream.Numero !== os) throw new ReportCatalogError(409, 'O número da OS diverge do projeto no Bubble.');
    const raw = [];
    for await (const page of bubble.pages('fotosrm', '1970-01-01T00:00:00.000Z',
      new Date().toISOString(), [{ key: 'ProjetoRM', constraint_type: 'equals', value: legacy.data },
        { key: 'Seleçao_relatorio', constraint_type: 'equals', value: true }])) {
      raw.push(...page);
      if (raw.length > maxReportPhotos) throw new ReportSourceLimitError();
    }
    const selection = legacyGalleryRows(raw, project, legacy.data);
    if (!selection.length) return null;
    const budget = reportPhotoByteBudget(selection.length);
    const assets = new Map<string, ReportPhotoContent>();
    for (let offset = 0; offset < selection.length; offset += 6) {
      await Promise.all(selection.slice(offset, offset + 6).map(async item => {
        if (!item.url) return;
        try {
          const source = await relayLegacyWorkshopImage(item.url, deadline);
          const image = source ? await readReportImageContent(source, deadline, budget) : null;
          if (image) assets.set(item.photo.id, { ...image, bubbleId: item.bubbleId });
        } catch (error) {
          if (error instanceof ReportSourceLimitError) throw error;
        }
      }));
      deadline.throwIfAborted();
    }
    if (await hasEmGalleryRecords(project)) return null;
    return { photos: selection.map(item => item.photo), assets };
  } catch (error) {
    if (error instanceof ReportCatalogError || error instanceof ReportSourceLimitError) throw error;
    throw new ReportCatalogError(503, 'O acervo fotográfico legado está indisponível para conferência.');
  }
}
