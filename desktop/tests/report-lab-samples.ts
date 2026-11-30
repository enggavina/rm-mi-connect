// Adapts only the synthetic data in the local legacy examples for browser QA.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { reportDefinitionSchema } from '../src/server/reports/definition';
import { starterReport, type StarterReportKind } from '../src/server/reports/starter-templates';

type Datum = string | boolean | { data: string };
type LegacyField = { name: string; testData: string };
const photo = (value: Datum | undefined) => typeof value === 'object' && value ? value.data : '';
const samples: [string, StarterReportKind][] = [
  ['01-relatorio-inicial-peritagem', 'peritagem'], ['02-anexo-fotografico', 'fotos'], ['03-comparativo-antes-depois', 'comparativo'],
];

async function main() {
  const [sourceDir, targetDir] = process.argv.slice(2);
  if (!sourceDir || !targetDir) throw new Error('Informe os diretórios de exemplos e saída.');
  await mkdir(targetDir, { recursive: true });
  for (const [file, kind] of samples) {
    const raw = JSON.parse(await readFile(path.join(sourceDir, `${file}.json`), 'utf8')) as { parameters: LegacyField[] };
    const fields = Object.fromEntries(raw.parameters.map(field => [field.name, field.testData]));
    const value = (key: string) => fields[key] ?? '';
    const items = (key: string): Record<string, Datum>[] => JSON.parse(value(key));
    const values: Record<string, string> = { ordem_servico: value('ordem_servico'), cliente: value('cliente'), equipamento: value('equipamento') };
    if (kind === 'peritagem') {
      for (const field of ['fabricante_modelo', 'numero_serie', 'escopo', 'diagnostico_mecanico', 'data_ensaio', 'instrumento', 'resultado', 'parecer']) {
        values[field] = value(field);
      }
      values.tensao_v = `${Number(value('tensao_v')).toLocaleString('pt-BR')} V`;
      values.potencia_kw = `${Number(value('potencia_kw')).toLocaleString('pt-BR')} kW`;
      values.ensaios = JSON.stringify(items('ensaios').map(item => [item.medicao, item.valor_unidade, item.avaliacao]));
    } else if (kind === 'fotos') {
      values.fotos = JSON.stringify(items('linhas_fotos').flatMap(item => ['esquerda', 'direita']
        .filter(side => item[`tem_${side}`]).map(side => [`${item[`titulo_${side}`]}\n${item[`legenda_${side}`]}`, photo(item[`imagem_${side}`])])));
    } else {
      values.comparativo = JSON.stringify(items('comparacoes').map(item => [
        `${item.ponto}\n\nAntes: ${item.legenda_antes || 'Foto pendente'}\nDepois: ${item.legenda_depois || 'Foto pendente'}`,
        photo(item.antes), photo(item.depois),
      ]));
    }
    const definition = starterReport(kind);
    const blocks = definition.layout.schemas[0];
    for (const block of blocks) if (Object.hasOwn(values, block.name)) block.content = values[block.name];
    blocks.push({ type: 'text', name: 'demonstracao', content: 'Amostra com dados fictícios', readOnly: true,
      position: { x: 15, y: 62 }, width: 180, height: 5, fontSize: 8, fontName: 'Roboto', fontColor: '#52657B' });
    await writeFile(path.join(targetDir, `${file}.json`), JSON.stringify(reportDefinitionSchema.parse(definition)), 'utf8');
  }
}

void main().catch(error => { console.error(error); process.exitCode = 1; });
