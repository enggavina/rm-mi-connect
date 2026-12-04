import assert from 'node:assert/strict';
import test from 'node:test';
import { createProjectOverdueTick } from '../src/server/planning/project-overdue-worker';

function receipt(state: 'waiting' | 'pending' | 'completed', next: number, updated = 0, total = updated) {
  return { state, business_day: '2026-12-03', updated, total_updated: total, next_poll_at: new Date(next).toISOString() };
}

test('worker waits for the database schedule, follows batches and sleeps until tomorrow after completion', async () => {
  let now = Date.parse('2026-12-03T03:04:00Z'), calls = 0;
  const logs: string[] = [];
  const due = now + 60_000;
  const tomorrow = due + 86_400_000;
  const responses = [receipt('waiting', due), receipt('pending', due + 15_000, 200), receipt('completed', tomorrow, 3, 203)];
  const tick = createProjectOverdueTick(async () => ({ data: responses[calls++], error: null }), () => now,
    { info: value => logs.push(value), error: assert.fail });
  assert.equal(await tick(), true);
  now = due - 1;
  assert.equal(await tick(), true);
  assert.equal(calls, 1);
  now = due;
  assert.equal(await tick(), true);
  now = due + 15_000;
  assert.equal(await tick(), true);
  now = tomorrow - 1;
  assert.equal(await tick(), true);
  assert.equal(calls, 3);
  assert.deepEqual(logs.map(log => JSON.parse(log).state), ['pending', 'completed']);
  assert.equal(JSON.parse(logs[1]).total_updated, 203);
});

test('worker retries transport errors and invalid receipts without logging private response data', async () => {
  let now = Date.parse('2026-12-03T03:05:00Z'), calls = 0;
  const logs: string[] = [];
  const responses = [
    { data: null, error: { code: '57014', message: 'private response' } },
    { data: { ...receipt('completed', now + 60_000), payload: 'private object' }, error: null },
    { data: receipt('completed', now + 86_400_000, 1), error: null },
  ];
  const tick = createProjectOverdueTick(async () => responses[calls++], () => now,
    { info: value => logs.push(value), error: value => logs.push(value) });
  assert.equal(await tick(), false);
  now += 59_000;
  assert.equal(await tick(), true);
  assert.equal(calls, 1);
  now += 1000;
  assert.equal(await tick(), false);
  now += 60_000;
  assert.equal(await tick(), true);
  assert.equal(calls, 3);
  assert.deepEqual(logs.map(log => JSON.parse(log).code), ['57014', 'invalid_receipt', undefined]);
  assert.doesNotMatch(logs.join(' '), /private/);
});
