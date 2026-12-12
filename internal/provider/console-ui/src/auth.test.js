import test from 'node:test';
import assert from 'node:assert/strict';
import {
  instance,
  managementRejected,
  seal,
  unseal,
  managedFetch,
  saveLogin,
  restore,
} from './auth.js';

test('remembered access binds origin and base, with non-exportable keys and fresh IVs', async () => {
  const root = 'https://example.invalid';
  const scope = instance('/v0/management/', root);
  assert.equal(scope, instance('/v0/management', root));
  assert.throws(() => instance('https://other.invalid', root));
  const sample = await seal(scope, 'fixture');
  assert.equal(sample.key.extractable, false);
  assert.notDeepEqual(sample.iv, (await seal(scope, 'fixture')).iv);
  assert.equal(await unseal(scope, structuredClone(sample)), 'fixture');
  await assert.rejects(unseal(instance('/other', root), sample));
});

test('restricted storage never writes a persistent plaintext fallback', async (t) => {
  const scope = instance('/v0/management', 'https://example.invalid');
  const writes = [];
  globalThis.sessionStorage = {
    getItem: () => null,
    setItem: (...args) => writes.push(args),
    removeItem: () => {},
  };
  t.after(() => {
    delete globalThis.sessionStorage;
  });
  assert.match((await saveLogin(scope, 'fixture', true)).warning, /仅本页/);
  assert.equal((await restore(scope)).secret, undefined);
  assert.deepEqual(writes, []);
  await assert.rejects(saveLogin(scope, 'fixture', false, AbortSignal.abort()));
});

test('only a confirmed management rejection expires the active login', async (t) => {
  for (const code of [403, 429, 502])
    assert.equal(managementRejected(code, { error: 'invalid management key' }), false);
  assert.equal(managementRejected(401, { error: 'upstream rejected token' }), false);
  let expired = 0;
  const controller = new AbortController();
  const login = { secret: 'fixture', signal: controller.signal, expire: () => expired++ };
  const reject = () => Response.json({ error: 'invalid management key' }, { status: 401 });
  t.mock.method(globalThis, 'fetch', async () => reject());
  await assert.rejects(managedFetch('/status', {}, login));
  assert.equal(expired, 1);
  const pending = managedFetch('/status', {}, login);
  controller.abort();
  await assert.rejects(pending);
  assert.equal(expired, 1);
});
