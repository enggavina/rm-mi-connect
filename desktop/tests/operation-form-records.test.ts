import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { confirmedFormRevision, formModel, formRecord, formRevisionSubmission, matchesRevisionProof, operationFormCatalog,
  operationFormRecord, prepareFormRevision, recordMedia } from '../src/server/operation/form-records';
import type { OperationProjectDetail, OperationProjectRow as Row } from '../src/server/operation/project-cache';
import { checksFormAssets, confirmedEvidenceForm, formMediaUpload, issueFormAssetReceipt, openFormPlan, prepareFormEvidence,
  preparedFormPayload, proposedForm } from '../src/server/operation/form-evidence';

const id = (value: number) => `79100000-0000-4000-8000-${String(value).padStart(12, '0')}`;
const at = '2026-11-30T12:00:00.000Z';
const row = (key: number, fields: Record<string, unknown> = {}): Row => ({ id: id(key), updated_at: at, ...fields });
const target = { device: id(11), operator: id(12), workshop: id(1), project: id(3), cell: id(4), record: id(8) };

function fixture(): OperationProjectDetail {
  const context = { projeto_id: id(3), celula_id: id(4) };
  return { mode: 'forms', workshop_id: id(1), operator_id: id(12), project_id: id(3), cell_id: id(4), cell_name: 'Célula',
    revision: 'a'.repeat(64), unchanged: false, tables: {
      rm_celulas: [row(4, { nome: 'Célula' })], rm_projetos: [row(3, { numero: '300' })],
      rm_celulas_projeto: [row(5, { ...context, forms_ids: [id(7), id(6)] })],
      rm_equipamentos: [], rm_tipos_equipamento: [], rm_clientes: [row(30, { nome: 'Cliente autorizado' })],
      rm_users: [row(31, { nome: 'Colaborador ativo', perfil: 'mobile', status: 'ativo' }),
        row(32, { nome: 'Colaborador inativo', perfil: 'mobile', status: 'inativo' })],
      rm_forms: [row(6, { titulo: 'Inspeção', ativo: true, tipo: 'inspe__o' }), row(7, { titulo: 'Peritagem', ativo: false, tipo: 'peritagem' }),
        row(99, { titulo: 'Modelo não alocado', ativo: true })],
      rm_registros_formulario: [row(8, { ...context, form_id: id(6), status: 'direcionado', codigo_text: 'REG-01' }),
        row(9, { ...context, celula_id: id(90), form_id: id(6) }), row(10, { ...context, form_id: id(99) })],
      rm_questoes: [
        row(19, { form_id: id(6), tipo: 'subt_tulo', indice: 1, enunciado: 'Medições' }),
        row(21, { form_id: id(6), tipo: 'escolha__nica', indice: 2, enunciado: 'Título atual', obrigatorio: true }),
        row(22, { form_id: id(6), tipo: 'hora', indice: 4, subtipo: 'intervalo_de_hor_rios' }),
        row(23, { form_id: id(6), tipo: 'colaborador', indice: 5, colaborador_filtro_perfil: 'mobile' }),
        row(24, { form_id: id(6), tipo: 'foto_antes_depois', indice: 6 }),
        row(25, { form_id: id(6), tipo: 'assinatura', indice: 7 }),
      ],
      rm_itens_questoes: [row(26, { questao_id: id(21), descricao: 'Conforme' }), row(27, { questao_id: id(99), descricao: 'Ausente' })],
      rm_respostas: [
        row(40, { registro_formulario_id: id(8), questao_id: id(21), tipo: 'escolha__nica', resposta: 'Original', indice: 2.5,
          enunciado: 'Título arquivado', revisar: true }),
        row(41, { registro_formulario_id: id(8), questao_id: null, tipo: 'texto_curto', resposta: 'Histórico', indice: 3.5, revisar: true }),
        row(42, { registro_formulario_id: id(8), questao_id: id(22), tipo: 'hora', revisar: true }),
        row(43, { registro_formulario_id: id(8), questao_id: id(23), tipo: 'colaborador', revisar: true }),
        row(44, { registro_formulario_id: id(8), questao_id: id(24), tipo: 'foto_antes_depois', revisar: true,
          fotos_urls: [null, 'https://example.invalid/depois.jpg'] }),
        row(45, { registro_formulario_id: id(8), questao_id: id(25), tipo: 'assinatura', assinatura_url: 'https://example.invalid/assinatura.png' }),
        row(46, { registro_formulario_id: id(9), questao_id: id(24), fotos_urls: ['https://example.invalid/outra.jpg'] }),
      ],
    } };
}

test('form list keeps inactive allocations, omits foreign records, and preserves assignment order', () => {
  const detail = fixture();
  const data = operationFormCatalog(detail);
  assert.deepEqual(data.models.map(model => [model.title, model.active]), [['Peritagem', false], ['Inspeção', true]]);
  assert.deepEqual(data.records.map(record => record.code), ['REG-01']);
  assert.equal(formRecord(detail, id(9)), null);
});

test('a submitted model links to its saved record even when a historical duplicate exists', () => {
  const detail = fixture();
  const recorded = detail.tables.rm_registros_formulario![0];
  recorded.preenchido = true;
  detail.tables.rm_registros_formulario!.push(
    row(51, { ...recorded, id: id(51), created_at: '2026-11-30T15:00:00Z' }),
    row(52, { ...recorded, id: id(52), created_at: '2026-11-30T16:00:00Z', preenchido: false }),
    row(53, { ...recorded, id: id(53), created_at: '2026-11-30T17:00:00Z', celula_id: id(90) }),
  );
  assert.equal(operationFormCatalog(detail).models.find(model => model.id === id(6))?.submittedRecordId, id(51));
  assert.equal(formModel(detail, id(6))?.submittedRecordId, id(51));
  assert.equal(formModel(detail, id(7))?.submittedRecordId, null);
  assert.ok(formRecord(detail, id(8)));
});

test('peritagem keeps only assigned models and their records in the selected project and cell', () => {
  const detail = fixture();
  const context = { projeto_id: id(3), celula_id: id(4) };
  detail.tables.rm_forms!.find(model => model.id === id(99))!.tipo = 'peritagem';
  detail.tables.rm_registros_formulario!.push(
    row(50, { ...context, form_id: id(7), status: 'direcionado', codigo_text: 'PER-01' }),
    row(51, { ...context, celula_id: id(90), form_id: id(7), codigo_text: 'PER-02' }),
    row(52, { ...context, projeto_id: id(91), form_id: id(7), codigo_text: 'PER-03' }),
  );
  const catalog = operationFormCatalog(detail, true);
  assert.deepEqual(catalog.models.map(model => [model.id, model.active]), [[id(7), false]]);
  assert.deepEqual(catalog.records.map(record => [record.code, record.status]), [['PER-01', 'direcionado']]);
  assert.equal(formRecord(detail, id(50))?.model.tipo, 'peritagem');
  assert.deepEqual(operationFormCatalog(detail).records.map(record => record.code), ['PER-01', 'REG-01']);
  detail.cell_name = 'PERITAGEM DE TRAFOS';
  detail.tables.rm_celulas![0].nome = detail.cell_name;
  detail.tables.rm_forms![0].tipo = 'teste_eletrico_inicial';
  detail.tables.rm_forms![1].tipo = null;
  const stage = operationFormCatalog(detail, true);
  assert.deepEqual(stage.models.map(model => model.id), [id(7), id(6)]);
  assert.deepEqual(stage.records.map(record => record.code), ['PER-01', 'REG-01']);
});

test('saved answers preserve original labels, nullable photo slots and orphan rows without exposing raw media references', () => {
  const key = process.env.EM_SSO_ENCRYPTION_KEY;
  process.env.EM_SSO_ENCRYPTION_KEY = Buffer.alloc(32, 6).toString('base64url');
  try {
    const detail = fixture();
    const record = formRecord(detail, id(8))!;
    const view = operationFormRecord(detail, record, target);
    assert.equal(view.sections[0].title, 'Medições');
    const [first, orphan] = view.sections[0].rows;
    assert.equal(first.title, 'Título arquivado');
    assert.equal(first.index, 2.5);
    assert.equal(orphan.editable, false);
    const photo = view.sections[0].rows.find(answer => answer.id === id(44))!;
    assert.deepEqual(photo.media, [{ slot: '1', label: 'Depois' }]);
    assert.ok(!JSON.stringify(view).includes('example.invalid'));
    assert.deepEqual(recordMedia(record, id(45), 'assinatura'), { reference: 'https://example.invalid/assinatura.png', source: 'answer_signature' });
    assert.equal(recordMedia(record, id(46), '0'), null);
    assert.ok(view.proof && matchesRevisionProof(view.proof, target, record));
    assert.equal(matchesRevisionProof(view.proof!, { ...target, operator: id(99) }, record), false);
  } finally {
    if (key === undefined) delete process.env.EM_SSO_ENCRYPTION_KEY;
    else process.env.EM_SSO_ENCRYPTION_KEY = key;
  }
});

test('scalar revision builds the Android payload and rejects foreign choices, disabled collaborators and media fields', () => {
  const detail = fixture();
  const record = formRecord(detail, id(8))!;
  const field = (question: number, values: Record<string, unknown>) => ({ question: id(question), na: false, text: '', choices: [],
    start: null, end: null, ...values });
  const parse = (...fields: unknown[]) => formRevisionSubmission.parse({ proof: 'fixture', protocol: id(90), fields });
  const valid = parse(field(21, { choices: [id(26)] }), field(22, { start: at, end: '2026-11-30T14:00:00Z' }),
    field(23, { choices: [id(31)] }));
  const payload = prepareFormRevision(detail, record, valid)!;
  assert.equal(payload.p_respostas_corrigidas[0].resposta, 'Conforme');
  assert.equal(payload.p_respostas_corrigidas[1].hora, at);
  assert.equal(payload.p_respostas_corrigidas[1].date_inicio, at);
  assert.equal(payload.p_respostas_corrigidas[2].resposta, 'Colaborador ativo');
  assert.equal(prepareFormRevision(detail, record, parse(field(21, { choices: [id(27)] }))), null);
  assert.equal(prepareFormRevision(detail, record, parse(field(23, { choices: [id(32)] }))), null);
  assert.equal(prepareFormRevision(detail, record, parse(field(24, { na: true }))), null);
  assert.equal(prepareFormRevision(detail, record, parse(field(22, { start: at }))), null);
  const na = prepareFormRevision(detail, record, parse(field(21, { na: true })));
  assert.equal(na?.p_respostas_corrigidas[0].resposta, 'N/A');
  const receipt = { registro_formulario_id: id(8), respostas_corrigidas: 3, pendentes_revisao: 1,
    novo_status: 'direcionado', confirmacao: { projeto_id: id(3) } };
  assert.equal(confirmedFormRevision(receipt, target, valid)?.pending, 1);
  assert.equal(confirmedFormRevision({ ...receipt, confirmacao: { projeto_id: id(99) } }, target, valid), null);
});

test('form evidence freezes retained slots and requires every asset receipt from the same issued plan', () => {
  const previousKey = process.env.EM_SSO_ENCRYPTION_KEY;
  process.env.EM_SSO_ENCRYPTION_KEY = Buffer.alloc(32, 11).toString('base64url');
  try {
    const detail = fixture();
    const record = formRecord(detail, id(8))!;
    const file = { id: id(70), mime: 'image/jpeg' as const, size: 100, sha256: 'a'.repeat(64) };
    const proposal = proposedForm.parse({ cellId: target.cell, projectId: target.project, formId: id(6),
      recordId: id(8), proof: 'fixture', protocol: id(90), duration: 0,
      fields: [{ question: id(24), na: false, text: '', choices: [], start: null, end: null, evidence: [file, { slot: 1 }] }] });
    const actor = { device: target.device, operator: target.operator, workshop: target.workshop };
    const ticket = prepareFormEvidence(detail, record, proposal, actor)!;
    assert.ok(ticket && !ticket.includes('example.invalid'));
    const plan = openFormPlan(ticket, actor)!;
    assert.equal(openFormPlan(ticket, { ...actor, operator: id(13) }), null);
    assert.equal(formMediaUpload(plan, file.id)?.reference, `file:///browser-operation/${file.id}.jpg`);
    assert.equal(formMediaUpload(plan, id(71)), null);
    const receipt = issueFormAssetReceipt(ticket, file.id);
    assert.equal(checksFormAssets(plan, ticket, []), false);
    assert.equal(checksFormAssets(plan, ticket, [issueFormAssetReceipt('other issued ticket', file.id)]), false);
    assert.equal(checksFormAssets(plan, ticket, [receipt]), true);
    const payload = preparedFormPayload(plan, 'https://storage.invalid');
    assert.deepEqual((payload.p_respostas_corrigidas as Record<string, unknown>[])[0].fotos_urls, [
      `https://storage.invalid/storage/v1/object/authenticated/rm-documentos/mobile-oficina/${actor.workshop}/${proposal.protocol}/${file.id}.jpg`,
      'https://example.invalid/depois.jpg',
    ]);
    assert.equal(prepareFormEvidence(detail, record, { ...proposal,
      fields: [{ ...proposal.fields[0], evidence: [{ slot: 1 }, file] }] }, actor), null);
    assert.equal(confirmedEvidenceForm(plan, { registro_formulario_id: id(8), respostas_corrigidas: 1, pendentes_revisao: 0,
      novo_status: 'em_an_lise', confirmacao: { projeto_id: id(3) } })?.protocol, proposal.protocol);
  } finally {
    if (previousKey === undefined) delete process.env.EM_SSO_ENCRYPTION_KEY;
    else process.env.EM_SSO_ENCRYPTION_KEY = previousKey;
  }
});
