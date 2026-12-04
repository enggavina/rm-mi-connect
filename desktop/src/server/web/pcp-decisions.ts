import { z } from 'zod';
import { requireWebUser } from './auth';
import { hasWebCapability } from './auth-policy';
import { pageNumber, uuid } from './policy';
import { readWorkshopOperations } from './workshop-operation-reader';

const date = z.iso.date(), count = z.number().int().nonnegative();
export const pcpDecisionReason = z.enum(['overdue','delivery_risk','blocked','resource_conflict','approval','missing_dates','missing_owner','missing_estimate','missing_booking']);
const optionalText = z.string().nullable();
const triage = z.object({
  today: date, through: date, page: count, total: count,
  coverage: z.object({ open: count, window: count, missing_dates: count, missing_owner: count, missing_estimate: count, reserved: count }),
  cells: z.array(z.object({ id: uuid, name: z.string() })),
  rows: z.array(z.object({ id: uuid, project: uuid, cell: uuid, cell_name: z.string(), number: optionalText, project_name: optionalText,
    owner: optionalText, committed: date.nullable(), forecast: date.nullable(), due: date.nullable(), reasons: z.array(pcpDecisionReason).min(1),
    block_reason: optionalText, resource: optionalText, approval: uuid.nullable() })).max(25),
});

export async function getPcpDecisions(cell: unknown, page: unknown, reason: unknown) {
  const session = await requireWebUser(['em.projects.read', 'em.planning.read']);
  const read = await readWorkshopOperations(session);
  const filters = { page: pageNumber(page), reason: pcpDecisionReason.safeParse(reason).data ?? null, cell: uuid.safeParse(cell).data ?? null, approvals: hasWebCapability(session, 'em.approvals.read') };
  const result = read ? await read('pcp_decisions', filters) :
    await session.client.rpc('rm_legacy_pcp_decisions_v1', { p_filters: filters }).then(reply => {
      if (reply.error) throw new Error('Não foi possível consultar as decisões do PCP.');
      return reply.data;
    });
  const data = triage.parse(result);
  if (data.page !== filters.page || data.total > data.coverage.open || data.coverage.reserved > data.coverage.window
    || data.coverage.window > data.coverage.open || new Set(data.rows.map(row => row.id)).size !== data.rows.length
    || data.rows.some(row => (filters.cell && row.cell !== filters.cell) || (filters.reason && !row.reasons.includes(filters.reason)) || (!filters.approvals && row.approval))) {
    throw new Error('Não foi possível confirmar o escopo das decisões do PCP.');
  }
  return { ...data, cell: filters.cell, reason: filters.reason };
}
