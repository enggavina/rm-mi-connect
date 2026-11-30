import type { Schema } from '@pdfme/common';
import { table, text } from '@pdfme/schemas';
import { reportDefinitionSchema, reportFont } from './definition';

const ink = '#142337';
const accent = '#CB2637';
const gray = '#52657B';
const left = 15;
const pageWidth = 180;

function label(name: string, content: string, x: number, y: number, width: number, height: number, fontSize = 10, color = ink, readOnly = true): Schema {
  return { ...text.propPanel.defaultSchema, name, content, position: { x, y }, width, height, fontName: reportFont, fontSize, fontColor: color, readOnly };
}

function dataTable(name: string, headers: string[], widths: number[], y: number, imageColumns: number[] = [], imageHeight = 40): Schema {
  const defaults = table.propPanel.defaultSchema;
  return {
    ...defaults,
    name, content: '[]', position: { x: left, y }, width: pageWidth, height: 23,
    head: headers, headWidthPercentages: widths, showHead: true, repeatHead: true,
    headStyles: { ...defaults.headStyles, fontName: reportFont, backgroundColor: ink, fontColor: '#FFFFFF', fontSize: 10 },
    bodyStyles: { ...defaults.bodyStyles, fontName: reportFont, backgroundColor: '#F2F5F8', fontColor: ink, fontSize: 10 },
    columnStyles: {
      cellType: Object.fromEntries(imageColumns.map(index => [index, 'image'])),
      imageHeightMode: Object.fromEntries(imageColumns.map(index => [index, 'fixed'])),
      imageHeight: Object.fromEntries(imageColumns.map(index => [index, imageHeight])),
    },
  };
}

const header = (title: string) => [
  label('titulo', title, left, 21, pageWidth, 12, 21, ink, false),
  label('rotulo_os', 'ORDEM DE SERVIÇO', left, 37, 73, 5, 8, gray),
  label('rotulo_cliente', 'CLIENTE', 92, 37, 102, 5, 8, gray),
  label('ordem_servico', '', left, 43, 73, 7, 11, ink, false),
  label('cliente', '', 92, 43, 102, 7, 11, ink, false),
  label('equipamento', '', left, 54, pageWidth, 7, 10, ink, false),
];

const identity = [
  label('secao_identificacao', 'Identificação do equipamento', left, 69, pageWidth, 7, 14),
  label('rotulo_fabricante', 'FABRICANTE E MODELO', left, 79, 98, 5, 8, gray),
  label('rotulo_serie', 'NÚMERO DE SÉRIE', 120, 79, 75, 5, 8, gray),
  label('fabricante_modelo', '', left, 86, 98, 7, 10, ink, false),
  label('numero_serie', '', 120, 86, 75, 7, 10, ink, false),
  label('rotulo_tensao', 'TENSÃO NOMINAL', left, 97, 98, 5, 8, gray),
  label('rotulo_potencia', 'POTÊNCIA NOMINAL', 120, 97, 75, 5, 8, gray),
  label('tensao_v', '', left, 103, 98, 7, 10, ink, false),
  label('potencia_kw', '', 120, 103, 75, 7, 10, ink, false),
];

export type StarterReportKind = 'peritagem' | 'fotos' | 'comparativo';

export function starterReport(kind: StarterReportKind) {
  const names = { peritagem: 'Relatório inicial de peritagem', fotos: 'Anexo fotográfico', comparativo: 'Comparativo antes e depois' };
  const blocks = header(names[kind]);
  const conditions = [];
  if (kind === 'peritagem') {
    blocks.push(
      ...identity,
      label('secao_escopo', 'Escopo e inspeção mecânica', left, 116, pageWidth, 8, 14),
      label('escopo', '', left, 126, pageWidth, 8, 10, ink, false),
      label('diagnostico_mecanico', '', left, 137, pageWidth, 8, 10, ink, false),
      label('secao_ensaios', 'Ensaios elétricos iniciais', left, 150, pageWidth, 8, 14),
      label('data_ensaio', '', left, 161, 44, 7, 10, gray, false),
      label('instrumento', '', 61, 161, 134, 7, 10, gray, false),
      dataTable('ensaios', ['Medição', 'Valor', 'Avaliação'], [50, 25, 25], 171),
      label('rotulo_resultado', 'Resultado da peritagem', left, 198, 99, 8, 12),
      label('resultado', '', 124, 198, 71, 8, 12, ink, false),
      label('rotulo_parecer', 'Parecer técnico', left, 209, pageWidth, 7, 12, accent),
      label('parecer', '', left, 217, pageWidth, 12, 10, ink, false),
      label('encerramento', 'Fim dos registros da peritagem', left, 234, pageWidth, 7, 9, gray),
    );
    conditions.push(...['rotulo_parecer', 'parecer'].map(field => ({ field, source: 'resultado', operator: 'equals', value: 'Reprovado' })));
  } else if (kind === 'fotos') {
    blocks.push(dataTable('fotos', ['Registro e legenda', 'Imagem'], [51, 49], 68, [1], 45));
  } else {
    blocks.push(dataTable('comparativo', ['Ponto e legendas', 'Antes', 'Depois'], [42, 29, 29], 68, [1, 2], 43));
  }
  return reportDefinitionSchema.parse({
    version: 1,
    layout: {
      basePdf: { width: 210, height: 297, padding: [19, 15, 17, 15], staticSchema: [
        label('cabecalho_em', 'MI ELECTRIC BRASIL  /  OFICINA DE EQUIPAMENTOS', left, 9, pageWidth, 6, 9, accent),
        label('rodape_paginas', 'Página {currentPage} de {totalPages}', 147, 283, 48, 6, 9, gray),
      ] },
      schemas: [blocks],
    },
    conditions,
  });
}
