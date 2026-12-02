import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { z } from 'zod';
import { ReportCatalogError } from './catalog';

const execute = promisify(execFile);
const wordFields = z.array(z.string().min(1).max(100)).min(1).max(160);
let active = 0;

async function run<T>(content: Uint8Array, mode: 'inspect' | 'render', signal: AbortSignal,
  work: (directory: string) => Promise<T>, input?: unknown) {
  if (active >= 2) throw new ReportCatalogError(503, 'Gerador ocupado. Tente novamente.');
  active++;
  let directory: string | undefined;
  try {
    directory = await mkdtemp(join(tmpdir(), 'em-word-'));
    await writeFile(join(directory, 'template.docx'), content, { mode: 0o600 });
    if (input !== undefined) await writeFile(join(directory, 'values.json'), JSON.stringify(input), { mode: 0o600 });
    const command = resolve(process.cwd(), 'report_generator', 'hosted.py');
    const result = await execute('/opt/report-generator/bin/python', [command, directory, mode], {
      cwd: directory, timeout: 58_000, maxBuffer: 32 * 1024, signal,
      env: { NODE_ENV: 'production', HOME: directory, PATH: '/usr/bin:/bin', LANG: 'C.UTF-8', PYTHONUTF8: '1' },
    });
    await writeFile(join(directory, 'result.json'), result.stdout, { mode: 0o600 });
    return await work(directory);
  } catch {
    throw new ReportCatalogError(mode === 'inspect' ? 400 : 503, mode === 'inspect'
      ? 'Confira a integridade, as tags e os vínculos do arquivo Word.' : 'O gerador hospedado não concluiu o Word e o PDF.');
  } finally {
    if (directory) await rm(directory, { recursive: true, force: true }).catch(() => {});
    active--;
  }
}

export function inspectHostedWord(content: Uint8Array, signal: AbortSignal) {
  return run(content, 'inspect', signal, async directory => wordFields.parse(JSON.parse(await readFile(join(directory, 'result.json'), 'utf8'))));
}

export function renderHostedWord(content: Uint8Array, spec: unknown, values: unknown, signal: AbortSignal) {
  return run(content, 'render', signal, async directory => {
    const [docx, pdf] = await Promise.all([readFile(join(directory, 'relatorio.docx')), readFile(join(directory, 'relatorio.pdf'))]);
    if (docx.length < 4 || docx.length > 32 * 1024 * 1024 || docx.subarray(0, 4).toString('hex') !== '504b0304'
      || pdf.length > 20 * 1024 * 1024 || pdf.subarray(0, 5).toString('ascii') !== '%PDF-') throw new Error('Invalid document');
    return { docx, pdf };
  }, { spec, values });
}
