const endpoint = 'https://em-web-production.up.railway.app/api/mobile/android/atualizacao';
const versionPattern = /^\d{1,3}\.\d{1,3}\.\d{1,3}$/;
const digestPattern = /^[0-9a-f]{64}$/;
const buildLimit = 2_100_000_000;
const maxDownloadBytes = 50 * 1024 * 1024;

export type AndroidUpdateBuild = { version: string; build: number };
export type AndroidUpdate = AndroidUpdateBuild & { bytes: number; sha256: string };
export type AndroidUpdateDownload = AndroidUpdate & { downloadUrl: string };
type UpdateCredentials = { deviceToken: string; operatorToken: string };

export function androidUpdateBuild(version: unknown, build: unknown): AndroidUpdateBuild | null {
  if (typeof version !== 'string' || !versionPattern.test(version) || typeof build !== 'number'
    || !Number.isSafeInteger(build) || build < 1 || build > buildLimit) return null;
  return { version, build };
}

function parseOffer(value: unknown, installed: AndroidUpdateBuild): AndroidUpdate {
  if (!value || typeof value !== 'object') throw new Error('A versão oferecida pelo EM é inválida.');
  const { version, build, bytes, sha256 } = value as Record<string, unknown>;
  const candidate = androidUpdateBuild(version, build);
  if (!candidate || candidate.build <= installed.build || typeof bytes !== 'number' || !Number.isSafeInteger(bytes)
    || bytes < 1 || bytes > maxDownloadBytes || typeof sha256 !== 'string' || !digestPattern.test(sha256)) {
    throw new Error('A versão oferecida pelo EM é inválida.');
  }
  return { ...candidate, bytes, sha256 };
}

export function sameAndroidUpdate(a: AndroidUpdate | null, b: AndroidUpdate) {
  return a !== null && a.build === b.build && a.version === b.version && a.bytes === b.bytes && a.sha256 === b.sha256;
}

export async function requestAndroidUpdate(
  credentials: UpdateCredentials, installed: AndroidUpdateBuild, storageOrigin: string, signal: AbortSignal,
  expected?: AndroidUpdate, request = fetch,
): Promise<{ offer: AndroidUpdate | null; download: AndroidUpdateDownload | null }> {
  const controller = new AbortController();
  const cancel = () => controller.abort();
  signal.addEventListener('abort', cancel);
  if (signal.aborted) cancel();
  const timeout = setTimeout(cancel, 15_000);
  try {
    const response = await request(endpoint, {
      method: expected ? 'POST' : 'GET', redirect: 'error', signal: controller.signal,
      headers: { Authorization: `Bearer ${credentials.deviceToken}`, 'X-EM-Operator-Token': credentials.operatorToken,
        'X-EM-Android-Build': `${installed.version}/${installed.build}`, ...(expected ? { 'Content-Type': 'application/json' } : {}) },
      ...(expected ? { body: JSON.stringify({ build: expected.build }) } : {}),
    });
    if (response.status === 409) throw new Error('A versão disponível mudou. Consulte novamente.');
    if (!response.ok) throw new Error('Não foi possível consultar atualizações. Tente novamente com o operador identificado.');
    const data: unknown = await response.json();
    if (!data || typeof data !== 'object' || !('update' in data)) throw new Error('Não foi possível conferir a resposta de atualização.');
    if (data.update === null && !expected) return { offer: null, download: null };
    const offer = parseOffer(data.update, installed);
    if (!expected) return { offer, download: null };
    if (!sameAndroidUpdate(offer, expected)) throw new Error('A versão disponível mudou. Consulte novamente.');
    const downloadUrl = (data.update as { downloadUrl?: unknown }).downloadUrl;
    if (typeof downloadUrl !== 'string') throw new Error('O download autorizado não está disponível.');
    const url = new URL(downloadUrl);
    if (url.protocol !== 'https:' || url.origin !== new URL(storageOrigin).origin || url.username || url.password || url.hash) {
      throw new Error('Não foi possível confirmar a origem do download.');
    }
    return { offer, download: { ...offer, downloadUrl } };
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener('abort', cancel);
  }
}
