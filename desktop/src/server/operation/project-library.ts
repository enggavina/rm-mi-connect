import { z } from 'zod';
import type { OperationProjectDetail } from './project-cache';
import { projectLabel, projectText, readProjectContext } from './project-information';

const receivingTitles = new Map([
  ['lateral_direita', 'Vista lateral direita'], ['lateral_esquerda', 'Vista lateral esquerda'],
  ['frente', 'Vista frontal'], ['vista_superior', 'Vista Traseira'], ['placa', 'Placa de identificação'],
  ['antes_de_descarregar', 'Antes de descarregar'], ['embalagem', 'Embalagem'],
  ['em_cima_do_caminh_o_lonado', 'Em cima do caminhão lonado'],
]);
export const galleryTypes = ['', 'obrigat_ria', 'complementar'] as const;
export type GalleryType = typeof galleryTypes[number];
export const documentKey = z.union([z.literal('nota-fiscal'), z.literal('proposta'),
  z.templateLiteral([z.enum(['anexo-', 'relatorio-']), z.uuid()])]);

export function requiredProjectPhotoSlots(detail: OperationProjectDetail) {
  const allocation = detail.tables.rm_celulas_projeto![0];
  return detail.tables.rm_fotos?.filter(photo => photo.projeto_id === detail.project_id && photo.celula_id === detail.cell_id
    && photo.lixeira === false && photo.categoria_foto === 'obrigat_ria'
    && (!photo.celula_projeto_id || photo.celula_projeto_id === allocation.id)) ?? [];
}

export function projectGallery(detail: OperationProjectDetail) {
  const { title, cell, cellId, projectId } = readProjectContext(detail);
  const users = new Map(detail.tables.rm_users?.map(row => [row.id, projectText(row.nome)]));
  const rows = detail.tables.rm_fotos?.filter(photo => photo.projeto_id === projectId && photo.lixeira === false) ?? [];
  const required = requiredProjectPhotoSlots(detail);
  const photos = rows.flatMap(photo => {
    const reference = projectText(photo.foto_url);
    if (!reference) return [];
    const receiving = projectText(photo.tipo_recebimento);
    const category = projectText(photo.categoria_foto);
    const author = projectText(photo.created_by_user_id);
    const editor = projectText(photo.modified_by_id);
    return [{ id: photo.id, reference, category,
      title: projectText(photo.titulo) || receivingTitles.get(receiving ?? '') || 'Foto do projeto',
      type: receiving ? 'Recebimento' : category === 'obrigat_ria' ? 'Obrigatória' : 'Complementar',
      cell: projectText(photo.celula_nome) || (photo.celula_id === cellId ? cell : 'Recebimento / projeto'),
      caption: projectText(photo.legenda), description: projectText(photo.descricao),
      author: users.get(author ?? ''), editor: editor !== author ? users.get(editor ?? '') : undefined }];
  });
  return { title, cell, cellId, projectId, photos, required: required.length,
    confirmed: required.filter(photo => projectText(photo.foto_url)).length };
}

type DocumentLink = { id: string; title: string; type?: string; status?: string; description?: string;
  expires?: string; reference?: string };

export function projectDocuments(detail: OperationProjectDetail) {
  const { project, title, cell, cellId, projectId } = readProjectContext(detail);
  const documents: DocumentLink[] = [];
  const invoice = projectText(project.arquivo_nota_fiscal_url);
  const invoiceNumber = projectText(project.nota_fiscal);
  if (invoice) documents.push({ id: 'nota-fiscal', title: invoiceNumber ? `Nota fiscal ${invoiceNumber}` : 'Nota fiscal',
    type: 'Nota fiscal', reference: invoice });
  const proposal = projectText(project.documento_proposta_url);
  if (proposal) documents.push({ id: 'proposta', title: 'Proposta', type: 'Proposta', reference: proposal });
  const groups = [['rm_docs', 'anexo'], ['rm_documentos', 'relatorio']] as const;
  for (const [table, prefix] of groups) {
    for (const row of detail.tables[table] ?? []) {
      if (row.projeto_id !== projectId) continue;
      documents.push({ id: `${prefix}-${row.id}`, title: projectText(row.nome) || 'Documento',
        type: projectText(row.tipo_documento), status: projectText(row.status) ? projectLabel(row.status) : undefined,
        description: projectText(row.descricao), expires: projectText(row.data_vencimento), reference: projectText(row.arquivo_url) });
    }
  }
  const references = new Set<string>();
  return { title, cell, cellId, projectId, documents: documents.filter(item => {
    if (!item.reference) return true;
    if (references.has(item.reference)) return false;
    references.add(item.reference);
    return true;
  }) };
}
