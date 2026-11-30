import { z } from 'zod';
import { cellStatuses, type CellStatus } from '../web/cell-statuses';
import { openSso, sealSso } from '../web/sso-crypto';
import { projectAllocationBinding } from './project-activity';

const cellStatus = z.enum(cellStatuses);
export const cellStatusSubmission = z.object({
  proof: z.string().min(1).max(2048), protocol: z.uuidv4(), status: cellStatus,
}).strict();
export type CellStatusSubmission = z.infer<typeof cellStatusSubmission>;

const binding = projectAllocationBinding.extend({ current: cellStatus });
type StatusBinding = z.infer<typeof binding>;
type ActorSelection = Omit<StatusBinding, 'allocation' | 'current'>;

export function issueStatusProof(expected: Omit<StatusBinding, 'current'>, current: string) {
  return sealSso(binding.parse({ ...expected, current }), 'operation-cell-status');
}

export function readStatusProof(proof: string, expected: ActorSelection) {
  try {
    const value = binding.parse(openSso(proof, 'operation-cell-status'));
    return Object.keys(expected).every(key => value[key as keyof ActorSelection] === expected[key as keyof ActorSelection])
      ? value : null;
  } catch {
    return null;
  }
}

const completionAllocation = z.object({ id: z.uuid(), projeto_id: z.uuid(), celula_id: z.uuid(),
  updated_at: z.iso.datetime({ offset: true }), forms_ids: z.array(z.uuid()) });
const completionRecord = z.object({ projeto_id: z.uuid(), celula_id: z.uuid(), form_id: z.uuid(), preenchido: z.boolean().nullable() });
const completionPhoto = z.object({ projeto_id: z.uuid(), celula_id: z.uuid().nullable(), categoria_foto: z.string().nullable(),
  lixeira: z.boolean().nullable(), foto_url: z.string().nullable() });
type CompletionTables = Partial<Record<'rm_celulas_projeto' | 'rm_registros_formulario' | 'rm_fotos', unknown>>;

export function cellStatusRequirements(forms: CompletionTables, gallery: CompletionTables, cell: string, project: string) {
  const [allocation] = z.tuple([completionAllocation]).parse(forms.rm_celulas_projeto);
  const [other] = z.tuple([completionAllocation]).parse(gallery.rm_celulas_projeto);
  if (allocation.id !== other.id || allocation.updated_at !== other.updated_at
    || allocation.projeto_id !== project || other.projeto_id !== project
    || allocation.celula_id !== cell || other.celula_id !== cell) {
    throw new Error('A alocação mudou durante a consulta.');
  }
  const records = z.array(completionRecord).parse(forms.rm_registros_formulario);
  const filled = new Set(records.filter(record => record.projeto_id === project && record.celula_id === cell && record.preenchido === true)
    .map(record => record.form_id));
  const photos = z.array(completionPhoto).parse(gallery.rm_fotos);
  return {
    missingForms: [...new Set(allocation.forms_ids)].filter(form => !filled.has(form)).length,
    missingPhotos: photos.filter(photo => photo.projeto_id === project && photo.celula_id === cell
      && photo.categoria_foto === 'obrigat_ria' && !photo.lixeira && !photo.foto_url?.trim()).length,
  };
}

const statusReceipt = z.object({ celula_projeto_id: z.uuid(), projeto_id: z.uuid(), status: cellStatus });
export function confirmsCellStatus(value: unknown, expected: { allocation: string; project: string; status: CellStatus }) {
  const receipt = statusReceipt.safeParse(value);
  return receipt.success && receipt.data.celula_projeto_id === expected.allocation && receipt.data.projeto_id === expected.project
    && receipt.data.status === expected.status;
}
