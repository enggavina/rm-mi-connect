import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { issueReceivingOpening, openReceivingPlan, prepareReceivingPlan, proposedReceiving, readReceivingDraftFields,
  readReceivingOpening, receivingPayload, receivingUpload } from '../src/server/operation/receiving-plan';

const id = (n: number) => `15300000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const actor = { device: id(1), workshop: id(2), operator: id(3) };
const file = (asset: number, mime: string) => ({ id: id(asset), mime, size: 100, sha256: 'a'.repeat(64) });
const proposal = (projectId: string | null) => proposedReceiving.parse({
  protocol: id(4), revision: 0, intent: 'submit', step: 2, projectId, customerId: id(5),
  arrival: '2026-11-30T14:30:00.000Z', invoice: '  NF 15 ', description: ' Equipamento ', plate: 'c___placa', events: 'Observação',
  document: file(11, 'application/pdf'), photos: [
    { key: id(12), type: 'frente', comment: '  Vista do equipamento ', file: file(12, 'image/jpeg') },
    { key: id(13), type: 'vista_superior', comment: '', file: file(13, 'image/png') },
  ], saveId: id(14),
});

test('browser receiving freezes one protocol for opening and private attachment completion', () => {
  const key = process.env.EM_SSO_ENCRYPTION_KEY;
  process.env.EM_SSO_ENCRYPTION_KEY = Buffer.alloc(32, 8).toString('base64url');
  try {
    const ticket = prepareReceivingPlan(proposal(null), actor, null)!;
    assert.ok(ticket);
    const plan = openReceivingPlan(ticket, actor)!;
    assert.equal(openReceivingPlan(ticket, { ...actor, workshop: id(22) }), null);
    const before = receivingPayload(plan);
    assert.equal(before.p_projeto_id, undefined);
    assert.equal(before.p_numero_projeto, undefined);
    assert.equal(before.p_tipo_equipamento_id, undefined);
    assert.equal(before.p_receiving_draft_id, id(4));
    assert.equal(before.p_arquivo_nota_fiscal_url, `file:///browser-receiving/${id(11)}.pdf`);
    const upload = receivingUpload(plan, id(11))!;
    assert.equal(upload.operation, 'receiving_draft');
    assert.deepEqual(upload.payload, { p_receiving_draft_id: id(4), p_operador_id: id(3),
      p_cliente_id: id(5), p_projeto_id: null, p_arquivo_nota_fiscal_url: upload.reference });
    const root = `https://storage.invalid/storage/v1/object/authenticated/rm-documentos/mobile-oficina/${id(2)}/${id(4)}/`;
    const after = receivingPayload(plan, 'https://storage.invalid');
    assert.equal(after.p_arquivo_nota_fiscal_url, `${root}${id(11)}.pdf`);
    assert.deepEqual(after.p_fotos_recebimento, [
      { foto_url: `${root}${id(12)}.jpg`, titulo: 'Vista frontal', tipo_recebimento: 'frente', legenda: 'Vista do equipamento', numero: 1, categoria_foto: 'obrigat_ria' },
      { foto_url: `${root}${id(13)}.png`, titulo: 'Vista Traseira', tipo_recebimento: 'vista_superior', legenda: null, numero: 2, categoria_foto: 'obrigat_ria' },
    ]);
    const proof = issueReceivingOpening(ticket, { project: id(20), equipment: id(21), protocol: id(4) });
    const withOrder = prepareReceivingPlan(proposal(id(9)), actor, null)!;
    assert.equal(readReceivingOpening(withOrder, proof), null);
    assert.equal(readReceivingOpening(ticket, proof)?.project, id(20));
    assert.equal(receivingPayload(openReceivingPlan(withOrder, actor)!).p_projeto_id, id(9));
  } finally {
    if (key === undefined) delete process.env.EM_SSO_ENCRYPTION_KEY;
    else process.env.EM_SSO_ENCRYPTION_KEY = key;
  }
});

test('a saved Android draft accepts only its own retained attachments and keeps legacy fields', () => {
  const key = process.env.EM_SSO_ENCRYPTION_KEY;
  process.env.EM_SSO_ENCRYPTION_KEY = Buffer.alloc(32, 8).toString('base64url');
  try {
    const draft = { id: id(4), revision: 1, state: 'draft' as const,
      payload: { id: id(4), version: 2, step: 1, projeto_id: id(9), cliente: id(5), chegada: '2026-11-30T14:00:00.000Z',
        qr: 'original label', proprietario: 'Origem preservada', equipamento: { numero_cabos: '3' }, arquivoNotaFiscal: '',
        fotos: [{ id: 'native-photo', tipo: 'frente', uri: 'https://storage.invalid/original.jpg', comentario: 'Preservada' }] } };
    assert.ok(readReceivingDraftFields(draft));
    const input = proposedReceiving.parse({ ...proposal(id(9)), revision: 1, document: null,
      photos: [{ key: 'native-photo', type: 'frente', comment: 'Preservada', file: { retained: true } }] });
    assert.equal(prepareReceivingPlan({ ...input, projectId: id(8) }, actor, draft), null);
    assert.equal(prepareReceivingPlan({ ...input, photos: [{ ...input.photos[0], key: 'foreign-photo' }] }, actor, draft), null);
    const envelope = prepareReceivingPlan(input, actor, draft)!;
    const plan = openReceivingPlan(envelope, actor)!;
    assert.equal(plan.assets.length, 0);
    const payload = receivingPayload(plan, 'https://storage.invalid');
    assert.equal(payload.p_qrcode_value, 'original label');
    assert.equal(payload.p_proprietario, 'Origem preservada');
    assert.equal((payload.p_equipamento as { numero_cabos: number }).numero_cabos, 3);
    assert.equal((payload.p_fotos_recebimento as { foto_url: string }[])[0].foto_url, 'https://storage.invalid/original.jpg');
  } finally {
    if (key === undefined) delete process.env.EM_SSO_ENCRYPTION_KEY;
    else process.env.EM_SSO_ENCRYPTION_KEY = key;
  }
});
