import assert from 'node:assert/strict';
import test from 'node:test';
import {
  identify,
  collectAntigravityQuota,
  geminiModelGroups,
  observed,
  standardQuota,
  nativeQuota,
  quotaScheduler,
  resolveQuota,
  identity,
} from './quota.js';
import { expandPlans, fingerprint, persistPlans } from './plans.js';

test('Gemini model fallback groups matching snapshots without inventing windows', () => {
  const quotaInfo = { remainingFraction: 0.045795, resetTime: '2026-12-28T13:00:00Z' };
  const [group] = geminiModelGroups({ models: {
    'gemini-a': { quotaInfo }, 'gemini-b': { quotaInfo },
    'gemini-c': { quota_info: { remaining_fraction: 0 } },
    'gemini-d': {}, 'claude-test': { quotaInfo },
  } });
  assert.equal(group.buckets.length, 2);
  assert.equal(group.buckets[0].description, 'gemini-a, gemini-b');
  assert.equal(group.buckets[0].remainingFraction, 0.045795);
  assert.equal(group.buckets[0].resetTime, quotaInfo.resetTime);
  assert.equal(group.buckets[1].remainingFraction, 0);
  assert.deepEqual(geminiModelGroups({ models: {} }), []);
});

test('Antigravity merges partial daily results until Gemini appears', async () => {
  const calls = [];
  const weekly = { id: 'claude-week', window: 'weekly', remainingFraction: 0 };
  const result = await collectAntigravityQuota([1, 2, 3, 4], async (n) => {
    calls.push(n);
    if (n === 2) throw Error('network');
    return {
      serverTimeOffsetMs: n,
      groups: n === 1 ? [{ id: 'claude', buckets: [weekly] }] : [
        { id: 'claude', buckets: [{ ...weekly, remainingFraction: 1 }, { id: 'short', window: '5h' }] },
        { id: 'pool', buckets: [{ id: 'gemini-week', window: 'weekly' }] },
      ],
    };
  });
  assert.deepEqual(calls, [1, 2, 3]);
  assert.equal(result.serverTimeOffsetMs, 1);
  assert.deepEqual(result.groups[0].buckets, [{ id: 'short', window: '5h' }, weekly]);
  assert.equal(result.groups[1].buckets[0].id, 'gemini-week');
});

test('Antigravity preserves partial data and stops on auth or rate limits', async () => {
  for (const status of [401, 403, 429]) {
    const error = Object.assign(Error('stop'), { status });
    let calls = 0;
    const fetch = async () => { calls++; throw error; };
    await assert.rejects(collectAntigravityQuota([1, 2], fetch), error);
    const groups = [{ id: 'claude', buckets: [{ id: 'short', window: '5h' }] }];
    const result = await collectAntigravityQuota([0, 1, 2], async n => n ? fetch() : { groups });
    assert.deepEqual(result.groups, groups);
    assert.equal(calls, 2);
  }
  await assert.rejects(collectAntigravityQuota([1], async () => ({ groups: [] })), /空的额度/);
});

test('registered and declarative providers are discoverable independently of filenames', async () => {
  const f = { name: 'codex-abc.json', provider: 'fixture', auth_index: '1' };
  for (const capability of [
    identify({ ...f, quota_probe: {} }),
    identify(f, null, [{ supported_providers: ['fixture'] }]),
  ]) {
    assert.equal(capability.provider, 'fixture');
    const payload = {
      summary: [{ label: '存量', value: 0 }],
      groups: [{ display_name: 'A', buckets: [{ remaining_fraction: 0 }, {}] }],
    };
    const { data } = await resolveQuota(capability, { standard: async () => payload });
    assert.equal(data.metrics[0].value, 0);
    assert.equal(data.windows[0].remaining, 0);
    assert.equal(data.windows[1].remaining, null);
    assert.equal(data.windows[1].reset, null);
  }
  assert.equal(identify(f).canRefresh, false);
  assert.equal(identify({ ...f, provider: 'nexus' }, { kind: 'workbuddy' }).provider, 'workbuddy');
  assert.equal(observed({ quota: { signals: { left: 0 } } }).metrics[0].value, 0);
  assert.throws(() => standardQuota({}));
});
test('passive quota shows one snapshot, never raw headers or invented balances', () => {
  const time = '2026-12-12T20:06:00Z';
  const signals = {
    'X-Codex-Primary-Used-Percent': '78',
    'X-Codex-Primary-Window-Minutes': '300',
    'X-Codex-Primary-Reset-At': '1797121662',
    'x-codex-secondary-used-percent': '12',
    'x-codex-secondary-window-minutes': '10080',
    'X-Codex-Credits-Balance': '0',
    unexpected: 'not for display',
  };
  const quota = { observed_at: time, signals };
  const obs = observed({
    provider: 'codex',
    quota,
    model_quotas: { review: quota, another: quota },
  });
  assert.deepEqual(
    obs.windows.map((w) => [w.label, w.remaining]),
    [
      ['5 小时', 22],
      ['每周', 88],
    ],
  );
  assert.equal(obs.windows[0].reset, 1797121662000);
  assert.equal(obs.model, '');
  assert.doesNotMatch(JSON.stringify(obs), /codex|unexpected|not for display/i);
  assert.equal(observed({ provider: 'codex', model_quotas: { review: quota } }).model, 'review');
  assert.equal(observed({ quota: { signals: { unknown: 'not for display' } } }), null);
});
test('disabled credentials participate in individual and batch refresh without toggling', async () => {
  const f = Object.freeze({
    provider: 'antigravity',
    auth_index: 'off',
    disabled: true,
    canRefresh: true,
  });
  const calls = [];
  const s = quotaScheduler(
    async (file) => {
      calls.push(file.auth_index);
      return { data: {} };
    },
    () => {},
    new AbortController().signal,
  );
  assert.equal(await s.refresh(f, true), 'success');
  assert.deepEqual(await s.batch([f, { auth_index: 'no-adapter', canRefresh: false }], () => {}), {
    total: 2,
    pending: 0,
    success: 1,
    failed: 0,
    skipped: 1,
  });
  assert.deepEqual(calls, ['off', 'off']);
  assert.equal(f.disabled, true);
});
test('fallback is restricted to missing capabilities, never a login or rate error', async () => {
  const file = identify({ provider: 'codex', auth_index: 'x', supports_quota: true });
  for (const status of [401, 403, 429, 502, undefined]) {
    await assert.rejects(
      resolveQuota(file, {
        standard: async () => {
          throw Object.assign(Error('failed'), { status });
        },
        codex: () => assert.fail(),
      }),
      /failed/,
    );
  }
  assert.equal(
    (
      await resolveQuota(file, {
        standard: async () => {
          throw Object.assign(Error(), { status: 501 });
        },
        codex: () => 1,
      })
    ).data,
    1,
  );
});
test('native adapters query only account data and preserve zero remaining', async () => {
  for (const [provider, body] of [
    ['claude', { five_hour: { utilization: 100 } }],
    ['kimi', { limits: [{ detail: { remaining: 0, limit: 20 } }] }],
    ['xai', { config: { monthlyLimit: { val: 50 }, used: 50 } }],
  ]) {
    const data = await nativeQuota({ provider, auth_index: 'a' }, async (request) => {
      assert.equal(request.authIndex, 'a');
      assert.equal(request.method, 'GET');
      assert.doesNotMatch(request.url, /completions|messages/);
      return { statusCode: 200, body };
    });
    assert.equal(data.windows[0].remaining, 0);
  }
});
test('batch caps concurrency, merges requests, preserves stale data and separates sessions', async () => {
  const files = Array.from({ length: 10 }, (_, i) => ({
    id: i,
    canRefresh: i !== 8,
    disabled: i === 9,
  }));
  const events = {},
    controller = new AbortController();
  let calls = 0,
    active = 0,
    peak = 0,
    fail = false;
  const fetch = async (file) => {
    calls++;
    peak = Math.max(peak, ++active);
    await new Promise((r) => setImmediate(r));
    active--;
    if (fail || file.id === 7) throw Error('test');
    return { data: file.id };
  };
  const scheduler = quotaScheduler(fetch, (id, value) => (events[id] = value), controller.signal);
  const batch = scheduler.batch([...files, files[0]], () => {});
  await scheduler.refresh(files[0], true);
  assert.deepEqual(await batch, { total: 10, pending: 0, success: 8, skipped: 1, failed: 1 });
  assert.equal(peak, 4);
  assert.equal(calls, 9);
  await scheduler.refresh(files[0]);
  assert.equal(calls, 9);
  fail = true;
  await scheduler.refresh(files[0], true);
  await new Promise((r) => setImmediate(r));
  assert.equal(events[identity(files[0])].data, 0);
  assert.equal(events[identity(files[0])].error, 'test');
  controller.abort();
  assert.equal(await scheduler.refresh(files[1]), 'skipped');
  assert.equal(
    await quotaScheduler(fetch, () => {}, new AbortController().signal).refresh(files[1]),
    'failed',
  );
});
test('multiple daily plans remain independent and protect against stale saves', async () => {
  const item = {
    provider: 'codex',
    auth_index: 'one',
    model: 'A',
    time: '08:00',
    timezone: 'UTC',
    enabled: true,
  };
  const plans = expandPlans([], item, [
    { time: '13:00', model: 'A' },
    { time: '18:00', model: 'B' },
    { time: '23:00', model: 'A' },
  ]);
  assert.equal(new Set(plans.map((s) => s.id)).size, 4);
  assert.throws(() => expandPlans(plans, item, []));
  const next = expandPlans(plans, { ...item, time: '09:00' }, [], plans[0].id);
  assert.equal(next[0].id, plans[1].id);
  await assert.rejects(
    persistPlans(
      async () => next,
      () => assert.fail(),
      plans,
      expandPlans(plans, { ...item, time: '10:00' }, [], plans[0].id),
    ),
    /其他页面/,
  );
  await assert.rejects(
    persistPlans(
      async () => plans,
      async () => {},
      plans,
      next,
      { pause: async () => {} },
    ),
    /未能确认/,
  );
  let stored = plans;
  await persistPlans(
    async () => stored,
    async (value) => {
      stored = value;
    },
    plans,
    next,
  );
  assert.equal(fingerprint(stored), fingerprint(next));
});

test('CPA delayed reconfiguration only writes once and preserves unrelated edits', async () => {
  const row = {
    provider: 'codex',
    auth_index: 'one',
    model: 'A',
    time: '08:00',
    timezone: 'UTC',
    enabled: true,
    id: 'a',
  };
  const other = { ...row, auth_index: 'two', id: 'b', enabled: false };
  const before = [row, other];
  const next = expandPlans(
    before,
    { ...row, time: '10:00' },
    [{ time: '23:30', model: 'B' }],
    'a',
    () => 'c',
  );
  const current = [row, { ...other, time: '12:00' }];
  let stored = current,
    writes = 0,
    reads = 0;
  const read = async () => (++reads < 4 ? current : stored);
  const result = await persistPlans(
    read,
    async (list) => {
      writes++;
      stored = list;
    },
    before,
    next,
    { readConfig: async () => stored, pause: async () => {} },
  );
  assert.equal(writes, 1);
  assert.deepEqual(
    result.map((s) => [s.id, s.time, s.enabled]),
    [
      ['a', '10:00', true],
      ['b', '12:00', false],
      ['c', '23:30', true],
    ],
  );
  await persistPlans(read, () => assert.fail('duplicate patch'), before, next, {
    readConfig: async () => stored,
  });
  await assert.rejects(
    persistPlans(
      async () => current,
      () => assert.fail(),
      before,
      next,
      { readConfig: async () => stored, pause: async () => {} },
    ),
    /配置已保存/,
  );
  await assert.rejects(
    persistPlans(
      async () => current,
      () => assert.fail(),
      before,
      next,
      { readConfig: async () => [...current, { ...row, id: 'x', time: '18:00' }] },
    ),
    /配置与调度器不同/,
  );
});

test('removing the last schedule tolerates a transient reload and preserves genuine conflicts', async () => {
  const original = {
    id: 'first',
    provider: 'antigravity',
    auth_index: 'example',
    model: 'test',
    timezone: 'UTC',
    time: '08:00',
    enabled: false,
  };
  const legacy = {
    ...original,
    id: undefined,
    timezone: undefined,
    provider: 'google',
    time: '8:00',
  };
  let reads = 0,
    writes = 0;
  const result = await persistPlans(
    async () => {
      if (++reads === 2) throw Object.assign(Error('reloading'), { status: 503 });
      return reads < 3 ? [original] : [];
    },
    async (list) => {
      writes++;
      assert.deepEqual(list, []);
    },
    [original],
    [],
    { readConfig: async () => [legacy], pause: async () => {} },
  );
  assert.equal(writes, 1);
  assert.deepEqual(result, []);
  await assert.rejects(
    persistPlans(
      async () => [{ ...original, enabled: true }],
      () => assert.fail(),
      [original],
      [],
    ),
    /其他页面/,
  );
});
