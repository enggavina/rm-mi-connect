export const equipmentFieldLabels = {
  numero_serie: 'Número de série',
  fabricante: 'Fabricante',
  modelo: 'Modelo',
  descricao: 'Descrição do equipamento',
  potencia: 'Potência',
  tensao_estator: 'Tensão do estator',
  corrente_estator: 'Corrente do estator',
  corrente_partida: 'Corrente de partida',
  rotacao: 'Rotação',
  frequencia: 'Frequência',
  peso: 'Peso',
} as const;

export type EquipmentField = keyof typeof equipmentFieldLabels;
const measurements = new Set(['potencia', 'tensao_estator', 'corrente_estator', 'corrente_partida', 'rotacao', 'frequencia', 'peso']);

export function compatibleEquipmentField(field: string, questionType: string) {
  return Object.hasOwn(equipmentFieldLabels, field) &&
    (['texto_curto', 'texto_longo'].includes(questionType) || (questionType === 'numero' && measurements.has(field)));
}
