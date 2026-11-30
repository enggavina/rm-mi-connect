import { EXECUTION_RPC } from './execution';
import type { Answer, Row, RpcName } from './types';

export async function uploadThenMutate(upload: () => Promise<void>, mutate: () => Promise<void>): Promise<void> {
  await upload();
  await mutate();
}
/** Requests made during an outbound batch need a new FIFO snapshot. */
export class OutboxSender {
  private active?: Promise<void>;
  private requested?: boolean;

  constructor(private readonly send: (force: boolean) => Promise<void>) {}

  get running() { return this.active !== undefined; }

  async waitUntilIdle(): Promise<void> {
    while (this.active) await this.active.catch(() => undefined);
  }

  run(force = false): Promise<void> {
    this.requested = force || this.requested === true;
    this.active ??= Promise.resolve().then(async () => {
      try {
        while (this.requested !== undefined) {
          const nextForce = this.requested;
          this.requested = undefined;
          try { await this.send(nextForce); }
          catch (error) { if (this.requested === undefined) throw error; }
        }
      } finally { this.active = undefined; }
    });
    return this.active;
  }
}

/** One wakeup for the earliest deferred retry. The caller still checks the durable queue. */
export class OutboundRetryTimer {
  private wakeup?: { at: number; timer: ReturnType<typeof setTimeout> };

  constructor(private readonly retry: () => void, private readonly now = Date.now) {}

  schedule(at: number) {
    if (!Number.isFinite(at) || (this.wakeup && this.wakeup.at <= at)) return;
    this.clear();
    const timer = setTimeout(() => {
      this.wakeup = undefined;
      this.retry();
    }, Math.max(0, at - this.now()));
    this.wakeup = { at, timer };
  }

  clear() {
    if (this.wakeup) clearTimeout(this.wakeup.timer);
    this.wakeup = undefined;
  }
}
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(v => canonicalJson(v === undefined ? null : v)).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.entries(value).filter(([,v]) => v !== undefined).sort(([a],[b]) => a.localeCompare(b)).map(([k,v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
  return JSON.stringify(value);
}
/** A rejected credential must never be accepted through the offline cache fallback. */
export function isConnectivityError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const value = error as {code?: string; status?: number; message?: string};
  if (value.code || value.status === 401 || value.status === 403) return false;
  return /network request failed|failed to fetch|fetch failed|networkerror|network error|timed?\s?out|connection (reset|refused)/i.test(value.message ?? '');
}

export function retryDelay(attempts: number, random = Math.random): number {
  return Math.min(300_000, 1_000 * 2 ** Math.min(Math.max(attempts - 1, 0), 8))
    + Math.floor(random() * 1_000);
}

export function outboundFailureDelay(attempts: number, error: unknown): number {
  const code = error && typeof error === 'object' && 'code' in error ? error.code : undefined;
  const slow = typeof code === 'string' && /^(28000|42501|22023|P0002|PT409|PT410|PT422)$/.test(code);
  return Math.max(retryDelay(attempts), slow ? 30_000 : 0);
}
export function isLocalUri(value: string): boolean {
  return /^(file|content|data):/.test(value);
}
/** Recursively resolve whole values, never partial strings. Missing uploads block RPCs. */
export function replaceMedia<T>(value: T, uploaded: ReadonlyMap<string, string>): T {
  if (typeof value === 'string' && isLocalUri(value)) {
    const url = uploaded.get(value);
    if (!url) throw new Error('Uma mídia ainda não foi enviada. A operação foi preservada na fila.');
    return url as T;
  }
  if (Array.isArray(value)) return value.map(v => replaceMedia(v, uploaded)) as T;
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, replaceMedia(v, uploaded)])) as T;
  }
  return value;
}
export function resolveMutationMedia(rpc: RpcName, payload: Record<string, unknown>, uploaded: ReadonlyMap<string, string>) {
  if (rpc === EXECUTION_RPC || rpc === 'rm_add_cell_comment_v1') return payload;
  if (rpc !== 'rm_submit_form_inspection_v1' && rpc !== 'rm_submit_form_revision_v1') return replaceMedia(payload, uploaded);
  const field = rpc === 'rm_submit_form_inspection_v1' ? 'p_respostas' : 'p_respostas_corrigidas';
  const answers = payload[field];
  if (!Array.isArray(answers)) return payload;
  return { ...payload, [field]: answers.map(answer => {
    if (!answer || typeof answer !== 'object' || Array.isArray(answer)) return answer;
    return Object.fromEntries(Object.entries(answer).map(([key, value]) => [key,
      key === 'assinatura_url' || key === 'fotos_urls' ? replaceMedia(value, uploaded) : value]));
  }) };
}
export function validateAnswers(questions: Row[], answers: Answer[]): string[] {
  return questions.filter(q => q.obrigatorio && q.tipo !== 'subt_tulo').flatMap(q => {
    const a = answers.find(item => item.questao_id === q.id);
    if (a?.is_na) return [];
    let valid = !!a;
    if (a) {
      switch (q.tipo) {
        case 'foto': valid = !!a.fotos_urls?.length; break;
        case 'foto_antes_depois': valid = a.fotos_urls?.length === 2 && a.fotos_urls.every(Boolean); break;
        case 'assinatura': valid = !!a.assinatura_url; break;
        case 'data': valid = !!a.date_inicio && (q.subtipo !== 'intervalo_de_datas' || !!a.data_fim); break;
        case 'hora': valid = !!a.hora; break;
        case 'caixas_de_sele__o':
        case 'lista_multi_sele__o': valid = !!a.itens?.length; break;
        case 'numero': valid = a.resposta != null && a.resposta.trim() !== '' && Number.isFinite(Number(a.resposta.replace(',', '.'))); break;
        default: valid = !!a.resposta?.trim() || !!a.itens?.length;
      }
      if (valid && q.tipo === 'data' && a.data_fim && a.date_inicio) valid = a.data_fim >= a.date_inicio;
    }
    return valid ? [] : [String(q.enunciado)];
  });
}
/** Data APIs expect raw bytes. React Native Blob/FormData are not reliable for Storage. */
export function decodeBase64(encoded: string): Uint8Array {
  const clean = encoded.replace(/\s/g, '');
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const payloadLength = clean.indexOf('=') < 0 ? clean.length : clean.indexOf('=');
  const bytes = new Uint8Array(Math.floor(payloadLength * 6 / 8));
  let accumulator = 0, bits = 0, position = 0;
  for (const ch of clean) {
    if (ch === '=') break;
    const index = alphabet.indexOf(ch);
    if (index < 0) throw new Error('Mídia Base64 inválida.');
    accumulator = (accumulator << 6) | index;
    bits += 6;
    if (bits >= 8) { bits -= 8; bytes[position++] = (accumulator >> bits) & 255; }
  }
  return bytes;
}
