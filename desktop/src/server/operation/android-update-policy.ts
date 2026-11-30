import { z } from 'zod';
import { androidApkRelease, androidBuildCode, approvedAndroidApkDownload, type AndroidApkRelease } from '../web/android-apk';
import { WorkshopContextError, type WorkshopContext } from '../web/workshop-context';
import { operatorToken, readOperationText } from './policy';

const officeCode = z.string().regex(/^[A-Z0-9][A-Z0-9_-]{0,39}$/);
const deviceIds = z.array(z.uuid()).min(1).max(128);
const downloadRequest = z.object({ build: androidBuildCode }).strict();
const headers = {
  'Cache-Control': 'private, no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
};
const messages = {
  400: 'Solicitação de atualização inválida.',
  401: 'Identifique novamente o operador neste dispositivo.',
  403: 'Atualização indisponível para este dispositivo.',
  409: 'A versão disponível mudou. Consulte as atualizações do EM novamente.',
  503: 'Não foi possível consultar a atualização do EM. Tente novamente.',
};
const json = (value: unknown, status = 200) => Response.json(value, { status, headers });
const failure = (status: keyof typeof messages) => json({ error: messages[status] }, status);

type Authority = { p_auth_user_id: string; p_workshop_context: WorkshopContext };
type Dependencies = {
  authorize(bearer: string, operatorToken: string): Promise<Authority>;
  sign(release: AndroidApkRelease): Promise<string | null>;
  configuration(): { release: string | undefined; targets: string | undefined };
};

function readRollout({ release, targets }: ReturnType<Dependencies['configuration']>) {
  if (!release || !targets || release.length > 512 || targets.length > 8192) return null;
  const [office, deviceList, ...extra] = targets.trim().split('=');
  if (extra.length || !officeCode.safeParse(office).success) return null;
  const enrolled = deviceIds.safeParse(deviceList?.split(',').map(id => id.trim().toLowerCase()));
  if (!enrolled.success) return null;
  try {
    const parsed = androidApkRelease.safeParse(JSON.parse(release));
    return parsed.success ? { release: parsed.data, office, devices: new Set(enrolled.data) } : null;
  } catch {
    return null;
  }
}

export function createAndroidUpdateService(deps: Dependencies) {
  async function respond(request: Request, download: boolean) {
    const bearer = request.headers.get('authorization')?.match(/^Bearer ([A-Za-z0-9_.-]{50,2800})$/i)?.[1];
    const delegation = operatorToken.safeParse(request.headers.get('x-em-operator-token'));
    if (!bearer || !delegation.success) return failure(401);
    const installed = request.headers.get('x-em-android-build')?.match(/^\d{1,3}\.\d{1,3}\.\d{1,3}\/(\d{1,10})$/);
    const build = androidBuildCode.safeParse(Number(installed?.[1]));
    if (!build.success || new URL(request.url).search) return failure(400);
    let requested: number | undefined;
    if (download) {
      const raw = await readOperationText(request, /^application\/json(?:\s*;|$)/i, 128);
      try { requested = downloadRequest.parse(JSON.parse(raw ?? 'null')).build; }
      catch { return failure(400); }
    }
    try {
      const rollout = readRollout(deps.configuration());
      if (!rollout) return download ? failure(403) : json({ update: null });
      const { p_auth_user_id: device, p_workshop_context: { workshop } } = await deps.authorize(bearer, delegation.data);
      if (workshop.code !== rollout.office || !rollout.devices.has(device)) {
        return download ? failure(403) : json({ update: null });
      }
      const update = rollout.release;
      if (!download) return json({ update: update.build > build.data ? update : null });
      if (update.build <= build.data || update.build !== requested) return failure(409);
      const downloadUrl = approvedAndroidApkDownload(await deps.sign(update), update);
      return downloadUrl ? json({ update: { ...update, downloadUrl } }) : failure(503);
    } catch (error) {
      const status = error instanceof WorkshopContextError ? error.status : 503;
      return failure(status);
    }
  }
  return {
    check: (request: Request) => respond(request, false),
    download: (request: Request) => respond(request, true),
  };
}
