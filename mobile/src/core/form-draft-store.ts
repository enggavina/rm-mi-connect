import { canonicalJson } from './sync-policy';
import type { InspectionIssue } from './inspection-pending';
import type { Answer, Row } from './types';

export const FORM_DRAFT_STATE_DDL = `
CREATE TABLE IF NOT EXISTS local_form_draft_state (
  draft_id TEXT PRIMARY KEY REFERENCES local_form_drafts(draft_id) ON DELETE CASCADE,
  workshop_id TEXT,
  definition TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  local_revision INTEGER NOT NULL DEFAULT 0 CHECK(local_revision >= 0)
);
CREATE TABLE IF NOT EXISTS local_form_draft_remote (
  draft_id TEXT PRIMARY KEY REFERENCES local_form_drafts(draft_id) ON DELETE CASCADE,
  remote_revision INTEGER NOT NULL DEFAULT 0,
  synced_local_revision INTEGER NOT NULL DEFAULT -1,
  pending TEXT,
  conflict INTEGER NOT NULL DEFAULT 0 CHECK(conflict IN (0,1))
);
CREATE TABLE IF NOT EXISTS local_form_draft_issues (
  draft_id TEXT PRIMARY KEY REFERENCES local_form_drafts(draft_id) ON DELETE CASCADE,
  reason TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS local_form_draft_conflicts (
  id TEXT PRIMARY KEY,
  draft_id TEXT NOT NULL,
  revision INTEGER NOT NULL,
  workshop_id TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  project_id TEXT NOT NULL,
  cell_id TEXT NOT NULL,
  form_id TEXT NOT NULL,
  saved_at TEXT NOT NULL,
  snapshot TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS local_form_draft_conflicts_scope
  ON local_form_draft_conflicts(workshop_id,actor_id,project_id,cell_id,form_id,saved_at DESC);
CREATE TABLE IF NOT EXISTS local_form_draft_outbox_reviews (
  protocol TEXT PRIMARY KEY REFERENCES local_rpc_outbox(id) ON DELETE CASCADE,
  reason TEXT NOT NULL,
  recorded_at TEXT NOT NULL
);`;

export const FORM_DRAFT_CONFLICT_LABEL = 'Conflito com o servidor. As respostas do dispositivo foram preservadas.';

export interface FormDraftDefinition {
  model: string;
  modelVersion: string;
  equipment: string | null;
  questions: Row[];
  items: Row[];
}

export interface FormDraftState {
  workshop_id: string | null;
  definition: FormDraftDefinition;
  updated_at: string;
  local_revision: number;
  remote?: FormDraftRemoteState;
}

export interface FormDraftSave {
  action: 'save'; draftId: string; submissionId: string; expectedRevision: number;
  saveId: string; startedAt: string; equipmentId: string | null; answers: Answer[];
  modelStamp: ReturnType<typeof formDraftStamp>;
}

export interface FormDraftRemoteState {
  remote_revision: number;
  synced_local_revision: number;
  pending: string | null;
  conflict: number;
  reason?: InspectionIssue;
}

export interface PendingFormDraftSave { localRevision: number; command: FormDraftSave }

export const FORM_DRAFT_REMOTE_SQL = `SELECT remote_revision,synced_local_revision,pending,conflict,i.reason
  FROM local_form_draft_remote r LEFT JOIN local_form_draft_issues i USING(draft_id) WHERE r.draft_id=?`;

export const PRIOR_FORM_SUBMISSION_SQL = `SELECT o.id FROM local_rpc_outbox o
  WHERE o.rpc_name='rm_submit_form_inspection_v1' AND (o.id<>? OR ? IS NULL)
  AND json_extract(o.params_json,'$.p_projeto_id')=? AND json_extract(o.params_json,'$.p_celula_id')=?
  AND json_extract(o.params_json,'$.p_form_id')=? AND NOT EXISTS (
    SELECT 1 FROM local_form_draft_outbox_reviews r
    JOIN local_queue_meta m ON m.id=r.protocol
    JOIN local_form_draft_conflicts c ON c.draft_id=m.draft_id AND c.actor_id=m.actor_id AND c.workshop_id=m.workshop_id
    WHERE r.protocol=o.id
      AND c.project_id=json_extract(o.params_json,'$.p_projeto_id')
      AND c.cell_id=json_extract(o.params_json,'$.p_celula_id')
      AND c.form_id=json_extract(o.params_json,'$.p_form_id')
  ) LIMIT 1`;

export function formDraftStamp(definition: FormDraftDefinition) {
  return { form: definition.modelVersion, questions: Object.fromEntries(definition.questions.map(row => [row.id, row.updated_at])),
    items: Object.fromEntries(definition.items.map(row => [row.id, row.updated_at])) };
}

export function formDraftDefinition(form: Row, questions: readonly Row[], items: readonly Row[], equipment: string | null): FormDraftDefinition {
  const byId = (a: Row, b: Row) => a.id < b.id ? -1 : a.id === b.id ? 0 : 1;
  const matching = questions.filter(question => question.form_id === form.id).sort(byId);
  const ids = new Set(matching.map(question => question.id));
  return { model: form.id, modelVersion: String(form.updated_at ?? form.id), equipment,
    questions: matching, items: items.filter(item => ids.has(item.questao_id)).sort(byId) };
}

export function inheritedAnswersMatch(answers: readonly Answer[], definition: FormDraftDefinition): boolean {
  const questions = new Map(definition.questions.map(question => [question.id, question]));
  return answers.every(answer => {
    const question = questions.get(answer.questao_id);
    return !!question && answer.tipo === question.tipo && answer.enunciado === question.enunciado
      && Number(answer.indice) === Number(question.indice) && (answer.itens_questoes_ids ?? []).every(id =>
        definition.items.some(item => item.id === id && item.questao_id === question.id));
  });
}

export function sameFormDraftContent(saved: FormDraftDefinition, current: FormDraftDefinition) {
  const questions = (value: FormDraftDefinition) => value.questions.map(question => {
    const { id, tipo, subtipo, enunciado, subtitulo, indice, dimensoes, tag, obrigatorio, colaborador_filtro_perfil } = question;
    return { id, tipo, subtipo, enunciado, subtitulo, indice, dimensoes, tag, obrigatorio, colaborador_filtro_perfil };
  });
  const options = (value: FormDraftDefinition) => value.items.map(({ id, questao_id, indice, descricao }) => ({ id, questao_id, indice, descricao }));
  return saved.model === current.model && saved.equipment === current.equipment
    && canonicalJson(questions(saved)) === canonicalJson(questions(current))
    && canonicalJson(options(saved)) === canonicalJson(options(current));
}

export function assertFormDraftDefinition(saved: FormDraftDefinition, current: FormDraftDefinition) {
  if (!sameFormDraftContent(saved, current) || canonicalJson(formDraftStamp(saved)) !== canonicalJson(formDraftStamp(current))) {
    throw new Error('O modelo ou o equipamento mudou durante o preenchimento. O rascunho foi preservado para conferência.');
  }
}

export interface FormDraftReservation {
  draftId: string;
  actor: string;
  revision: number;
}

export function assertFormDraftReservation(expected: FormDraftReservation, row: {
  operador_id: string; status: string; local_revision: number | null;
} | null) {
  if (!row || row.operador_id !== expected.actor || row.status !== 'in_progress' || row.local_revision !== expected.revision) {
    throw new Error('O rascunho mudou durante a confirmação. Confira as respostas antes de enviar.');
  }
}

export async function removeConfirmedInspectionDraft(db: { runAsync(sql: string, ...params: string[]): Promise<unknown> },
  draftId: string, protocol: string, actor: string) {
  await db.runAsync(`DELETE FROM local_form_drafts
    WHERE draft_id=? AND client_submission_id=? AND operador_id=? AND status='ready_to_sync'`, draftId, protocol, actor);
}
