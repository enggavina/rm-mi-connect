import { displayProjectNumber } from '@/shared/project-number';
import { z } from 'zod';
import { openSso, sealSso } from '../web/sso-crypto';

export const projectActivityPath = z.object({ cellId: z.uuid(), projectId: z.uuid() }).strict();
export const commentSubmission = z.object({
  proof: z.string().min(1).max(2048),
  protocol: z.uuidv4(),
  text: z.string().trim().min(1).max(10_000).refine(text => !text.includes('\u0000')),
}).strict();
export type CommentSubmission = z.infer<typeof commentSubmission>;

export const projectAllocationBinding = z.object({
  device: z.uuid(), operator: z.uuid(), workshop: z.uuid(),
  cell: z.uuid(), project: z.uuid(), allocation: z.uuid(),
}).strict();
type CommentBinding = z.infer<typeof projectAllocationBinding>;

export function issueCommentProof(expected: CommentBinding) {
  return sealSso(projectAllocationBinding.parse(expected), 'operation-comment');
}

export function matchesCommentProof(proof: string, expected: CommentBinding) {
  try {
    const value = projectAllocationBinding.parse(openSso(proof, 'operation-comment'));
    return Object.keys(value).every(key => value[key as keyof CommentBinding] === expected[key as keyof CommentBinding]);
  } catch {
    return false;
  }
}

const scopeRow = z.object({ id: z.uuid(), projeto_id: z.uuid(), celula_id: z.uuid(),
  created_at: z.iso.datetime({ offset: true }) });
const comment = scopeRow.extend({ evento: z.string(), cadastrado_por_id: z.uuid().nullish() });
const approval = scopeRow.extend({ status_aprovacao: z.string(), aprovador_id: z.uuid().nullish(),
  data_aprovacao: z.iso.datetime({ offset: true }).nullish() });
const actor = z.object({ id: z.uuid(), nome: z.string().nullish() });
const project = z.object({ numero: z.string().nullish() });
const allocation = z.object({ id: z.uuid(), numero_projeto: z.string().nullish() });

type ActivityTables = Partial<Record<'rm_comentarios' | 'rm_logs_aprovacao' | 'rm_users' | 'rm_projetos' | 'rm_celulas_projeto', unknown>>;

function namedRows<T extends z.infer<typeof scopeRow>>(rows: T[], tables: ActivityTables, cell: string, projectId: string) {
  if (rows.some(row => row.projeto_id !== projectId || row.celula_id !== cell)) {
    throw new Error('A atividade não corresponde à alocação consultada.');
  }
  return new Map(z.array(actor).parse(tables.rm_users).map(user => [user.id, user.nome]));
}

export function commentTimeline(tables: ActivityTables, cell: string, projectId: string) {
  const values = z.array(comment).parse(tables.rm_comentarios);
  const users = namedRows(values, tables, cell, projectId);
  return values.map(row => ({ id: row.id, text: row.evento, at: row.created_at,
    author: users.get(row.cadastrado_por_id ?? '') || 'Autor registrado' }))
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at) || b.id.localeCompare(a.id));
}

export function approvalsTimeline(tables: ActivityTables, cell: string, projectId: string) {
  const values = z.array(approval).parse(tables.rm_logs_aprovacao);
  const users = namedRows(values, tables, cell, projectId);
  return values.map(row => ({ id: row.id, status: row.status_aprovacao, at: row.data_aprovacao || row.created_at,
    author: users.get(row.aprovador_id ?? '') || 'Aprovador registrado' }))
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at) || b.id.localeCompare(a.id));
}

export function commentTarget(tables: ActivityTables) {
  const [source] = z.tuple([project]).parse(tables.rm_projetos);
  const [target] = z.tuple([allocation]).parse(tables.rm_celulas_projeto);
  const number = source.numero || target.numero_projeto;
  return { allocation: target.id, title: displayProjectNumber(number) || 'Projeto em recebimento' };
}

const commentReceipt = z.object({ comentario_id: z.uuid(), projeto_id: z.uuid(), celula_id: z.uuid() });
export function confirmedComment(value: unknown, cell: string, projectId: string) {
  const result = commentReceipt.safeParse(value);
  return result.success && result.data.projeto_id === projectId && result.data.celula_id === cell
    ? result.data.comentario_id : null;
}
