import type { FormTemplateQuestion } from '../web/form-template-policy';
import { isReportAnswerType, type ReportBinding } from './authoring';

type Position = { row: number; column: number };
type WordLink = { field: string; cell?: Position; column?: number; as?: 'text' | 'number' | 'image' };
type WordFields = { fields: string[]; mapping: Record<string, WordLink | null> };
type Questions = Map<string, FormTemplateQuestion[]>;
type Target = {
  link: WordLink;
  kind: 'scalar' | 'photo' | 'table';
  binding: ReportBinding;
  question?: FormTemplateQuestion;
  tag?: string;
};

function normalized(tag: string) {
  return tag.trim().normalize('NFC').toLowerCase();
}

export function boundFormIds(bindings: ReportBinding[]) {
  return [...new Set(bindings.flatMap(binding =>
    binding.kind === 'answer' || binding.kind === 'measurements' ? [binding.formId] : []))];
}

export function suggestWordBindings(word: WordFields, bindings: ReportBinding[], forms: Questions) {
  const byTag = new Map<string, Map<string, Target>>();
  const byLink = new Map<string, Target>();
  const byForm = new Map([...forms].map(([id, questions]) => [id, new Map(questions.map(question => [question.id, question]))]));
  const key = (link: WordLink) => JSON.stringify([link.field, link.cell?.row, link.cell?.column]);
  const add = (target: Target, tags: (string | null | undefined)[]) => {
    const id = key(target.link);
    byLink.set(id, target);
    for (const tag of new Set(tags.filter((value): value is string => Boolean(value)).map(normalized))) {
      const matches = byTag.get(tag) ?? new Map<string, Target>();
      matches.set(id, target);
      byTag.set(tag, matches);
    }
  };
  const source = (target: Target) => ({
    origem: target.binding.kind,
    ...('cellId' in target.binding ? { celula: target.binding.cellId } : {}),
    ...('formId' in target.binding ? { formulario: target.binding.formId } : {}),
    ...(target.question ? { pergunta: target.question.id, enunciado: target.question.enunciado,
      tag: target.question.tag, tipo: target.question.tipo, unidade: target.question.dimensoes } : {}),
    ...(target.tag ? { tag: target.tag } : {}),
  });

  for (const binding of bindings) {
    const link = { field: binding.field };
    if (binding.kind === 'answer') {
      const question = binding.questionId ? byForm.get(binding.formId)?.get(binding.questionId) : undefined;
      const supported = question ? isReportAnswerType(question.tipo) : Boolean(binding.formField);
      add({ link, question, binding, kind: 'scalar' }, supported ? [binding.field, question?.tag] : []);
    } else if (binding.kind === 'photo') {
      add({ link: { ...link, as: 'image' }, binding, kind: 'photo' }, [binding.field]);
    } else if (binding.kind === 'project' || binding.kind === 'stageApproval') {
      add({ link, binding, kind: 'scalar' }, [binding.field]);
    } else {
      add({ link, binding, kind: 'table' }, []);
      if (binding.kind !== 'measurements') continue;
      const rows = binding.formRows ?? binding.checklistRows?.map(row => [
        row.label, { questionId: row.answerQuestionId }, { questionId: row.noteQuestionId },
      ]);
      rows?.forEach((fields, row) => fields.forEach((entry, column) => {
        if (typeof entry === 'string') return;
        const target = { link: { ...link, cell: { row, column } }, binding, kind: 'scalar' as const };
        if ('legacyTag' in entry) {
          const question = byForm.get(binding.formId)?.values();
          const tagged = question && [...question].filter(item => item.tag && normalized(item.tag) === entry.legacyTag);
          add({ ...target, tag: entry.legacyTag, question: tagged?.length === 1 ? tagged[0] : undefined },
            [entry.legacyTag, ...(entry.legacyAliases ?? [])]);
        } else if ('questionId' in entry) {
          const question = byForm.get(binding.formId)?.get(entry.questionId);
          add({ ...target, question }, question && isReportAnswerType(question.tipo) ? [question.tag] : []);
        } else {
          add(target, []);
        }
      }));
    }
  }

  const proposals: [string, WordLink][] = [];
  const tags = word.fields.map(tag => {
    if (Object.hasOwn(word.mapping, tag)) {
      const link = word.mapping[tag];
      if (!link) return { tag, status: 'dispensado' };
      const field = byLink.get(key({ field: link.field }));
      const target = link.cell ? byLink.get(key(link)) : field;
      const invalidCell = link.cell && !target && (field?.binding.kind !== 'measurements'
        || Boolean(field.binding.formRows || field.binding.checklistRows));
      const issue = !field ? 'Campo removido da versão de fontes.'
        : (link.cell || link.column !== undefined) && field.kind !== 'table' ? 'O campo vinculado não é uma tabela.'
        : invalidCell ? 'Não há uma fonte mapeada nesta posição da tabela. Confira a célula.'
        : target?.question && !isReportAnswerType(target.question.tipo) ? 'O tipo da pergunta não fornece uma resposta de texto ou número.'
        : link.as === 'image' && (target?.kind === 'scalar' || link.column !== undefined) ? 'O vínculo não aponta para uma imagem.'
        : target?.kind === 'photo' && link.as !== 'image' ? 'Use o formato de imagem para a foto individual.'
        : link.as === 'number' && target?.question && !['numero', 'texto_curto'].includes(target.question.tipo)
          ? 'Confira o formato numérico para este tipo de pergunta.' : undefined;
      return { tag, status: issue ? 'revisar' : 'vinculado', vinculo: link,
        ...(target ? { fonte: source(target) } : {}), ...(issue ? { motivo: issue } : {}) };
    }
    const candidates = byTag.get(normalized(tag));
    if (!candidates?.size) return { tag, status: 'sem_vinculo' };
    if (candidates.size === 1) {
      const [target] = candidates.values();
      proposals.push([tag, target.link]);
      return { tag, status: 'sugerido', vinculo: target.link, fonte: source(target) };
    }
    return { tag, status: 'ambiguo', total_candidatos: candidates.size,
      candidatos: [...candidates.values()].slice(0, 10).map(target => ({ vinculo: target.link, fonte: source(target) })) };
  });
  return { tags, vinculos_sugeridos: Object.fromEntries(proposals) };
}

export function compareWordFormVersion(bindings: ReportBinding[], word: WordFields, formId: string,
  previous: FormTemplateQuestion[], next: FormTemplateQuestion[]) {
  const originals = new Map(previous.map(question => [question.id, question]));
  const byTag = new Map<string, FormTemplateQuestion[]>();
  for (const question of next) {
    if (!question.tag?.trim()) continue;
    const tag = normalized(question.tag);
    const matches = byTag.get(tag) ?? [];
    matches.push(question);
    byTag.set(tag, matches);
  }
  return bindings.flatMap(binding => {
    if ((binding.kind !== 'answer' && binding.kind !== 'measurements') || binding.formId !== formId) return [];
    const wordTags = word.fields.filter(tag => word.mapping[tag]?.field === binding.field);
    const sources = new Map<string, { id?: string; tag?: string; aliases?: string[] }>();
    const question = (id: string) => sources.set(id, { id, tag: originals.get(id)?.tag ?? undefined });
    if (binding.kind === 'answer' && binding.questionId) question(binding.questionId);
    if (binding.kind === 'measurements') {
      binding.questionIds?.forEach(question);
      binding.checklistRows?.forEach(row => { question(row.answerQuestionId); question(row.noteQuestionId); });
      for (const cell of binding.formRows?.flat() ?? []) {
        if (typeof cell === 'string') continue;
        if ('questionId' in cell) question(cell.questionId);
        else if ('questionIds' in cell) cell.questionIds.forEach(question);
        else sources.set(cell.legacyTag, { tag: cell.legacyTag, aliases: cell.legacyAliases });
      }
    }
    const perguntas = [...sources.values()].map(item => {
      const tags = [item.tag, ...(item.aliases ?? [])].filter((tag): tag is string => Boolean(tag));
      const matches = [...new Set(tags.flatMap(tag => byTag.get(normalized(tag)) ?? []))];
      const before = item.id ? originals.get(item.id) : undefined;
      const base = { tag: item.tag ?? null, pergunta_origem: item.id ?? null };
      if (matches.length !== 1) return { ...base, status: !tags.length ? 'sem_tag'
        : matches.length ? 'tag_ambigua' : 'tag_ausente', candidatas: matches.slice(0, 10).map(match => match.id) };
      const [after] = matches;
      const changes: string[] = [];
      if (before) {
        if (before.tipo !== after.tipo || before.subtipo !== after.subtipo) changes.push('tipo');
        if (before.dimensoes !== after.dimensoes) changes.push('unidade');
        if (before.obrigatorio !== after.obrigatorio) changes.push('obrigatoriedade');
        if (JSON.stringify(before.items.map(item => item.descricao).sort())
          !== JSON.stringify(after.items.map(item => item.descricao).sort())) changes.push('opcoes');
      }
      return { ...base, status: changes.length ? 'revisar' : before ? 'correspondente' : 'revisar_origem_historica',
        pergunta_nova: after.id, alteracoes: changes, tipo_origem: before?.tipo ?? null,
        tipo_novo: after.tipo, unidade_origem: before?.dimensoes ?? null, unidade_nova: after.dimensoes };
    });
    return [{ campo: binding.field, celula: binding.cellId, tags_word: wordTags, perguntas }];
  });
}
