import assert from 'node:assert/strict';
import test from 'node:test';
import { measurementCode, measurementDisplay, measurementSymbols } from '../src/shared/measurement-units';

test('each catalog unit keeps the exact symbol on Web and Mobile', () => {
  const expected = ['Ω', '°C', 'mΩ', 'MΩ', 'V', 'kW', 'A', 'RPM', 'Hz', '%', 'kΩ', 'W', 'cm', 'dm', 'm', 'mm', 'mA', 'cm³', 'μm', 'mm/s'];
  const codes = Object.keys(measurementSymbols);
  assert.equal(codes.length, 20);
  assert.deepEqual(codes.map(measurementDisplay), expected);
  assert.deepEqual(expected.map(measurementDisplay), expected);
  assert.deepEqual(expected.map(measurementCode), codes);
});

test('conservative legacy legends and symbols preserve ambiguous case and text', () => {
  assert.equal(measurementDisplay('  MEGA   ohms  '), 'MΩ');
  assert.equal(measurementDisplay('mili ohm'), 'mΩ');
  assert.equal(measurementDisplay('Centimetros cubicos'), 'cm³');
  assert.equal(measurementDisplay('micrômetro'), 'μm');
  assert.equal(measurementDisplay('µm'), 'μm');
  assert.equal(measurementDisplay('Milímetros por segundo'), 'mm/s');
  for (const value of ['MA', 'mv', 'KW', 'mΩ/s', '500,000 Mega ohms', 'Motor de 5 kW']) {
    assert.equal(measurementDisplay(value), value);
    assert.equal(measurementCode(value), undefined);
  }
  assert.equal(measurementDisplay('mA'), 'mA');
  assert.equal(measurementDisplay('A'), 'A');
  assert.equal(measurementDisplay(null), '');
});
