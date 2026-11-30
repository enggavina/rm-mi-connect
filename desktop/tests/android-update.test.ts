import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createAndroidUpdateService } from '../src/server/operation/android-update-policy';
import { androidApkObject } from '../src/server/web/android-apk';
import { WorkshopContextError, type WorkshopContext } from '../src/server/web/workshop-context';

const device = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const operator = 'b'.repeat(64);
const bearer = 'a'.repeat(50);
const release = { version: '2.3.4', build: 135, bytes: 38_839_016, sha256: 'c'.repeat(64) };
const config = { release: JSON.stringify(release), targets: `BMA=${device}` };
const endpoint = 'https://em.example/api/mobile/android/atualizacao';
const object = androidApkObject(release);
const signed = `${object.platformOrigin}/storage/v1/object/sign/${object.bucket}/${object.key}?token=abc&download=${object.file}`;

function request({ post, installed = '2.3.3/134', delegation = operator, query = '' }:
  { post?: unknown; installed?: string; delegation?: string; query?: string } = {}) {
  return new Request(endpoint + query, {
    method: post === undefined ? 'GET' : 'POST',
    headers: { Authorization: `Bearer ${bearer}`, 'X-EM-Operator-Token': delegation,
      'X-EM-Android-Build': installed, 'Content-Type': 'application/json' },
    ...(post !== undefined && { body: JSON.stringify(post) }),
  });
}

function authority(code = 'BMA', id = device) {
  return { p_auth_user_id: id, p_workshop_context: { workshop: { code } } as WorkshopContext };
}

test('only issues a signed link on exact-build download after fresh tablet and operator verification', async () => {
  const calls: string[] = [];
  const update = createAndroidUpdateService({
    configuration: () => config,
    authorize: async (token, delegation) => {
      calls.push('authorize');
      assert.equal(token, bearer);
      assert.equal(delegation, operator);
      return authority();
    },
    sign: async version => {
      calls.push('sign');
      assert.deepEqual(version, release);
      return signed;
    },
  });

  const check = await update.check(request());
  assert.equal(check.status, 200);
  assert.equal(check.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(await check.json(), { update: release });
  assert.deepEqual(calls, ['authorize']);

  const response = await update.download(request({ post: { build: release.build } }));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('referrer-policy'), 'no-referrer');
  assert.deepEqual(await response.json(), { update: { ...release, downloadUrl: signed } });
  assert.deepEqual(calls, ['authorize', 'authorize', 'sign']);
});

test('other office and other tablet receive neither the offer nor the APK', async () => {
  for (const identity of [authority('BRJ'), authority('BMA', 'dddddddd-dddd-4ddd-8ddd-dddddddddddd')]) {
    const update = createAndroidUpdateService({
      configuration: () => config,
      authorize: async () => identity,
      sign: async () => assert.fail('Unenrolled identity must never receive a link'),
    });
    assert.deepEqual(await (await update.check(request())).json(), { update: null });
    assert.equal((await update.download(request({ post: { build: release.build } }))).status, 403);
  }
});

test('stops downloads when the release changes, workshop access expires or the tablet is current', async () => {
  let permitted = true;
  const update = createAndroidUpdateService({
    configuration: () => config,
    authorize: async () => {
      if (!permitted) throw new WorkshopContextError('WORKSHOP_FORBIDDEN');
      return authority();
    },
    sign: async () => assert.fail('Ineligible download must never be signed'),
  });
  const current = '2.3.4/135';
  const ahead = '2.3.5/136';
  for (const installed of [current, ahead]) {
    assert.deepEqual(await (await update.check(request({ installed }))).json(), { update: null });
    assert.equal((await update.download(request({ installed, post: { build: release.build } }))).status, 409);
  }
  assert.equal((await update.download(request({ post: { build: release.build - 1 } }))).status, 409);
  assert.deepEqual(await (await update.check(request())).json(), { update: release });
  permitted = false;
  assert.equal((await update.download(request({ post: { build: release.build } }))).status, 403);
});

test('rejects malformed requests and disables an incomplete or invalid rollout', async () => {
  for (const configuration of [
    { ...config, release: undefined },
    { ...config, release: JSON.stringify({ ...release, downloadUrl: signed }) },
    { ...config, release: JSON.stringify({ ...release, sha256: '../outro.apk' }) },
    { ...config, release: JSON.stringify({ ...release, bytes: 50 * 1024 * 1024 + 1 }) },
    { ...config, targets: undefined },
    { ...config, targets: 'BMA=*' },
  ]) {
    const update = createAndroidUpdateService({
      configuration: () => configuration,
      authorize: async () => assert.fail('Misconfigured rollout must not request workshop authority'),
      sign: async () => assert.fail('Misconfigured rollout must never be signed'),
    });
    assert.deepEqual(await (await update.check(request())).json(), { update: null });
    assert.equal((await update.download(request({ post: { build: release.build } }))).status, 403);
    assert.equal((await update.check(new Request(endpoint))).status, 401);
    assert.equal((await update.check(request({ delegation: 'invalid' }))).status, 401);
    assert.equal((await update.check(request({ installed: '2.3.4/2100000001' }))).status, 400);
    assert.equal((await update.check(request({ query: '?workshop=BMA' }))).status, 400);
    assert.equal((await update.download(request({ post: { build: release.build, office: 'BMA' } }))).status, 400);
  }
});

test('verifies that the signed URL belongs to the private, immutable APK requested', async () => {
  for (const url of [null, 'invalid', signed.replace('/sign/', '/public/'),
    signed.replace(release.sha256, 'other-apk'), signed.replace('token=abc', 'token='),
    signed.replace(object.platformOrigin, 'https://elsewhere.example'), signed + '&token=duplicate']) {
    const update = createAndroidUpdateService({
      configuration: () => config,
      authorize: async () => authority(),
      sign: async () => url,
    });
    assert.equal((await update.download(request({ post: { build: release.build } }))).status, 503);
  }
});
