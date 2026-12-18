// Loading the demo again never raises tasks twice, and repairs the Teamwork Graph instead.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { fakeKvs } from './fakes.js';

const checks = [];
const syncs = [];
mock.module('@forge/kvs', { namedExports: { kvs: fakeKvs(), WhereConditions: {} } });
mock.module('@forge/api', { defaultExport: { asApp: () => ({}) }, namedExports: { route: String.raw, fetch: () => {} } });
mock.module(new URL('../src/settings.js', import.meta.url).href, {
  namedExports: { tasksOf: async () => [{ key: 'OI-3' }, { key: 'OI-4' }], getSettings: async () => ({ roles: {} }), saveSettings: async () => ({}), ROLES: [] },
});
mock.module(new URL('../src/watch/check.js', import.meta.url).href, { namedExports: { checkInvestigation: async (k) => { checks.push(k); return {}; } } });
mock.module(new URL('../src/graph.js', import.meta.url).href, { namedExports: { syncWatch: async (k) => { syncs.push(k); return { connected: true, accepted: 52, total: 52 }; } } });
const { rewindAndCheck } = await import('../src/demo.js');
const { DEMO } = await import('../src/setup.js');

test('reloading an investigation that has tasks raises none and syncs the graph', async () => {
  const r = await rewindAndCheck('OI-2', DEMO);
  assert.equal(r.skipped, true);
  assert.deepEqual(r.tasks, ['OI-3', 'OI-4']);
  assert.deepEqual(checks, []);
  assert.deepEqual(syncs, ['OI-2']);
  assert.equal(r.graph.accepted, 52);
});
