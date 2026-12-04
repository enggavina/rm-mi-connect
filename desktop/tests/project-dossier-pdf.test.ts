import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PDFDocument } from '@pdfme/pdf-lib';
import sharp from 'sharp';
import { composeProjectDossier, DossierPdfError, type DossierPdfItem } from '../src/server/reports/project-dossier-pdf';

const cover = { os: 'OS LOCAL-128', workshop: 'BMA', client: 'Conferência isolada', equipment: 'Motor de demonstração',
  revision: 1, date: '30/11/2026' };

test('the dossier index accounts for two index pages and preserves the order, size and orientation of source PDFs', async () => {
  const single = await PDFDocument.create();
  single.addPage([460, 640]);
  const singlePdf = await single.save();
  const double = await PDFDocument.create();
  double.addPage([700, 500]);
  double.addPage([600, 400]);
  const doublePdf = await double.save();
  const photo = await sharp({ create: { width: 180, height: 120, channels: 3, background: '#b72b38' } }).png().toBuffer();
  const items: DossierPdfItem[] = [
    { id: 'relatorio', kind: 'laudo', title: 'Laudo técnico', mime: 'application/pdf', bytes: doublePdf },
    { id: 'imagem', kind: 'fotos', title: 'Vista frontal', caption: 'Célula de recebimento', mime: 'image/png', bytes: photo },
    ...Array.from({ length: 15 }, (_, index): DossierPdfItem => ({ id: `anexo-${index}`, kind: 'anexo', title: `Anexo ${index + 1}`,
      mime: 'application/pdf', bytes: singlePdf })),
  ];
  const result = await composeProjectDossier(cover, items);
  assert.equal(result.totalPages, 21);
  assert.deepEqual(result.index.slice(0, 3).map(entry => [entry.id, entry.firstPage, entry.pages]), [
    ['relatorio', 4, 2], ['imagem', 6, 1], ['anexo-0', 7, 1],
  ]);
  assert.equal(result.index.at(-1)?.firstPage, result.totalPages);
  const output = await PDFDocument.load(result.bytes);
  assert.equal(output.getTitle(), 'Dossiê técnico · LOCAL-128 · Revisão 1');
  assert.equal(output.getPageCount(), 21);
  assert.deepEqual(output.getPage(3).getSize(), { width: 700, height: 500 });
  assert.deepEqual(output.getPage(4).getSize(), { width: 600, height: 400 });
  assert.deepEqual(output.getPage(6).getSize(), { width: 460, height: 640 });
});

test('the dossier identifies a damaged source before returning an output', async () => {
  const unreadable: DossierPdfItem = { id: 'invalid-attachment', kind: 'anexo', title: 'Documento',
    mime: 'application/pdf', bytes: new Uint8Array([0, 3, 5]) };
  await assert.rejects(() => composeProjectDossier(cover, [unreadable]),
    (error: unknown) => error instanceof DossierPdfError && error.reason === 'invalid' && error.itemId === unreadable.id);
});
