import { displayProjectNumber } from '../../shared/project-number';
import type { Schema } from '@pdfme/common';
import { PDFDocument } from '@pdfme/pdf-lib';
import { image, text } from '@pdfme/schemas';
import { reportDefinitionSchema, reportFont } from './definition';
import { renderReportPdf } from './pdf';

const ink = '#142337';
const muted = '#52657B';
const accent = '#CB2637';
const left = 18;
const totalWidth = 174;
const rowsPerIndexPage = 15;
const maxBytes = 20 * 1024 * 1024;
export const maxProjectDossierItems = 60;
export const maxProjectDossierPages = 250;

export type DossierPdfItem = {
  id: string;
  kind: 'laudo' | 'ensaio' | 'fotos' | 'comparativo' | 'anexo';
  title: string;
  caption?: string;
  mime: 'application/pdf' | 'image/jpeg' | 'image/png';
  bytes: Uint8Array;
};
export type ProjectDossierCover = {
  os: string;
  workshop: string;
  client: string;
  equipment: string;
  revision: number;
  date: string;
};

export class DossierPdfError extends Error {
  constructor(readonly reason: 'invalid' | 'limit', readonly itemId?: string, cause?: unknown) {
    super('Could not compose the project dossier', { cause });
  }
}

const sections = { laudo: 'Laudo', ensaio: 'Ensaios', fotos: 'Fotos', comparativo: 'Antes e depois', anexo: 'Anexos' };

function label(name: string, content: string, x: number, y: number, width: number, height: number, fontSize = 10, fontColor = ink) {
  return { ...text.propPanel.defaultSchema, name, content, position: { x, y }, width, height,
    fontName: reportFont, fontSize, fontColor, readOnly: true };
}

function header() {
  return label('marca', 'MI ELECTRIC BRASIL  /  OFICINA DE EQUIPAMENTOS', left, 15, totalWidth, 6, 9, accent);
}

function footer(current: number, total: number) {
  return label('paginacao', `Dossiê · página ${current} de ${total}`, 134, 278, 58, 5, 9, muted);
}

function clean(value: string, max = 160) {
  return value.replace(/[\p{Cc}\s]+/gu, ' ').trim().slice(0, max);
}

function printPages(schemas: Schema[][]) {
  const distinct = schemas.map((page, index) => page.map(block => ({ ...block, name: `p${index}_${block.name}` })));
  return renderReportPdf(reportDefinitionSchema.parse({
    version: 1, layout: { basePdf: { width: 210, height: 297, padding: [0, 0, 0, 0] }, schemas: distinct }, conditions: [],
  }));
}

async function copyAll(target: PDFDocument, source: PDFDocument) {
  for (const page of await target.copyPages(source, source.getPageIndices())) target.addPage(page);
}

async function readDossierSource(item: DossierPdfItem) {
  try {
    if (item.mime === 'application/pdf') {
      const source = await PDFDocument.load(item.bytes, { updateMetadata: false, throwOnInvalidObject: true });
      if (!source.getPageCount()) throw new Error('PDF has no pages');
      return { source, pages: source.getPageCount() };
    }
    // Bound PNG inflation before the pdfme image plugin reads the raster.
    const png = item.mime === 'image/png';
    const bytes = Buffer.from(item.bytes);
    if (png && (bytes.length < 24 || bytes.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a'
      || bytes.readUInt32BE(16) * bytes.readUInt32BE(20) > 16_000_000)) throw new Error('Invalid image');
    if (bytes.length > 2 * 1024 * 1024) throw new DossierPdfError('limit', item.id);
    const probe = await PDFDocument.create();
    const imageData = Uint8Array.from(bytes);
    const dimensions = png ? await probe.embedPng(imageData) : await probe.embedJpg(imageData);
    if (dimensions.width * dimensions.height > 16_000_000) throw new DossierPdfError('limit', item.id);
    return { source: null, pages: 1 };
  } catch (failure) {
    if (failure instanceof DossierPdfError) throw failure;
    throw new DossierPdfError('invalid', item.id, failure);
  }
}

function drawCover(cover: ProjectDossierCover, total: number) {
  return [
    header(),
    label('titulo', 'Dossiê técnico da OS', left, 49, totalWidth, 15, 27),
    label('os', clean(displayProjectNumber(cover.os), 100), left, 68, totalWidth, 14, 18),
    label('rotulo_oficina', 'OFICINA', left, 105, 60, 6, 9, muted),
    label('oficina', clean(cover.workshop, 60), left, 112, 70, 10, 13),
    label('rotulo_revisao', 'REVISÃO DO DOSSIÊ', 105, 105, 75, 6, 9, muted),
    label('revisao', String(cover.revision), 105, 112, 75, 10, 13),
    label('rotulo_cliente', 'CLIENTE', left, 135, totalWidth, 6, 9, muted),
    label('cliente', clean(cover.client), left, 142, totalWidth, 21, 13),
    label('rotulo_equipamento', 'EQUIPAMENTO', left, 173, totalWidth, 6, 9, muted),
    label('equipamento', clean(cover.equipment), left, 180, totalWidth, 28, 13),
    label('emissao', clean(cover.date, 80), left, 229, totalWidth, 8, 10, muted),
    footer(1, total),
  ];
}

export type DossierIndexEntry = { id: string; title: string; kind: DossierPdfItem['kind']; firstPage: number; pages: number };

function drawIndex(entries: DossierIndexEntry[], page: number, total: number) {
  const rows = entries.flatMap((item, index) => {
    const y = 62 + index * 13;
    const last = item.firstPage + item.pages - 1;
    const pages = last === item.firstPage ? String(last) : `${item.firstPage}–${last}`;
    return [
      label(`tipo_${index}`, sections[item.kind], left, y, 33, 12, 9, muted),
      label(`item_${index}`, item.title, 54, y, 112, 12, 10),
      label(`pagina_${index}`, pages, 171, y, 21, 12, 10),
    ];
  });
  return [
    header(), label('titulo', 'Índice', left, 31, totalWidth, 13, 21),
    label('rotulo_tipo', 'SEÇÃO', left, 50, 30, 7, 9, muted),
    label('rotulo_item', 'DOCUMENTO', 54, 50, 112, 7, 9, muted),
    label('rotulo_pagina', 'PÁGINAS', 171, 50, 21, 7, 9, muted),
    ...rows, footer(page, total),
  ];
}

function drawImage(item: DossierPdfItem, page: number, total: number) {
  return [
    header(), label('titulo', clean(item.title), left, 31, totalWidth, 18, 17),
    label('legenda', clean(item.caption ?? '', 300), left, 51, totalWidth, 19, 11, muted),
    { ...image.propPanel.defaultSchema, name: 'imagem', position: { x: left, y: 72 }, width: totalWidth, height: 194,
      content: `data:${item.mime};base64,${Buffer.from(item.bytes).toString('base64')}` },
    footer(page, total),
  ];
}

export async function composeProjectDossier(cover: ProjectDossierCover, items: DossierPdfItem[]) {
  if (!items.length || items.length > maxProjectDossierItems || new Set(items.map(item => item.id)).size !== items.length) {
    throw new DossierPdfError('invalid');
  }
  if (items.reduce((sum, item) => sum + item.bytes.length, 0) > maxBytes) throw new DossierPdfError('limit');
  const documents: Awaited<ReturnType<typeof readDossierSource>>[] = [];
  const indexPages = Math.ceil(items.length / rowsPerIndexPage);
  let totalPages = 1 + indexPages;
  for (const item of items) {
    const document = await readDossierSource(item);
    documents.push(document);
    totalPages += document.pages;
    if (totalPages > maxProjectDossierPages) throw new DossierPdfError('limit', item.id);
  }
  let firstPage = 2 + indexPages;
  const index = items.map((item, i): DossierIndexEntry => {
    const entry = { id: item.id, title: clean(item.title), kind: item.kind, firstPage, pages: documents[i].pages };
    firstPage += entry.pages;
    return entry;
  });
  const matter = [drawCover(cover, totalPages)];
  for (let page = 0; page < indexPages; page++) {
    matter.push(drawIndex(index.slice(page * rowsPerIndexPage, (page + 1) * rowsPerIndexPage), page + 2, totalPages));
  }
  const pdf = await PDFDocument.load(await printPages(matter));
  for (const [position, document] of documents.entries()) {
    const source = document.source ?? await PDFDocument.load(await printPages([drawImage(items[position], index[position].firstPage, totalPages)]));
    await copyAll(pdf, source);
  }
  if (pdf.getPageCount() !== totalPages) throw new DossierPdfError('invalid');
  pdf.setTitle(`Dossiê técnico · ${clean(displayProjectNumber(cover.os))} · Revisão ${cover.revision}`);
  pdf.setAuthor('MI Electric Brasil');
  const bytes = await pdf.save();
  if (bytes.length > maxBytes) throw new DossierPdfError('limit');
  return { bytes, index, totalPages };
}
