// Catching up on releases a check missed, and surviving an interrupted one.
// NCBI publishes a release most days and keeps the daily ones for 30 days. If a check is missed,
// or two releases arrive in one hour, an isolate can join the cluster in one release and leave in
// the next: reading only the latest release would never see it. The engine walks the releases
// published since the one the investigation last saw, and the check reads each release that holds
// an isolate the current version no longer has. A check interrupted after Jira created a task
// must not create it again when it is retried.

import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { cluster, fakeKvs } from './fakes.js';

// ---------------------------------------------------------------- the release walk (fixtures)

const RELEASES = ['PDG000000002.4300', 'PDG000000002.4301', 'PDG000000002.4302', 'PDG000000002.4303'];
const listing = RELEASES.map((r) => `<a href="${r}/">${r}/</a>`).join('\n');
const tsv = (rows) => ['target_acc\tmin_dist_same\tmin_dist_opp\tPDS_acc', ...rows.map((r) => r.join('\t'))].join('\n');
// .4301 adds an isolate to the watched cluster, .4302 another and one in a cluster nobody watches,
// .4303 nothing. Isolates with no cluster carry NULL, as NCBI's own files do.
const NEW_ISOLATES = {
  'PDG000000002.4301': tsv([['PDT100000001.1', '0', '12', 'PDS000000001.4'], ['PDT900000001.1', 'NULL', 'NULL', 'NULL']]),
  'PDG000000002.4302': tsv([['PDT100000002.1', '1', '20', 'PDS000000001.5'], ['PDT200000001.1', '2', '9', 'PDS000000777.3']]),
  'PDG000000002.4303': tsv([]),
};

const ftp = async (url) => {
  const u = String(url);
  if (u.endsWith('/Results/Salmonella/')) return { ok: true, text: async () => listing };
  const m = /\/Salmonella\/(PDG\d+\.\d+)\/Clusters\//.exec(u);
  if (m && NEW_ISOLATES[m[1]] !== undefined) return { ok: true, text: async () => NEW_ISOLATES[m[1]] };
  return { ok: false, status: 404, text: async () => 'not found' };
};

test('the walk reads every release since the one the investigation last saw', async () => {
  const { changesSince } = await import('../src/watch/releases.js');
  const walk = await changesSince(ftp, 'Salmonella', { watched: ['PDS000000001'], lastSeen: 'PDG000000002.4300' });
  assert.deepEqual(walk.walked.map((w) => w.pdg), ['PDG000000002.4301', 'PDG000000002.4302', 'PDG000000002.4303']);
  assert.equal(walk.lastProcessed, 'PDG000000002.4303');
  assert.equal(walk.changed.length, 1, 'only the watched cluster');
  assert.equal(walk.changed[0].pds, 'PDS000000001.5', 'the newest version it reached');
  assert.deepEqual(walk.changed[0].targets.map((t) => [t.target, t.release]), [
    ['PDT100000001.1', 'PDG000000002.4301'],
    ['PDT100000002.1', 'PDG000000002.4302'],
  ]);
});

test('the engine keeps only the isolates newer than this investigation\'s own last release', async () => {
  const { missedFor } = await import('../src/engine.js');
  const walk = await changesSinceFixture();
  assert.deepEqual(missedFor(walk, 'PDS000000001', 'PDG000000002.4301').map((t) => t.target), ['PDT100000002.1']);
  assert.deepEqual(missedFor(walk, 'PDS000000001', 'PDG000000002.4302'), []);
  assert.deepEqual(missedFor(walk, 'PDS000000999', 'PDG000000002.4300'), [], 'a cluster the walk saw nothing for');
  assert.equal(missedFor(null, 'PDS000000001', null), null, 'no walk, no catch-up');
});

async function changesSinceFixture() {
  const { changesSince } = await import('../src/watch/releases.js');
  return changesSince(ftp, 'Salmonella', { watched: ['PDS000000001'], lastSeen: 'PDG000000002.4300' });
}

// ---------------------------------------------------------------- the check catching up

const kvs = fakeKvs();
const posts = [];
let failComment = false;
const jira = (path, init = {}) => {
  const p = String(path);
  let body = {};
  if (init.method === 'POST') {
    if (failComment && p.includes('/comment')) throw new Error('the write was interrupted');
    posts.push({ path: p, body: JSON.parse(init.body) });
    body = p.endsWith('/issue') ? { key: `OI-${2 + posts.filter((x) => x.path.endsWith('/issue')).length}` } : {};
  } else if (p.includes('/issuetypes/')) body = { fields: [{ fieldId: 'priority', allowedValues: [{ name: 'High', id: '2' }, { name: 'Medium', id: '3' }] }] };
  else if (p.includes('/issuetypes')) body = { issueTypes: [{ id: '5', subtask: true }] };
  else if (p.includes('/issue/OI-2')) body = { fields: { status: { statusCategory: { key: 'indeterminate' } }, project: { id: '10000' } } };
  return { ok: true, status: 200, json: async () => body, text: async () => '' };
};
const route = (s, ...v) => s.reduce((a, x, i) => a + x + (i < v.length ? v[i] : ''), '');

// The three versions this investigation's cluster passed through: the one it last saw (.4, two
// isolates), the intermediate release that added an Irish isolate (.5), and the current version
// (.6), which no longer holds that isolate because NCBI moved it out of the cluster.
const seenVersion = cluster(2, { base: 'PDS000000001', version: 'PDS000000001.4' });
const intermediate = {
  ...cluster(2, { base: 'PDS000000001', version: 'PDS000000001.5' }),
  release: 'PDG000000002.4301',
};
intermediate.members.push({ r: 'ERR9000001', t: 'PDT100000001.1', c: 'Ireland', ad: '2026-02-15', cd: '2026-02-01', y: 'clinical', s: 'stool' });
const currentVersion = {
  ...cluster(2, { base: 'PDS000000001', version: 'PDS000000001.6' }),
  release: 'PDG000000002.4302',
};
currentVersion.members.push({ r: 'SRR9000002', t: 'PDT100000002.1', c: 'France', ad: '2026-02-18', cd: '2026-02-10', y: 'clinical', s: 'stool' });

const loadedAt = [];
const dataUrl = new URL('../src/panel/data.js', import.meta.url).href;
mock.module('@forge/kvs', { namedExports: { kvs, WhereConditions: {} } });
mock.module('@forge/api', { defaultExport: { asApp: () => ({ requestJira: jira }) }, namedExports: { route, fetch: ftp } });
mock.module(dataUrl, {
  namedExports: {
    GROUP: 'Salmonella',
    allWatches: async () => [{ issueKey: 'OI-2', watch: await kvs.get('watch:OI-2') }],
    getSeen: async (k) => kvs.get(`seen:${k}`),
    groupOf: (w) => (w && w.group) || 'Salmonella',
    getWatch: async (k) => kvs.get(`watch:${k}`),
    seenKey: (k) => `seen:${k}`,
    historyKey: (k) => `history:${k}`,
    loadCluster: async () => currentVersion,
    loadClusterAt: async (pds, release) => {
      loadedAt.push(release);
      if (release === intermediate.release) return intermediate;
      throw new Error(`no copy of ${pds} in ${release}`);
    },
    recordHistory: async (k, entry) => {
      const list = (await kvs.get(`history:${k}`)) || [];
      list.push({ ...entry, added: (entry.added || []).map((m) => ({ r: m.r, t: m.t, c: m.c })) });
      await kvs.set(`history:${k}`, list);
    },
    setBaseline: async () => ({}),
  },
});
mock.module(new URL('../src/graph.js', import.meta.url).href, { namedExports: { syncWatch: async () => ({ connected: false }) } });
mock.module(new URL('../src/settings.js', import.meta.url).href, { namedExports: { getSettings: async () => ({ roles: {}, n: 2 }) } });
const { checkInvestigation } = await import('../src/watch/check.js');

const watch = { pds: 'PDS000000001', indexRuns: ['SRR1000000'], n: 2, group: 'Salmonella' };
const missed = [
  { target: 'PDT100000001.1', release: 'PDG000000002.4301' },
  { target: 'PDT100000002.1', release: 'PDG000000002.4302' },
];
const reset = async () => {
  posts.length = 0;
  loadedAt.length = 0;
  failComment = false;
  for (const k of [...kvs.store.keys()]) await kvs.delete(k);
  await kvs.set('watch:OI-2', watch);
  await kvs.set('seen:OI-2', { version: seenVersion.version, release: 'PDG000000002.4300', asOf: null, targets: seenVersion.members.map((m) => m.t) });
};

test('an isolate that joined and left between two checks still raises its task', async () => {
  await reset();
  const r = await checkInvestigation('OI-2', { cluster: currentVersion, missed });
  assert.deepEqual(loadedAt, ['PDG000000002.4301'], 'only the release holding the isolate that has since gone');
  assert.deepEqual(r.caughtUp.map((c) => [c.version, c.added]), [['PDS000000001.5', 1]]);
  assert.equal(r.added, 2, 'the Irish isolate and the French one');

  const summaries = posts.filter((p) => p.path.endsWith('/issue')).map((p) => p.body.fields.summary);
  assert.deepEqual(summaries, ['First isolate from Ireland: contact Ireland\'s national focal point', 'First isolate from France: contact France\'s national focal point']);

  const history = await kvs.get('history:OI-2');
  assert.deepEqual(history.map((h) => [h.version, h.added.map((m) => m.r)]), [
    ['PDS000000001.5', ['ERR9000001']],
    ['PDS000000001.6', ['SRR9000002']],
  ], 'the memory holds the version that has gone from NCBI as well as the current one');

  const again = await checkInvestigation('OI-2', { cluster: currentVersion, missed });
  assert.equal(again.added, 0);
  assert.equal(posts.filter((p) => p.path.endsWith('/issue')).length, 2, 'no task is raised twice');
});

test('a check with nothing to catch up on reads no older release', async () => {
  await reset();
  await kvs.set('seen:OI-2', { version: 'PDS000000001.5', release: 'PDG000000002.4301', asOf: null, targets: intermediate.members.map((m) => m.t) });
  const r = await checkInvestigation('OI-2', { cluster: currentVersion, missed: [missed[1]] });
  assert.deepEqual(loadedAt, []);
  assert.equal(r.caughtUp, undefined);
  assert.equal(r.added, 1);
});

test('a write interrupted after a task was created raises no duplicate when the check is retried', async () => {
  await reset();
  failComment = true;
  await assert.rejects(() => checkInvestigation('OI-2', { cluster: currentVersion, missed: [] }), /interrupted/);
  const created = posts.filter((p) => p.path.endsWith('/issue'));
  assert.equal(created.length, 1, 'Jira created the task before the interruption');
  assert.equal((await kvs.get('seen:OI-2')).version, seenVersion.version, 'the seen state was not saved');
  const pending = await kvs.get('pending:OI-2');
  assert.equal(pending.version, currentVersion.version);
  assert.deepEqual(Object.values(pending.done), [created[0] ? 'OI-3' : null]);

  failComment = false;
  const retry = await checkInvestigation('OI-2', { cluster: currentVersion, missed: [] });
  assert.equal(posts.filter((p) => p.path.endsWith('/issue')).length, 1, 'the same task is not created again');
  assert.deepEqual(retry.raised.map((t) => [t.key, !!t.resumed]), [['OI-3', true]]);
  assert.equal(posts.filter((p) => p.path.includes('/comment')).length, 1, 'the summary comment is posted once');
  assert.equal((await kvs.get('seen:OI-2')).version, currentVersion.version);
  assert.equal(await kvs.get('pending:OI-2'), undefined, 'the record is cleared once the check finishes');
});
