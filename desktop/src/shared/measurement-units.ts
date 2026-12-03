// Codes and Display from rm_option_sets (dimensoes). Legends are used for lookup and selectors.
export const measurementSymbols = {
  _hmico: 'Ω',
  ceusus: '°C',
  mili_ohms: 'mΩ',
  mega_ohms: 'MΩ',
  volts: 'V',
  kilowatts: 'kW',
  amperes: 'A',
  rota__es_por_minuto: 'RPM',
  hertz: 'Hz',
  porcentagem: '%',
  kilo_ohms: 'kΩ',
  watts: 'W',
  cent_metro: 'cm',
  dec_metro: 'dm',
  metro: 'm',
  mil_metro: 'mm',
  mili_amperes: 'mA',
  centimetros_c_bicos: 'cm³',
  micr_metros: 'μm',
  milimetros_por_segundo: 'mm/s',
} as const;

type Dimension = keyof typeof measurementSymbols;
const legends: Record<Dimension, string> = {
  _hmico: 'Ohms', ceusus: 'Graus Celsius', mili_ohms: 'Mili ohms', mega_ohms: 'Mega ohms',
  volts: 'Volts', kilowatts: 'Kilowatts', amperes: 'Amperes', rota__es_por_minuto: 'Rotações por minuto',
  hertz: 'Hertz', porcentagem: 'Porcentagem', kilo_ohms: 'Kilo ohms', watts: 'Watts',
  cent_metro: 'Centímetros', dec_metro: 'Decímetros', metro: 'Metros', mil_metro: 'Milímetros',
  mili_amperes: 'Mili amperes', centimetros_c_bicos: 'Centímetros cúbicos', micr_metros: 'Micrômetros',
  milimetros_por_segundo: 'Milímetros por segundo',
};

const aliases: Record<Dimension, string[]> = {
  _hmico: ['ohm', 'ôhmico'], ceusus: ['celsius', 'grau celsius', 'ceusus'],
  mili_ohms: ['miliohm', 'miliohms', 'mili ohm'],
  mega_ohms: ['megaohm', 'megaohms', 'mega ohm'],
  volts: ['volt'], kilowatts: ['kilowatt', 'quilowatt', 'quilowatts'], amperes: ['ampere'],
  rota__es_por_minuto: ['rotação por minuto'], hertz: [], porcentagem: ['percentual', 'por cento'],
  kilo_ohms: ['kilo ohm', 'kiloohm', 'kiloohms', 'quilo ohms', 'quilohms', 'quilohm'],
  watts: ['watt'], cent_metro: ['centímetro'], dec_metro: ['decímetro'], metro: [],
  mil_metro: ['milímetro'], mili_amperes: ['mili ampere', 'miliampere', 'miliamperes'],
  centimetros_c_bicos: ['centímetro cúbico'], micr_metros: ['micrômetro', 'micrómetro', 'micrómetros'],
  milimetros_por_segundo: ['milímetro por segundo'],
};

const codes = Object.keys(measurementSymbols) as Dimension[];
const normalizeLegend = (value: string) => value.normalize('NFD').replace(/\p{M}/gu, '')
  .toLocaleLowerCase('pt-BR').replace(/[\s_-]+/g, ' ').trim();
const bySymbol = new Map<string, Dimension>(codes.map(code => [measurementSymbols[code], code]));
const byLegend = new Map<string, Dimension>(codes.flatMap(code =>
  [code, legends[code], ...aliases[code]].map(label => [normalizeLegend(label), code] as const)));

export function measurementCode(value: string | null | undefined): Dimension | undefined {
  const text = value?.normalize('NFC').trim();
  if (!text) return undefined;
  // The micro sign and Greek mu both occur in legacy exports. Other symbols keep their case.
  return bySymbol.get(text === 'µm' ? 'μm' : text) ?? byLegend.get(normalizeLegend(text));
}

export function measurementDisplay(value: string | null | undefined): string {
  const code = measurementCode(value);
  return code ? measurementSymbols[code] : value?.trim() ?? '';
}

export function measurementChoice(value: string, fallback: string): string {
  const code = measurementCode(value);
  return code ? `${measurementSymbols[code]} — ${legends[code]}` : fallback;
}
