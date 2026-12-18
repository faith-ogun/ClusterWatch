// The check turns a version diff into Jira tasks once: a second check of the same version raises
// nothing, and every check, with or without new isolates, ends with a Teamwork Graph sync.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { cluster, fakeKvs } from './fakes.js';

const kvs = fakeKvs();
const posts = [];
const jira = (path, init = {}) => {
  const p = String(path);
  let body = {};
  if (init.method === 'POST') {
    posts.push({ path: p, body: JSON.parse(init.body) });
    body = p.endsWith('/issue') ? { key: `OI-${2 + posts.filter((x) => x.path.endsWith('/issue')).length}` } : {};
  } else if (p.includes('/issuetypes/')) body = { fields: [{ fieldId: 'priority', allowedValues: [{ name: 'High', id: '2' }] }] };
  else if (p.includes('/issuetypes')) body = { issueTypes: [{ id: '5', subtask: true }] };
  else if (p.includes('/issue/OI-2')) body = { fields: { status: { statusCategory: { key: 'indeterminate' } }, project: { id: '10000' } } };
  return { ok: true, status: 200, json: async () => body, text: async () => '' };
};
const route = (s, ...v) => s.reduce((a, x, i) => a + x + (i < v.length ? v[i] : ''), '');
const syncs = [];
mock.module('@forge/kvs', { namedExports: { kvs, WhereConditions: {} } });
mock.module('@forge/api', { defaultExport: { asApp: () => ({ requestJira: jira }) }, namedExports: { route, fetch: () => {} } });
mock.module(new URL('../src/graph.js', import.meta.url).href, { namedExports: { syncWatch: async (k) => { syncs.push(k); return { connected: false }; } } });
mock.module(new URL('../src/settings.js', import.meta.url).href, { namedExports: { getSettings: async () => ({ roles: {}, n: 2 }) } });
const { checkInvestigation } = await import('../src/watch/check.js');

const now = cluster(3);
now.members[2].c = 'Ireland';
await kvs.set('watch:OI-2', { pds: now.base, indexRuns: ['SRR1000000'], n: 2 });
await kvs.set('seen:OI-2', { version: null, asOf: '2026-01-02', targets: now.members.slice(0, 2).map((m) => m.t) });

test('a new country becomes one task, and the same version checked again raises nothing', async () => {
  const first = await checkInvestigation('OI-2', { cluster: now });
  assert.equal(first.added, 1);
  assert.deepEqual(first.raised.map((r) => r.kind), ['new-country']);
  const tasks = posts.filter((p) => p.path.endsWith('/issue'));
  assert.equal(tasks.length, 1);
  assert.match(tasks[0].body.fields.summary, /First isolate from Ireland/);
  assert.equal(tasks[0].body.fields.priority.id, '2');

  const second = await checkInvestigation('OI-2', { cluster: now });
  assert.equal(second.added, 0);
  assert.equal(posts.filter((p) => p.path.endsWith('/issue')).length, 1, 'no second task');
  assert.deepEqual(syncs, ['OI-2', 'OI-2'], 'the graph is synced on both checks');
});

test('the investigation remembers each version it has seen', async () => {
  const next = { ...now, version: `${now.base}.4` };
  await checkInvestigation('OI-2', { cluster: next });
  const history = await kvs.get('history:OI-2');
  assert.deepEqual(history.map((h) => [h.version, h.added.length]), [[now.version, 1], [next.version, 0]]);
});
