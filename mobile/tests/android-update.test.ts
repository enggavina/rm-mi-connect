import assert from 'node:assert/strict';
import test from 'node:test';
import { androidUpdateBuild, requestAndroidUpdate } from '../src/core/android-update';

const installed = { version: '1.2.36', build: 39 };
const release = { version: '1.2.37', build: 40, bytes: 39_185_010, sha256: 'a'.repeat(64) };
const origin = 'https://project.supabase.co';
const downloadUrl = `${origin}/storage/v1/object/sign/rm-aplicativo-android/1.2.37/${release.sha256}/em-mi-electric-brasil-1.2.37-piloto.apk?token=opaque`;
const credentials = { deviceToken: 'tablet-session', operatorToken: 'operator-delegation' };

function call(reply: unknown, expected = false, status = 200) {
  const signal = new AbortController().signal;
  return requestAndroidUpdate(credentials, installed, origin, signal, expected ? release : undefined, async (url, options) => {
    assert.match(String(url), /^https:\/\/em-web-production\.up\.railway\.app\/api\/mobile\/android\/atualizacao$/);
    assert.equal(options?.redirect, 'error');
    const headers = new Headers(options?.headers);
    assert.equal(headers.get('X-EM-Android-Build'), '1.2.36/39');
    assert.equal(headers.get('Authorization'), 'Bearer tablet-session');
    assert.equal(headers.get('X-EM-Operator-Token'), 'operator-delegation');
    assert.equal(options?.method, expected ? 'POST' : 'GET');
    assert.equal(options?.body, expected ? JSON.stringify({ build: release.build }) : undefined);
    return Response.json(reply, { status });
  });
}

test('the Android offers check neither fetches nor returns an APK', async () => {
  assert.deepEqual(await call({ update: null }), { offer: null, download: null });
  assert.deepEqual(await call({ update: release }), { offer: release, download: null });
});

test('the update client requires a newer installed build and sane size and digest', async () => {
  assert.equal(androidUpdateBuild('1.2.36', -1), null);
  await assert.rejects(call({ update: { ...release, build: installed.build } }));
  await assert.rejects(call({ update: { ...release, sha256: 'bad', bytes: 60_000_000 } }));
});

test('the download must match the displayed release and come from the configured private storage origin', async () => {
  assert.deepEqual(await call({ update: { ...release, downloadUrl } }, true), { offer: release, download: { ...release, downloadUrl } });
  await assert.rejects(call({ update: { ...release, build: 41, downloadUrl } }, true), /mudou/);
  await assert.rejects(call({ update: { ...release, downloadUrl: downloadUrl.replace(origin, 'https://another.supabase.co') } }, true), /origem/);
  await assert.rejects(call({}, true, 409), /mudou/);
});
