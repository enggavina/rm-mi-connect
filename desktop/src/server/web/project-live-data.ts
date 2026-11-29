import type { getWebUser } from './auth';
import { hasWebCapability } from './auth-policy';
import { uuid } from './policy';
import { CorporateAuthError } from './sso-policy';
import { WorkshopContextError } from './workshop-context';
import { readWorkshopOperations } from './workshop-operation-reader';
import { workshopReadCapabilities } from './workshop-read-policy';
import { projectLiveTab, projectLiveVersion, type ProjectLiveTab } from '../../shared/project-live';

type Access = NonNullable<Awaited<ReturnType<typeof getWebUser>>>;
type Dependencies = { getWebUser: typeof getWebUser; readOperations?: typeof readWorkshopOperations };
const headers = { 'Cache-Control': 'private, no-store', Vary: 'Cookie', 'X-Content-Type-Options': 'nosniff' };
const error = (status: number) => new Response(null, { status, headers });

function liveArgs(access: Access, id: string, tab: ProjectLiveTab, selected: boolean) {
  const args = { id, tab, planning: hasWebCapability(access, 'em.planning.read'), selected_only: selected };
  if (!workshopReadCapabilities('project_live', args).every(capability => hasWebCapability(access, capability))) throw new CorporateAuthError('CORP_FORBIDDEN');
  return args;
}

export async function handleProjectLiveVersion(request: Request, projectId: string, dependencies: Dependencies) {
  try {
    const access = await dependencies.getWebUser(['em.portal.read', 'em.projects.read']);
    if (!access?.sso) return error(401);
    const id = uuid.safeParse(projectId);
    const params = new URL(request.url).searchParams;
    const tab = projectLiveTab(params.get('tab'));
    const selected = params.get('selected');
    if (!id.success || !tab || params.getAll('tab').length !== 1 || params.getAll('selected').length > 1
      || [...params.keys()].some(key => key !== 'tab' && key !== 'selected')
      || selected !== null && (tab !== 'fotos' || selected !== '1')) return error(400);

    const args = liveArgs(access, id.data.toLowerCase(), tab, selected === '1');
    const read = await (dependencies.readOperations ?? readWorkshopOperations)(access);
    if (!read) return error(401);
    const result: unknown = await read('project_live', args);
    if (result === null) return error(404);
    const version = projectLiveVersion(result);
    if (!version) return error(503);
    return Response.json({ version }, { headers });
  } catch (cause) {
    return error(cause instanceof CorporateAuthError || cause instanceof WorkshopContextError ? cause.status : 503);
  }
}
