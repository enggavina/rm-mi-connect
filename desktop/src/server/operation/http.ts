import { NextResponse } from 'next/server';
import { fixedOriginPost, SSO_HEADERS } from '../../app/auth/sso/handlers';
import { onlineFormSubmission, type OnlineFormSubmission } from '../../shared/online-form';
import { WorkshopContextError } from '../web/workshop-context';
import { OPERATION_COOKIE, OPERATION_DEVICE_COOKIE, OPERATION_LOGIN_PATH, operationCookieOptions,
  readOperationCredentials, readOperationText, readOperatorCredentials, type OperationSelection } from './policy';
import { loadBrowserCellStatus, loadBrowserCellStatusRequirements, operationService, submitBrowserCellStatus,
  loadBrowserProjectExecution, submitBrowserProjectComment, submitBrowserProjectExecution, submitBrowserProjectPhoto,
  loadBrowserStageApprovals, submitBrowserStageApproval,
  loadBrowserFormAnswerMedia, submitBrowserFormRevision,
  confirmBrowserForm, prepareBrowserForm, uploadBrowserFormMedia,
  lookupBrowserReceiving, prepareBrowserReceiving, runBrowserReceiving, uploadBrowserReceiving,
  type BrowserOperationResult } from './session';
import { commentSubmission, projectActivityPath } from './project-activity';
import { cellStatusSubmission, type CellStatusSubmission } from './cell-status';
import { executionPath, executionSubmission, type ExecutionPath, type ExecutionSubmission } from './project-execution';
import { stageApprovalSubmission, type StageApprovalSubmission } from './stage-approvals';
import { formRecordPath, formRevisionSubmission, type FormRecordPath, type FormRevisionSubmission } from './form-records';
import { formConfirmation, formPlanTicket, MAX_FORM_PAYLOAD_BYTES, proposedForm } from './form-evidence';
import { FORM_PLAN_ENVELOPE } from '../web/sso-crypto';
import { MAX_OPERATION_PHOTO_BYTES } from '../../shared/operation-photo';
import { AttachmentBodyTooLarge, boundedAttachmentForm } from '../web/project-dossier-upload';
import { openingProof, proposedReceiving, receivingLookup, receivingPlanAction, receivingPlanTicket } from './receiving-plan';
import { MAX_PROJECT_ATTACHMENT_BYTES } from '../web/project-dossier-policy';

function publicOrigin() {
  try {
    const configured = process.env.EM_PUBLIC_ORIGIN;
    const parsed = new URL(configured ?? '');
    if (configured !== parsed.origin || parsed.username || parsed.password) return null;
    if (parsed.protocol === 'https:' || (process.env.NODE_ENV !== 'production'
      && parsed.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname))) return parsed.origin;
  } catch { /* Configuration must be explicit. */ }
  return null;
}

function go(path: string, origin?: string | null) {
  return new NextResponse(null, { status: 303, headers: { ...SSO_HEADERS, Location: origin ? new URL(path, origin).href : path } });
}

function denied() {
  return NextResponse.json({ error: 'Solicitação não autorizada.' }, { status: 403, headers: SSO_HEADERS });
}

function setDeviceCookie(response: NextResponse, envelope = '', maxAge = 0) {
  response.cookies.set(OPERATION_DEVICE_COOKIE, envelope, operationCookieOptions(maxAge, OPERATION_LOGIN_PATH));
  return response;
}

function completeLogin(origin: string, { envelope, maxAge }: { envelope: string; maxAge: number }) {
  const response = go('/operacao', origin);
  response.cookies.set(OPERATION_COOKIE, envelope, operationCookieOptions(maxAge));
  return setDeviceCookie(response);
}

function requireOperator(origin: string, { envelope, maxAge }: { envelope: string; maxAge: number }) {
  const response = go('/operacao/login/operador', origin);
  response.cookies.set(OPERATION_COOKIE, '', operationCookieOptions(0));
  return setDeviceCookie(response, envelope, maxAge);
}

export async function signInOperation(request: Request, previousDevice?: string) {
  const origin = publicOrigin();
  if (!origin) return go('/operacao/login?erro=unavailable');
  if (!fixedOriginPost(request, origin)) return denied();
  const input = await readOperationCredentials(request);
  if (!input) return go('/operacao/login?erro=invalid', origin);
  try {
    // An already open login page may still submit both sets of credentials during rollout.
    if ('matricula' in input) {
      const session = await operationService.login(input);
      await operationService.cancelDeviceLogin(previousDevice).catch(() => undefined);
      return completeLogin(origin, session);
    }
    const device = await operationService.beginDeviceLogin(input);
    await operationService.cancelDeviceLogin(previousDevice).catch(() => undefined);
    return requireOperator(origin, device);
  } catch (error) {
    const code = error instanceof WorkshopContextError && error.status === 401 ? 'invalid'
      : error instanceof WorkshopContextError && error.status === 403 ? 'forbidden' : 'unavailable';
    const response = go(`/operacao/login?erro=${code}`, origin);
    response.cookies.set(OPERATION_COOKIE, '', operationCookieOptions(0));
    return response;
  }
}

export async function identifyOperation(request: Request, device?: string) {
  const origin = publicOrigin();
  if (!origin) return go('/operacao/login?erro=unavailable');
  if (!fixedOriginPost(request, origin)) return denied();
  const input = await readOperatorCredentials(request);
  if (!input) return go('/operacao/login/operador?erro=invalid', origin);
  const result = await operationService.identifyDeviceLogin(device, input);
  if (result.status === 'session') return setDeviceCookie(go('/operacao/login?erro=session', origin));
  if (result.status === 'ok') return completeLogin(origin, result);
  return go(`/operacao/login/operador?erro=${result.status}`, origin);
}

export async function cancelOperationLogin(request: Request, device?: string) {
  const origin = publicOrigin();
  if (!origin) return go('/operacao/login?erro=unavailable');
  if (!fixedOriginPost(request, origin)) return denied();
  await operationService.cancelDeviceLogin(device).catch(() => undefined);
  return setDeviceCookie(go('/operacao/login', origin));
}

export async function signOutOperation(request: Request, envelope?: string) {
  const origin = publicOrigin();
  if (!origin) return go('/operacao/login?erro=unavailable');
  if (!fixedOriginPost(request, origin)) return denied();
  await operationService.logout(envelope).catch(() => undefined);
  const response = go('/operacao/login', origin);
  response.cookies.set(OPERATION_COOKIE, '', operationCookieOptions(0));
  return response;
}

export async function switchOperationOperator(request: Request, envelope?: string) {
  const origin = publicOrigin();
  if (!origin) return go('/operacao/login?erro=unavailable');
  if (!fixedOriginPost(request, origin)) return denied();
  try {
    const device = await operationService.prepareOperatorSwitch(envelope);
    if (device) return requireOperator(origin, device);
  } catch {
    return go('/operacao/login?erro=unavailable', origin);
  }
  const response = go('/operacao/login?erro=session', origin);
  response.cookies.set(OPERATION_COOKIE, '', operationCookieOptions(0));
  return setDeviceCookie(response);
}

const submissionStatus = { ok: 200, session: 401, forbidden: 403, invalid: 422, changed: 412, conflict: 409, unavailable: 503 };
const projectActionStatus = { ...submissionStatus, missing: 404 };

export async function processOperationReceiving(request: Request, phase: string) {
  const origin = publicOrigin();
  if (!origin || !fixedOriginPost(request, origin)) return denied();
  const statuses = { ...projectActionStatus, tooLarge: 413, format: 415 };
  const respond = (outcome: { status: keyof typeof statuses }) =>
    NextResponse.json(outcome, { status: statuses[outcome.status], headers: SSO_HEADERS });
  if (phase === 'arquivo') {
    if (!/^multipart\/form-data;\s*boundary=/i.test(request.headers.get('content-type') ?? '')) return respond({ status: 'format' });
    let tooLarge = false;
    const result = await uploadBrowserReceiving(async () => {
      try {
        const body = await boundedAttachmentForm(request, FORM_PLAN_ENVELOPE + MAX_PROJECT_ATTACHMENT_BYTES + 16384);
        const ticket = receivingPlanTicket.safeParse(body.get('ticket'));
        const opening = openingProof.optional().safeParse(body.get('opening') ?? undefined);
        const asset = body.get('asset'), file = body.get('file');
        return ticket.success && opening.success && Array.from(body.keys()).length === (opening.data ? 4 : 3)
          && typeof asset === 'string' && asset.length === 36 && file && typeof file !== 'string'
          ? { ticket: ticket.data, opening: opening.data, asset, file } : null;
      } catch (error) {
        tooLarge = error instanceof AttachmentBodyTooLarge;
        return null;
      }
    });
    return respond(result.status === 'ok' ? tooLarge ? { status: 'tooLarge' } : result.data : { status: result.status });
  }
  if (phase !== 'buscar' && phase !== 'preparar' && phase !== 'confirmar') return respond({ status: 'missing' });
  const raw = await readOperationText(request, /^application\/json(?:\s*;|$)/i, phase === 'confirmar' ? FORM_PLAN_ENVELOPE + 8192 : 300_000);
  let body: unknown;
  try { body = JSON.parse(raw ?? 'null'); } catch { return respond({ status: 'invalid' }); }
  if (phase === 'buscar') {
    const input = receivingLookup.safeParse(body);
    if (!input.success) return respond({ status: 'invalid' });
    const result = await lookupBrowserReceiving(input.data);
    return respond(result.status === 'ok' ? { ...result.data, status: 'ok' } : { status: result.status });
  }
  if (phase === 'preparar') {
    const input = proposedReceiving.safeParse(body);
    if (!input.success) return respond({ status: 'invalid' });
    const result = await prepareBrowserReceiving(input.data);
    return respond(result.status === 'ok' ? result.data : { status: result.status });
  }
  const input = receivingPlanAction.safeParse(body);
  if (!input.success) return respond({ status: 'invalid' });
  const result = await runBrowserReceiving(input.data);
  return respond(result.status === 'ok' ? result.data : { status: result.status });
}

export async function processOperationForm(request: Request, phase: string) {
  const origin = publicOrigin();
  if (!origin || !fixedOriginPost(request, origin)) return denied();
  const respond = (outcome: { status: keyof typeof projectActionStatus | 'tooLarge' | 'format' }) =>
    NextResponse.json(outcome, { status: { ...projectActionStatus, tooLarge: 413, format: 415 }[outcome.status], headers: SSO_HEADERS });
  if (phase === 'arquivo') {
    if (!/^multipart\/form-data;\s*boundary=/i.test(request.headers.get('content-type') ?? '')) return respond({ status: 'format' });
    let tooLarge = false;
    const result = await uploadBrowserFormMedia(async () => {
      try {
        const body = await boundedAttachmentForm(request, FORM_PLAN_ENVELOPE + MAX_OPERATION_PHOTO_BYTES + 16384);
        const plan = formPlanTicket.safeParse(body.get('plan'));
        const asset = body.get('asset'), file = body.get('file');
        return Array.from(body.keys()).length === 3 && plan.success && typeof asset === 'string' && asset.length === 36
          && file && typeof file !== 'string' ? { plan: plan.data, asset, file } : null;
      } catch (error) {
        tooLarge = error instanceof AttachmentBodyTooLarge;
        return null;
      }
    });
    return respond(result.status === 'ok' ? tooLarge ? { status: 'tooLarge' } : result.data : { status: result.status });
  }
  if (phase !== 'preparar' && phase !== 'confirmar') return respond({ status: 'missing' });
  const raw = await readOperationText(request, /^application\/json(?:\s*;|$)/i, phase === 'preparar' ? MAX_FORM_PAYLOAD_BYTES : FORM_PLAN_ENVELOPE + 550_000);
  let content: unknown;
  try { content = JSON.parse(raw ?? 'null'); } catch { return respond({ status: 'invalid' }); }
  if (phase === 'preparar') {
    const input = proposedForm.safeParse(content);
    if (!input.success) return respond({ status: 'invalid' });
    const result = await prepareBrowserForm(input.data);
    return respond(result.status === 'ok' ? result.data : { status: result.status });
  }
  const input = formConfirmation.safeParse(content);
  if (!input.success) return respond({ status: 'invalid' });
  const result = await confirmBrowserForm(input.data);
  return respond(result.status === 'ok' ? result.data : { status: result.status });
}

export async function readOperationFormAnswerMedia(selection: FormRecordPath & { answerId: string; slot: string }) {
  const { answerId, slot, ...selectionPath } = selection;
  const path = formRecordPath.safeParse(selectionPath);
  if (!path.success || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(answerId) || !/^(assinatura|0|[1-9][0-9]{0,4})$/.test(slot)) {
    return operationAssetResponse({ status: 'missing' });
  }
  return operationAssetResponse(await loadBrowserFormAnswerMedia(path.data, answerId, slot));
}

export async function submitOperationFormRevision(request: Request, selection: FormRecordPath) {
  const origin = publicOrigin();
  if (!origin || !fixedOriginPost(request, origin)) return denied();
  const path = formRecordPath.safeParse(selection);
  if (!path.success) return NextResponse.json({ status: 'missing' }, { status: 404, headers: SSO_HEADERS });
  const body = await readOperationText(request, /^application\/json(?:\s*;|$)/i, 2_097_152);
  let input: FormRevisionSubmission;
  try {
    input = formRevisionSubmission.parse(JSON.parse(body ?? 'null'));
  } catch {
    return NextResponse.json({ status: 'invalid' }, { status: 422, headers: SSO_HEADERS });
  }
  const result = await submitBrowserFormRevision(path.data, input);
  const outcome = result.status === 'ok' ? result.data : { status: result.status };
  return NextResponse.json(outcome, { status: projectActionStatus[outcome.status], headers: SSO_HEADERS });
}

export async function readOperationStageApprovals(selection: { cellId: string; projectId: string }) {
  const path = projectActivityPath.safeParse(selection);
  const result = path.success ? await loadBrowserStageApprovals(path.data) : { status: 'missing' as const };
  const outcome = result.status === 'ok' ? { status: result.status, entry: result.data } : { status: result.status };
  return NextResponse.json(outcome, { status: projectActionStatus[outcome.status], headers: SSO_HEADERS });
}

export async function submitOperationStageApproval(request: Request, selection: { cellId: string; projectId: string }) {
  const origin = publicOrigin();
  if (!origin || !fixedOriginPost(request, origin)) return denied();
  const path = projectActivityPath.safeParse(selection);
  if (!path.success) return NextResponse.json({ status: 'missing' }, { status: 404, headers: SSO_HEADERS });
  const body = await readOperationText(request, /^application\/json(?:\s*;|$)/i, 131_072);
  let input: StageApprovalSubmission;
  try {
    input = stageApprovalSubmission.parse(JSON.parse(body ?? 'null'));
  } catch {
    return NextResponse.json({ status: 'invalid' }, { status: 422, headers: SSO_HEADERS });
  }
  const result = await submitBrowserStageApproval(path.data, input);
  const outcome = result.status === 'ok' ? result.data : { status: result.status };
  return NextResponse.json(outcome, { status: projectActionStatus[outcome.status], headers: SSO_HEADERS });
}

export async function readOperationExecution(selection: ExecutionPath) {
  const path = executionPath.safeParse(selection);
  const result = path.success ? await loadBrowserProjectExecution(path.data) : { status: 'missing' as const };
  const outcome = result.status === 'ok' ? { status: result.status, entry: result.data } : { status: result.status };
  return NextResponse.json(outcome, { status: projectActionStatus[outcome.status], headers: SSO_HEADERS });
}

export async function submitOperationExecution(request: Request, selection: ExecutionPath) {
  const origin = publicOrigin();
  if (!origin || !fixedOriginPost(request, origin)) return denied();
  const path = executionPath.safeParse(selection);
  if (!path.success) return NextResponse.json({ status: 'missing' }, { status: 404, headers: SSO_HEADERS });
  const body = await readOperationText(request, /^application\/json(?:\s*;|$)/i, 8192);
  let input: ExecutionSubmission;
  try {
    input = executionSubmission.parse(JSON.parse(body ?? 'null'));
  } catch {
    return NextResponse.json({ status: 'invalid' }, { status: 422, headers: SSO_HEADERS });
  }
  const result = await submitBrowserProjectExecution(path.data, input);
  const outcome = result.status === 'ok' ? result.data : { status: result.status };
  return NextResponse.json(outcome, { status: projectActionStatus[outcome.status], headers: SSO_HEADERS });
}

export function operationAssetResponse(result: BrowserOperationResult<string>) {
  const headers = { ...SSO_HEADERS, 'X-Content-Type-Options': 'nosniff' };
  if (result.status === 'ok') {
    return new Response(null, { status: 303, headers: { ...headers, Location: result.data } });
  }
  const messages = { session: 'Identifique novamente o operador para abrir o arquivo.',
    forbidden: 'Arquivo indisponível para este operador.',
    missing: 'Arquivo indisponível neste projeto.',
    unavailable: 'Não foi possível abrir o arquivo. Tente novamente.' };
  return new Response(messages[result.status], {
    status: projectActionStatus[result.status], headers: { ...headers, 'Content-Type': 'text/plain; charset=utf-8' },
  });
}

export async function submitOperationForm(request: Request, envelope: string | undefined, selection: OperationSelection) {
  const origin = publicOrigin();
  if (!origin || !fixedOriginPost(request, origin)) return denied();
  if (!envelope) return NextResponse.json({ status: 'session' }, { status: 401, headers: SSO_HEADERS });
  const body = await readOperationText(request, /^application\/json(?:\s*;|$)/i, 512_000);
  let input: OnlineFormSubmission;
  try {
    input = onlineFormSubmission.parse(JSON.parse(body ?? 'null'));
  } catch {
    return NextResponse.json({ status: 'invalid' }, { status: 422, headers: SSO_HEADERS });
  }
  const result = await operationService.submitForm(envelope, selection, input);
  return NextResponse.json(result, { status: submissionStatus[result.status], headers: SSO_HEADERS });
}

export async function submitOperationComment(request: Request, selection: { cellId: string; projectId: string }) {
  const origin = publicOrigin();
  if (!origin || !fixedOriginPost(request, origin)) return denied();
  const path = projectActivityPath.safeParse(selection);
  if (!path.success) return NextResponse.json({ status: 'missing' }, { status: 404, headers: SSO_HEADERS });
  const text = await readOperationText(request, /^application\/json(?:\s*;|$)/i, 131_072);
  try {
    const input = commentSubmission.parse(JSON.parse(text ?? 'null'));
    const result = await submitBrowserProjectComment(path.data, input);
    const outcome = result.status === 'ok' ? result.data : { status: result.status };
    const payload = outcome.status === 'ok' && result.status === 'ok' ? { ...outcome, author: result.operatorName } : outcome;
    return NextResponse.json(payload, { status: outcome.status === 'missing' ? 404 : submissionStatus[outcome.status],
      headers: SSO_HEADERS });
  } catch {
    return NextResponse.json({ status: 'invalid' }, { status: 422, headers: SSO_HEADERS });
  }
}

export async function readOperationCellStatus(request: Request, selection: { cellId: string; projectId: string }) {
  const path = projectActivityPath.safeParse(selection);
  if (!path.success) return NextResponse.json({ status: 'missing' }, { status: 404, headers: SSO_HEADERS });
  const requirements = new URL(request.url).searchParams.get('requisitos') === '1';
  const result = requirements ? await loadBrowserCellStatusRequirements(path.data) : await loadBrowserCellStatus(path.data);
  return NextResponse.json(result.status === 'ok' ? result.data : { status: result.status },
    { status: projectActionStatus[result.status], headers: SSO_HEADERS });
}

export async function submitOperationCellStatus(request: Request, selection: { cellId: string; projectId: string }) {
  const origin = publicOrigin();
  if (!origin || !fixedOriginPost(request, origin)) return denied();
  const path = projectActivityPath.safeParse(selection);
  if (!path.success) return NextResponse.json({ status: 'missing' }, { status: 404, headers: SSO_HEADERS });
  const text = await readOperationText(request, /^application\/json(?:\s*;|$)/i, 4096);
  let input: CellStatusSubmission;
  try {
    input = cellStatusSubmission.parse(JSON.parse(text ?? 'null'));
  } catch {
    return NextResponse.json({ status: 'invalid' }, { status: 422, headers: SSO_HEADERS });
  }
  const result = await submitBrowserCellStatus(path.data, input);
  const outcome = result.status === 'ok' ? result.data : { status: result.status };
  return NextResponse.json(outcome, { status: projectActionStatus[outcome.status], headers: SSO_HEADERS });
}

const photoStatus = { ...projectActionStatus, blocked: 409, tooLarge: 413, format: 415 };

export async function submitOperationPhoto(request: Request, selection: { cellId: string; projectId: string }) {
  const origin = publicOrigin();
  if (!origin || !fixedOriginPost(request, origin)) return denied();
  const path = projectActivityPath.safeParse(selection);
  if (!path.success) return NextResponse.json({ status: 'missing' }, { status: 404, headers: SSO_HEADERS });
  const result = await submitBrowserProjectPhoto(path.data, request);
  const outcome = result.status === 'ok' ? result.data : { status: result.status };
  return NextResponse.json(outcome, { status: photoStatus[outcome.status], headers: SSO_HEADERS });
}
