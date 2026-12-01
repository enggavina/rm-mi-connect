import assert from 'node:assert/strict';
import { test } from 'node:test';
import { canAcceptProjectReport, serializeProjectReportReceipt } from '@/server/reports/project-report-jobs';

const project = '00000000-0000-4000-8000-000000000001';
const job = '00000000-0000-4000-8000-000000000002';
const model = '00000000-0000-4000-8000-000000000003';
const source = '00000000-0000-4000-8000-000000000004';
const form = '00000000-0000-4000-8000-000000000005';
const cell = '00000000-0000-4000-8000-000000000006';
const stamp = '2026-11-30T14:30:00.564912+00:00';
const pdfHash = 'a'.repeat(64);
const sourceDigest = 'b'.repeat(64);
const photoHash = 'c'.repeat(64);
const renderedHash = 'd'.repeat(64);
const emission = { id: job, model_id: model, title: 'Peritagem de teste', category: 'peritagem',
  model_version: 4, revision: 2, status: 'succeeded', created_at: stamp, completed_at: stamp,
  error: null, sha256: pdfHash, document_id: job, object_path: 'private', session_hash: 'secret' };

test('receipt exports the exact form occurrence and image hashes with the emitted PDF hash', () => {
  const measured = { kind: 'form', id: source, formId: form, cellId: cell, updatedAt: stamp, reviewedAt: stamp,
    answers: [{ id: model, questionId: job, updatedAt: stamp, value: 'private reading' }] };
  const photo = { kind: 'photo', id: source, updatedAt: stamp, sha256: photoHash, renderedSha256: renderedHash,
    signedUrl: 'temporary private URL' };
  const receipt = serializeProjectReportReceipt({ emission, source_digest: sourceDigest,
    references: { medicao: [measured], galeria: [photo], historico: [form] }, input_values: 'private' }, project, job);
  assert.equal(receipt.format_version, 1);
  assert.equal(receipt.emission.sha256, pdfHash);
  assert.equal(receipt.emission.model_version, 4);
  assert.equal(receipt.source_digest, sourceDigest);
  assert.deepEqual(Object.keys(receipt).sort(), ['emission', 'format_version', 'project_id', 'references', 'source_digest']);
  assert.deepEqual(receipt.references, {
    medicao: [{ ...measured, answers: [{ id: model, questionId: job, updatedAt: stamp }] }],
    galeria: [{ kind: 'photo', id: source, updatedAt: stamp, sha256: photoHash, renderedSha256: renderedHash }],
    historico: [{ kind: 'legacy', id: form }],
  });
  assert.doesNotMatch(JSON.stringify(receipt), /private|secret|signedUrl/);
});

test('dossier receipt keeps the order and hashes of exact source revisions', () => {
  const first = { id: source, source: 'report', updated_at: stamp, title: 'Relatório · Revisão 1', kind: 'laudo',
    sha256: pdfHash, mime: 'application/pdf', needs_forms: true, needs_photos: false };
  const second = { ...first, id: form, source: 'photo', title: 'Evidência', kind: 'fotos', sha256: photoHash,
    mime: 'image/png', needs_forms: false, needs_photos: true };
  const receipt = serializeProjectReportReceipt({ emission: { ...emission, category: 'dossie', model_id: null, model_version: null },
    source_digest: sourceDigest, references: { cover: { client: 'private' }, items: [
      { ...first, reference: { object_path: 'private' } }, second,
    ] } }, project, job);
  assert.deepEqual(receipt.references, { items: [first, second] });
  assert.throws(() => serializeProjectReportReceipt({ emission, source_digest: sourceDigest, references: {} }, project, source));
});

test('receipt keeps the reviewer identity and historical tag without exposing source values', () => {
  const reviewed = { kind: 'form', id: source, formId: form, cellId: cell, updatedAt: stamp, reviewedAt: stamp,
    reviewer: { id: model, updatedAt: stamp, name: 'private reviewer' },
    answers: [{ id: job, questionId: null, legacyTag: 'ohmica_desequilibrio', updatedAt: stamp, value: 'private reading' }] };
  const raw = { emission, source_digest: sourceDigest, references: { medicao: [reviewed] } };
  const result = serializeProjectReportReceipt(raw, project, job);
  assert.deepEqual(result.references, { medicao: [{ ...reviewed,
    reviewer: { id: model, updatedAt: stamp },
    answers: [{ id: job, questionId: null, legacyTag: 'ohmica_desequilibrio', updatedAt: stamp }],
  }] });
  assert.doesNotMatch(JSON.stringify(result), /private/);
  assert.throws(() => serializeProjectReportReceipt({ ...raw, references: { medicao: [{ ...reviewed,
    answers: [{ id: job, questionId: null, updatedAt: stamp }],
  }] } }, project, job));
});

test('a technical acceptance is exported only for the exact PDF and sources', () => {
  const acceptance = { accepted_by: model, accepted_by_name: 'Engenharia', accepted_at: stamp,
    pdf_sha256: pdfHash, source_digest: sourceDigest };
  const raw = { emission: { ...emission, technical_acceptance: { ...acceptance, session_hash: 'secret' } },
    source_digest: sourceDigest, references: {} };
  const receipt = serializeProjectReportReceipt(raw, project, job);
  assert.deepEqual(receipt.emission.technical_acceptance, acceptance);
  assert.throws(() => serializeProjectReportReceipt({ ...raw, source_digest: photoHash }, project, job));
  assert.throws(() => serializeProjectReportReceipt({ ...raw, emission: { ...raw.emission, sha256: photoHash } }, project, job));
});

test('technical acceptance requires Engineering and approval permissions in the SSO session', () => {
  const profile = { id: model, nome: 'Engenharia', perfil: 'administrador' };
  const sso = { sessionHash: pdfHash, bindingId: form, subject: cell };
  assert.equal(canAcceptProjectReport({ profile }), false);
  assert.equal(canAcceptProjectReport({ profile, sso: { ...sso, capabilities: ['em.approvals.decide'] } }), false);
  assert.equal(canAcceptProjectReport({ profile, sso: { ...sso, capabilities: ['em.engineering.read'] } }), false);
  assert.equal(canAcceptProjectReport({ profile,
    sso: { ...sso, capabilities: ['em.engineering.read', 'em.approvals.decide'] } }), true);
  assert.equal(canAcceptProjectReport({ profile: { ...profile, perfil: 'auditor' },
    sso: { ...sso, capabilities: ['em.engineering.read', 'em.approvals.decide'] } }), false);
});
