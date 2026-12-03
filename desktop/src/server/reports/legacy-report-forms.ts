import { measurementCode } from '../../shared/measurement-units';
import { z } from 'zod';
import { reportLegacyAnswerTag } from './authoring';
import { ReportCatalogError } from './catalog';
import { reportDatabase } from './database';
import { legacyReportId, openLegacyReportProject } from './legacy-report-client';
import { stableReportId } from './legacy-report-gallery';
import type { ProjectReportSources } from './project-sources';

const dateTime = z.iso.datetime({ offset: true });
const text = z.string().nullish();
const occurrenceSchema = z.object({ _id: legacyReportId, ProjetoRM: legacyReportId, Celula: legacyReportId, Form: legacyReportId,
  Numero_ProjetoRM: text, Preenchido: z.literal(true), Respostas: z.array(legacyReportId).max(1200).default([]), Status: text,
  'Created Date': dateTime, 'Modified Date': dateTime, Data_Conclusao: dateTime.nullish(), 'Data Revisao': dateTime.nullish(),
});
const answerSchema = z.object({ _id: legacyReportId, Registro_Formulario: legacyReportId,
  Questao: legacyReportId.nullish(), Tag: text, Tipo: text, 'Dimensões': text, Enunciado: text, Resposta: text,
  Itens: z.array(z.string()).nullish(), 'Itens Questoes': z.array(legacyReportId).nullish(),
  'Date Inicio': text, 'Data Fim': text, Hora: text, 'Modified Date': dateTime,
});
type Form = ProjectReportSources['records'][number];
type LegacyProject = NonNullable<Awaited<ReturnType<typeof openLegacyReportProject>>>;
type LegacyOptions = Awaited<ReturnType<typeof loadOptions>>;

function invalidSource() {
  return new ReportCatalogError(409, 'Não foi possível confirmar a ocorrência ou os vínculos das respostas no Bubble.');
}

function tag(value: string | null | undefined) {
  return reportLegacyAnswerTag.safeParse(value?.replace(/^[{}\s]+|[{}\s]+$/g, '').toLowerCase()).data;
}

async function loadOptions() {
  const { data, error } = await reportDatabase().from('rm_option_sets').select('option_set_key,option_key,bubble_display')
    .in('option_set_key', ['tipo_quest_o', 'dimensoes']);
  if (error) throw new ReportCatalogError(503, 'Não foi possível conferir os tipos e unidades do acervo legado.');
  const options = new Map<string, string | null>();
  for (const item of data ?? []) {
    const set = item.option_set_key;
    const key = item.option_key;
    if (typeof key !== 'string') continue;
    options.set(`${set}:${key}`, key);
    if (typeof item.bubble_display === 'string') {
      const label = `${set}:${item.bubble_display}`;
      options.set(label, options.has(label) && options.get(label) !== key ? null : key);
    }
  }
  return options;
}

export function legacyFormAnswers(project: string, model: NonNullable<Form['legacy']>, id: string, raw: unknown[],
  expected: string[], historical: Set<string>, options: LegacyOptions): Form['answers'] {
  const linked = new Set(expected);
  if (linked.size !== expected.length) throw invalidSource();
  const byId = new Map(model.questions.filter(q => q.bubbleId).map(q => [q.bubbleId, q]));
  const byTag = new Map<string, typeof model.questions[number] | null>();
  for (const question of model.questions) {
    const key = tag(question.tag);
    if (key) byTag.set(key, byTag.has(key) ? null : question);
  }
  const answers: Form['answers'] = [];
  const mapped = new Set<string>();
  for (const item of raw) {
    const parsed = answerSchema.safeParse(item);
    if (!parsed.success || parsed.data.Registro_Formulario !== id || !linked.delete(parsed.data._id)) throw invalidSource();
    const source = parsed.data;
    const key = tag(source.Tag);
    const question = source.Questao ? byId.get(source.Questao) : key ? byTag.get(key) : undefined;
    const historicalTag = !question && !source.Questao && key && historical.has(key) ? key : undefined;
    if (!question && !historicalTag) continue;
    const binding = question?.id ?? historicalTag!;
    if (mapped.has(binding)) throw invalidSource();
    mapped.add(binding);
    const items = source.Itens?.length ? source.Itens : (source['Itens Questoes'] ?? []).map(value => question?.items[value]);
    const type = source.Tipo ? options.get(`tipo_quest_o:${source.Tipo}`) : question?.type;
    const rawUnit = source['Dimensões'];
    const catalogUnit = rawUnit ? options.get(`dimensoes:${rawUnit}`) : undefined;
    const unit = rawUnit ? catalogUnit === undefined ? measurementCode(rawUnit) : catalogUnit : question?.unit;
    const recognized = Boolean(type) && (!source['Dimensões'] || Boolean(unit)) && items.every(value => value !== undefined);
    answers.push({ id: stableReportId(['bubble-answer', project, source._id]), bubbleId: source._id,
      question_id: question?.id ?? null, ...(historicalTag ? { legacy_tag: historicalTag } : {}),
      label: source.Enunciado ?? question?.label ?? null, type: recognized ? type ?? null : null,
      answer: source.Resposta ?? null, items: items.filter((value): value is string => value !== undefined),
      date: source['Date Inicio'] ?? null, end_date: source['Data Fim'] ?? null, time: source.Hora ?? null,
      unit: unit ?? null, updated_at: new Date(source['Modified Date']).toISOString(),
    });
  }
  if (linked.size) throw invalidSource();
  return answers;
}

async function readForm(project: ProjectReportSources['project'], legacy: LegacyProject, form: Form,
  upper: string, historical: Set<string>, options: LegacyOptions): Promise<Form> {
  const model = form.legacy;
  if (!model || !legacyReportId.safeParse(model.form).success || !legacyReportId.safeParse(model.cell).success) return form;
  const clauses = ['ProjetoRM', 'Celula', 'Form', 'Preenchido'].map((key, i) => ({
    key, constraint_type: 'equals', value: [legacy.project, model.cell, model.form, true][i],
  }));
  const start = '1970-01-01T00:00:00.000Z';
  const occurrences: z.infer<typeof occurrenceSchema>[] = [];
  for await (const page of legacy.bubble.pages('registro_formulario', start, upper, clauses)) {
    for (const item of page) {
      const row = occurrenceSchema.safeParse(item);
      if (!row.success || row.data.ProjetoRM !== legacy.project || row.data.Form !== model.form || row.data.Celula !== model.cell
        || (row.data.Numero_ProjetoRM && row.data.Numero_ProjetoRM !== project.numero)) throw invalidSource();
      occurrences.push(row.data);
    }
    if (occurrences.length > 150) throw invalidSource();
  }
  const submitted = occurrences.sort((a, b) => Date.parse(b.Data_Conclusao ?? b['Created Date']) - Date.parse(a.Data_Conclusao ?? a['Created Date'])
    || Date.parse(b['Created Date']) - Date.parse(a['Created Date']) || b._id.localeCompare(a._id))[0];
  if (!submitted?.Respostas.length) return form;
  const raw: unknown[] = [];
  for await (const page of legacy.bubble.pages('respostas', start, upper,
    [{ key: 'Registro_Formulario', constraint_type: 'equals', value: submitted._id }])) {
    raw.push(...page);
    if (raw.length > submitted.Respostas.length) throw invalidSource();
  }
  const answers = legacyFormAnswers(project.id, model, submitted._id, raw, submitted.Respostas, historical, options);
  const latest = occurrenceSchema.safeParse(await legacy.bubble.get('registro_formulario', submitted._id));
  if (!latest.success || latest.data.ProjetoRM !== legacy.project || latest.data.Celula !== model.cell || latest.data.Form !== model.form
    || latest.data['Modified Date'] !== submitted['Modified Date']) throw invalidSource();
  return { ...form, answers, submitted: { id: stableReportId(['bubble-form', project.id, submitted._id]), bubbleId: submitted._id,
    status: submitted.Status ?? null, updated_at: new Date(submitted['Modified Date']).toISOString(),
    reviewed_at: submitted['Data Revisao'] ? new Date(submitted['Data Revisao']).toISOString() : null } };
}

export async function loadReportLegacyForms(sources: ProjectReportSources, signal: AbortSignal) {
  const pending = sources.records.filter(form => form.legacy && !form.submitted);
  if (!pending.length || typeof sources.project.numero !== 'string') return sources.records;
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(45_000)]);
  try {
    const legacy = await openLegacyReportProject(sources.project.id, sources.project.numero, deadline);
    if (!legacy) return sources.records;
    const options = await loadOptions();
    const loaded = new Map<Form, Form>();
    const upper = new Date().toISOString();
    for (const form of pending) {
      const historical = new Set<string>();
      for (const binding of sources.blueprint.bindings) {
        if (binding.kind !== 'measurements' || binding.cellId !== form.cell_id || binding.formId !== form.form_id) continue;
        for (const cell of binding.formRows?.flat() ?? []) {
          if (cell && typeof cell === 'object' && 'legacyTag' in cell) {
            for (const key of [cell.legacyTag, ...(cell.legacyAliases ?? [])]) historical.add(key);
          }
        }
      }
      loaded.set(form, await readForm(sources.project, legacy, form, upper, historical, options));
    }
    return sources.records.map(form => loaded.get(form) ?? form);
  } catch (error) {
    if (error instanceof ReportCatalogError) throw error;
    throw new ReportCatalogError(503, 'O acervo de formulários do Bubble está indisponível para conferência.');
  }
}
