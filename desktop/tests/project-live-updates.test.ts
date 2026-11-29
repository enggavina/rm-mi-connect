import test from 'node:test';
import assert from 'node:assert/strict';
import type { getWebUser } from '../src/server/web/auth';
import { createWebData } from '../src/server/web/data';
import { handleProjectLiveVersion } from '../src/server/web/project-live-data';
import type { CorporateCapability } from '../src/server/web/sso-policy';
import { WorkshopContextError } from '../src/server/web/workshop-context';

const project = '97000000-0000-4000-8000-000000000001';
const version = 'ab'.repeat(32);
type Access = NonNullable<Awaited<ReturnType<typeof getWebUser>>>;
const client = { from() { assert.fail('no direct table read'); }, rpc() { assert.fail('no direct RPC'); } } as unknown as Access['client'];
const readProject: CorporateCapability[] = ['em.portal.read', 'em.projects.read'];

function scenario(options: { capabilities?: CorporateCapability[]; result?: unknown; denied?: boolean; signedIn?: boolean } = {}) {
  const capabilities = options.capabilities ?? readProject;
  const access = { client, user: { id: project }, profile: { id: project, perfil: 'administrador' },
    sso: { sessionHash: 'local-test', bindingId: project, subject: project, capabilities } } as Access;
  const authorizationCalls: unknown[] = [], readCalls: unknown[] = [];
  function request(params: string, projectId = project) {
    return handleProjectLiveVersion(new Request(`https://workshop.example/api/web/projects/${projectId}/activity?${params}`), projectId, {
      getWebUser: async required => { authorizationCalls.push(required); return options.signedIn === false ? null : access; },
      readOperations: async () => async (name, args) => {
        readCalls.push([name, args]);
        if (options.denied) throw new WorkshopContextError('WORKSHOP_FORBIDDEN');
        return Object.hasOwn(options, 'result') ? options.result : version;
      },
    });
  }
  return { authorizationCalls, readCalls, request };
}

test('only one workshop project version is sent, with the exact authorised gallery filter', async () => {
  const f = scenario({ capabilities: [...readProject, 'em.photos.read', 'em.planning.read'] });
  const response = await f.request('tab=fotos&selected=1');
  assert.deepEqual(f.authorizationCalls, [readProject]);
  assert.deepEqual(f.readCalls, [['project_live', { id: project, tab: 'fotos', planning: true, selected_only: true }]]);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
  assert.equal(response.headers.get('Vary'), 'Cookie');
  assert.deepEqual(await response.json(), { version });
});

test('anonymous users, unauthorized areas, and untrusted route filters never start a workshop read', async () => {
  const anonymous = scenario({ signedIn: false });
  assert.equal((await anonymous.request('tab=informacoes')).status, 401);
  assert.equal(anonymous.readCalls.length, 0);
  const f = scenario();
  for (const tab of ['roteiro', 'planejamento', 'formularios', 'fotos', 'comentarios']) {
    assert.equal((await f.request(`tab=${tab}`)).status, 403);
  }
  for (const query of ['tab=documentos', 'tab=fotos&selected=0', 'tab=informacoes&selected=1',
    'tab=fotos&workshop=BRJ', 'tab=informacoes&tab=informacoes', 'tab=fotos&selected=1&selected=1', '']) {
    assert.equal((await f.request(query)).status, 400);
  }
  assert.equal((await f.request('tab=informacoes', 'OS 1811')).status, 400);
  assert.equal(f.readCalls.length, 0);
});

test('out-of-scope and invalid workshop results contain no identifiers, timestamps, or rows', async () => {
  for (const [f, expected] of [[scenario({ result: null }), 404], [scenario({ denied: true }), 403],
    [scenario({ result: { version, project } }), 503]] as const) {
    const response = await f.request('tab=informacoes');
    assert.equal(response.status, expected);
    assert.equal(await response.text(), '');
  }
});

test('the initial snapshot asks for a version only when the project and tab are authorized', async () => {
  const calls: unknown[] = [];
  const data = (caps: CorporateCapability[]) => createWebData(client, caps, undefined, async (resource, args) => {
    calls.push([resource, args.live_tab]);
    return { project: { id: project }, client: null, equipment: null, hasAllocations: false, complete: true,
      allocations: [], cells: [], forms: [], records: [], stages: [], comments: [], users: [], attachments: [], documents: [],
      photos: [], photoTotal: 0, photoPage: 1, photoPageSize: 24, liveVersion: version };
  });
  const allowed = data([...readProject, 'em.forms.read']);
  assert.equal((await allowed.getProject(project, { liveTab: 'formularios' }))?.liveVersion, version);
  assert.equal((await allowed.getProject(project))?.liveVersion, undefined);
  assert.equal((await data(readProject).getProject(project, { liveTab: 'formularios' }))?.liveVersion, undefined);
  assert.deepEqual(calls, [['project_detail', 'formularios'], ['project_detail', undefined], ['project_detail', undefined]]);
});
