import { z } from 'zod';
import { executionKindSchema, executionMinutesSchema, executionPauseReasonSchema, executionStateSchema,
  executionTimestampSchema } from '../web/execution-policy';
import { openSso, sealSso } from '../web/sso-crypto';
import { projectActivityPath, projectAllocationBinding } from './project-activity';

export const executionPath = projectActivityPath.extend({ allocationId: z.uuid() });
export type ExecutionPath = z.infer<typeof executionPath>;
const uuid = z.uuid();
const date = executionTimestampSchema;
const nullableText = z.string().nullable();
const stage = z.object({
  id: uuid, project_id: uuid, cell_id: uuid, numero_projeto: nullableText, cell_name: nullableText,
  status: nullableText, retired: z.boolean(), project_closed: z.boolean(), visible: z.boolean(), blocked: z.boolean(),
});
const session = z.object({
  id: uuid, allocation_id: uuid, project_id: uuid, cell_id: uuid, operator_id: uuid,
  state: executionStateSchema, needs_review: z.boolean(), last_event_id: uuid.nullable(),
  last_captured_at: date.nullable(), last_received_at: date.nullable(),
  confirmed_minutes: executionMinutesSchema.nullable(), effort_source: z.enum(['operator', 'manager']).nullable(),
  clock_warning: z.boolean(),
});
const disposition = z.enum(['accepted', 'review']);
const event = z.object({
  id: uuid, session_id: uuid, operator_id: uuid, kind: executionKindSchema, disposition,
  occurred_at: date, received_at: date, pause_reason: executionPauseReasonSchema.nullable(),
  effort_minutes: executionMinutesSchema.nullable(), note: nullableText, review_reason: nullableText,
});
const review = z.object({
  id: uuid, session_id: uuid, action: z.enum(['confirm_finished', 'void']), actor_name: nullableText,
  reason: z.string(), note: nullableText, created_at: date, reported_finished_at: date.nullable(),
  effort_minutes: executionMinutesSchema.nullable(),
});
const total = z.number().int().nonnegative();

export const executionSnapshot = z.object({
  as_of: date, operator_id: uuid, allocation: stage, session: session.nullable(), running_session: session.nullable(),
  events: z.array(event).max(200), events_total: total, events_complete: z.boolean(),
  reviews: z.array(review).max(100), reviews_total: total, reviews_complete: z.boolean(),
  review_sessions: z.array(session).max(50), review_sessions_total: total, review_sessions_complete: z.boolean(),
});
export type ExecutionSnapshot = z.infer<typeof executionSnapshot>;
export type ExecutionEntry = { snapshot: ExecutionSnapshot; proof: string };

export const executionSubmission = z.object({
  proof: z.string().min(1).max(2048), protocol: z.uuidv4(), kind: executionKindSchema,
  session: uuid, previous: uuid.nullable(), occurredAt: date.refine(value =>
    value.slice(0, 4) >= '1900' && value.slice(0, 4) <= '2200' && Number.isFinite(Date.parse(value))),
  reason: executionPauseReasonSchema.nullable(),
  note: z.string().trim().min(1).max(1000).refine(value => !value.includes('\u0000')).nullable(),
  minutes: executionMinutesSchema.nullable(),
}).strict().refine(value => (value.kind === 'start') === (value.previous === null)
  && (value.kind === 'pause') === (value.reason !== null)
  && (value.kind === 'finish' || value.minutes === null)
  && (value.reason !== 'outro' || (value.note?.length ?? 0) >= 3));
export type ExecutionSubmission = z.infer<typeof executionSubmission>;

const binding = projectAllocationBinding.extend({ session: uuid.nullable(), previous: uuid.nullable() });
type Target = z.infer<typeof projectAllocationBinding>;

export function executionEntry(value: unknown, target: Target): ExecutionEntry | null {
  const snapshot = executionSnapshot.parse(value);
  const { allocation, session, running_session, events, reviews, review_sessions } = snapshot;
  if (allocation.id !== target.allocation || allocation.project_id !== target.project || allocation.cell_id !== target.cell
    || snapshot.operator_id !== target.operator) return null;
  const belongsToStage = (row: NonNullable<ExecutionSnapshot['session']>) =>
    row.allocation_id === target.allocation && row.cell_id === target.cell && row.project_id === target.project
    && row.operator_id === target.operator;
  if (session && !belongsToStage(session) || running_session && running_session.operator_id !== target.operator
    || review_sessions.some(row => !belongsToStage(row))
    || events.some(row => row.session_id !== session?.id || row.operator_id !== target.operator)
    || reviews.some(row => row.session_id !== session?.id)) return null;
  const proof = sealSso(binding.parse({ ...target, session: session?.id ?? null, previous: session?.last_event_id ?? null }),
    'operation-execution');
  return { snapshot, proof };
}

export function matchesExecutionProof(input: ExecutionSubmission, target: Target) {
  try {
    const proof = binding.parse(openSso(input.proof, 'operation-execution'));
    return (Object.keys(target) as (keyof Target)[]).every(key => target[key] === proof[key])
      && (input.kind === 'start' || input.session === proof.session && input.previous === proof.previous);
  } catch {
    return false;
  }
}

const receipt = z.object({
  event_id: uuid, session_id: uuid, projeto_id: uuid, disposition, review_reason: nullableText,
  received_at: date, idempotent_replay: z.boolean(),
});
export type ExecutionReceipt = z.infer<typeof receipt>;

export function confirmedExecution(value: unknown, input: ExecutionSubmission, project: string) {
  const decoded = receipt.safeParse(value);
  if (!decoded.success) return null;
  const result = decoded.data;
  return result.event_id === input.protocol.toLowerCase() && result.session_id === input.session.toLowerCase()
    && result.projeto_id === project ? result : null;
}
