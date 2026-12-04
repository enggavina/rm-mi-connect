import { displayProjectNumber } from '@/shared/project-number';
import { z } from 'zod';
import { movementOptionsSchema, movementRecordSchema } from '../web/stage-approval-policy';
import { cellStatuses } from '../web/cell-statuses';
import { openSso, sealSso } from '../web/sso-crypto';
import { projectAllocationBinding } from './project-activity';

const action = z.enum(['liberar', 'retornar', 'aprovar']);
const stageStatus = z.enum(['nulo', 'aprovado', 'reprovado']);
const status = z.enum(cellStatuses);
const date = z.iso.datetime({ offset: true });
const stage = z.object({
  id: z.uuid(), trigger: status.nullable(), status: stageStatus.nullable(),
  movementOptions: movementOptionsSchema.optional(), destination: z.string().nullable(), decidedBy: z.string().nullable(), decidedAt: date.nullable(), actions: z.array(action).max(2),
});
const scope = z.object({ workshopId: z.uuid(), operatorId: z.uuid(), projectId: z.uuid(), cellId: z.uuid() });
const snapshot = scope.extend({
  allocationId: z.uuid(),
  number: z.string().nullable(), cell: z.string(), cellStatus: status.nullable(), available: z.boolean(),
  stages: z.array(stage), history: z.array(z.object({ id: z.uuid(), status: stageStatus, at: date, author: z.string().nullable(), movement: movementRecordSchema.nullish() })),
});

export const stageApprovalSubmission = z.object({
  stageId: z.uuid(), action, protocol: z.uuidv4(), proof: z.string().min(1).max(2048),
  note: z.string().trim().min(1).max(10_000).refine(value => !value.includes('\u0000')).nullable(),
}).strict().refine(value => value.action !== 'retornar' || value.note !== null);
export type StageApprovalSubmission = z.infer<typeof stageApprovalSubmission>;

const version = z.string().regex(/^[a-f0-9]{32}$/).optional();
const binding = projectAllocationBinding.extend({ stage: z.uuid(), actions: z.array(action).min(1).max(2),
  movementVersions: z.object({ liberar: version, retornar: version, aprovar: version }).optional(),
});

type Target = Omit<z.infer<typeof projectAllocationBinding>, 'allocation'>;

const matchesScope = (value: z.infer<typeof scope>, target: Target) =>
  value.workshopId === target.workshop && value.operatorId === target.operator && value.projectId === target.project && value.cellId === target.cell;

const formCounts = scope.extend({ formCount: z.number().int().nonnegative(), revisions: z.number().int().nonnegative() });

export function summaryFormCounts(value: unknown, target: Target) {
  const result = formCounts.parse(value);
  return matchesScope(result, target) ? { formCount: result.formCount, revisions: result.revisions } : null;
}

export function stageApprovalEntry(value: unknown, target: Target) {
  const parsed = snapshot.parse(value);
  if (!matchesScope(parsed, target)) return null;
  return {
    cell: parsed.cell, cellStatus: parsed.cellStatus, available: parsed.available, operatorId: parsed.operatorId,
    title: displayProjectNumber(parsed.number) || 'Projeto em recebimento',
    stages: parsed.stages.map(item => ({ ...item, proof: item.actions.length && parsed.available
      ? sealSso(binding.parse({ ...target, allocation: parsed.allocationId, stage: item.id, actions: item.actions, movementVersions: item.movementOptions && Object.fromEntries(item.actions.map(option => {
        const movement = item.movementOptions?.[option];
        return [option, movement?.kind !== 'invalid' ? movement?.version : undefined];
      })) }), 'operation-approval') : null,
    })),
    history: parsed.history,
  };
}
export type StageApprovalEntry = NonNullable<ReturnType<typeof stageApprovalEntry>>;

export function readStageApprovalProof(input: StageApprovalSubmission, target: Target) {
  try {
    const proof = binding.parse(openSso(input.proof, 'operation-approval'));
    return (Object.keys(target) as (keyof Target)[]).every(key => target[key] === proof[key])
      && proof.stage === input.stageId.toLowerCase() && proof.actions.includes(input.action) ? proof : null;
  } catch {
    return null;
  }
}

const receipt = z.object({ aprovacao_etapa_id: z.uuid(), projeto_id: z.uuid(), acao: action, novo_status_etapa: z.enum(['aprovado', 'reprovado']) });

export function confirmedStageApproval(value: unknown, expected: StageApprovalSubmission, project: string) {
  const result = receipt.safeParse(value);
  if (!result.success || result.data.projeto_id !== project || result.data.aprovacao_etapa_id !== expected.stageId.toLowerCase()
    || result.data.acao !== expected.action || result.data.novo_status_etapa !== (expected.action === 'retornar' ? 'reprovado' : 'aprovado')) return null;
  return { protocol: expected.protocol, stageId: result.data.aprovacao_etapa_id, status: result.data.novo_status_etapa, action: result.data.acao };
}
export type StageApprovalReceipt = NonNullable<ReturnType<typeof confirmedStageApproval>>;
