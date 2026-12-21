// The Teamwork Graph sync: only accepted objects count, refused ones are recorded and retried,
// a large cluster is finished across calls, and a late connection publishes what is already watched.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { cluster, fakeKvs } from './fakes.js';

const kvs = fakeKvs();
const calls = [];
let refuse = new Set();
let fail = false;
const readAnswer = (externalId) => ({
  success: true,
  object: externalId === 'missing' ? null : {
    id: externalId, displayName: `${externalId} · Salmonella · 2 isolates`, lastUpdated: '2026-12-18T11:11:40.000Z',
    content: { mimeType: 'text/plain', text: 'NCBI cluster.\nMembers (run | country | added to NCBI | type | source):\nSRR1000000 | Ireland | 2026-02-15 | clinical | stool\nGCA_000123.1 | not stated | 2026-02-16 |  | ' },
    associations: [{ values: ['OI-2'], associationType: 'issueIdOrKeys' }],
  },
});
const reads = [];
let reading = 0;
let mostAtOnce = 0;
const graph = {
  // The shape the graph returned on 18 Dec 2026 for a cluster version's document, cut down.
  getObjectByExternalId: async ({ externalId }) => {
    reads.push(externalId);
    mostAtOnce = Math.max(mostAtOnce, ++reading);
    await new Promise((r) => setTimeout(r, 2));
    reading--;
    return readAnswer(externalId);
  },
  setObjects: async ({ objects }) => {
    calls.push(objects.map((o) => o.id));
    if (fail) return { success: false, error: 'HTTP 503' };
    return {
      success: true,
      results: {
        accepted: objects.filter((o) => !refuse.has(o.id)).map((o) => ({ entityType: 'atlassian:document', entityId: { id: o.id } })),
        rejected: objects.filter((o) => refuse.has(o.id)).map((o) => ({ key: { entityType: 'atlassian:document', entityId: { id: o.id } }, errors: [{ key: 'content', message: 'too long' }] })),
      },
    };
  },
};
const watched = cluster(45);
mock.module('@forge/kvs', { namedExports: { kvs } });
mock.module('@forge/teamwork-graph', { namedExports: { graph } });
mock.module(new URL('../src/panel/data.js', import.meta.url).href, {
  namedExports: {
    allWatches: async () => [{ issueKey: 'OI-2', watch: { pds: watched.base, indexRuns: ['SRR1000003'], n: 2 } }],
    clusterKey: (b) => `cluster:${b}`, historyKey: (k) => `history:${k}`, seenKey: (k) => `seen:${k}`, getWatch: async () => null,
    groupOf: (w) => (w && w.group) || 'Salmonella',
    loadCluster: async () => watched,
  },
});
const g = await import('../src/graph.js');
const connect = (id = 'conn-1') => kvs.set('graph:connectionId', { connectionId: id });
const reset = () => { kvs.store.clear(); calls.length = 0; refuse = new Set(); fail = false; reads.length = 0; mostAtOnce = 0; };

test('tally counts only what the graph lists as accepted', () => {
  const res = { success: true, results: { accepted: [{ entityId: { id: 'A' } }], rejected: [{ key: { entityId: { id: 'B' } }, errors: [{ message: 'bad' }] }] } };
  assert.deepEqual(g.tally(res, ['A', 'B', 'C']), { accepted: ['A'], rejected: [{ id: 'B', error: 'bad' }] });
  assert.deepEqual(g.tally({ success: true }, ['A']), { accepted: [], rejected: [] });
  assert.equal(g.tally({ success: false, error: 'HTTP 503' }, ['A']).error, 'HTTP 503');
});

test('without a connection nothing is written', async () => {
  reset();
  assert.deepEqual(await g.syncCluster(watched, { issueKeys: ['OI-2'] }), { connected: false });
  assert.equal(calls.length, 0);
});

test('refused isolates are recorded with the reason, never counted, and retried', async () => {
  reset();
  await connect();
  refuse = new Set(['SRR1000001']);
  const first = await g.syncCluster(watched, { issueKeys: ['OI-2'] });
  assert.equal(first.accepted, 44);
  assert.equal(first.clusterAccepted, true);
  assert.deepEqual(first.refused, [{ id: 'SRR1000001', error: 'too long', tries: 1 }]);
  assert.equal(first.done, false);
  refuse = new Set();
  const second = await g.syncCluster(watched, { issueKeys: ['OI-2'] });
  assert.equal(second.accepted, 45);
  assert.deepEqual(second.refused, []);
  assert.equal(second.done, true);
  assert.deepEqual(calls.at(-1), ['SRR1000001'], 'only the refused isolate is sent again');
});

test('an isolate refused three times stops being retried until someone asks', async () => {
  reset();
  await connect();
  refuse = new Set(['SRR1000002']);
  for (let i = 0; i < 3; i++) await g.syncCluster(watched, { issueKeys: ['OI-2'] });
  const sent = calls.length;
  const after = await g.syncCluster(watched, { issueKeys: ['OI-2'] });
  assert.equal(calls.length, sent, 'nothing sent on the fourth sync');
  assert.equal(after.done, true);
  assert.equal(after.refused.length, 1);
  await g.syncCluster(watched, { issueKeys: ['OI-2'], retry: true });
  assert.equal(calls.length, sent + 1, 'the Settings button retries it');
});

test('a failed call stops the run and the next one carries on', async () => {
  reset();
  await connect();
  fail = true;
  const first = await g.syncCluster(watched, { issueKeys: ['OI-2'] });
  assert.equal(first.accepted, 0);
  assert.equal(first.clusterAccepted, false);
  assert.equal(first.error, 'HTTP 503');
  fail = false;
  assert.equal((await g.syncCluster(watched, { issueKeys: ['OI-2'] })).accepted, 45);
});

test('a large cluster is finished across calls, chosen isolates first', async () => {
  reset();
  await connect();
  const big = cluster(130);
  const first = await g.syncCluster(big, { issueKeys: ['OI-2'], deadline: Date.now() - 1 });
  assert.equal(first.accepted, 0, 'out of time: only the cluster version is written');
  assert.equal(first.clusterAccepted, true);
  const rest = await g.syncCluster(big, { issueKeys: ['OI-2'], first: ['SRR1000005'] });
  assert.equal(calls[1][0], 'SRR1000005', 'the isolate named in a task goes first');
  assert.equal(rest.accepted, 130);
  assert.ok(calls.slice(1).every((c) => c.length <= 20), 'chunks of 20');
});

test('a late connection publishes what is already watched', async () => {
  reset();
  assert.deepEqual(await g.syncAll(), { connected: false, clusters: [] });
  await g.onConnectionChange({ action: 'CREATED', connectionId: 'conn-2', name: 'NCBI' });
  const state = await kvs.get(`graph:${watched.base}`);
  assert.equal(state.connectionId, 'conn-2');
  assert.equal(state.accepted.length, 45);
  assert.equal(calls[1][0], 'SRR1000003', 'the index isolate goes first');
});

test('a new connection writes everything again', async () => {
  reset();
  await connect('conn-1');
  await g.syncCluster(watched, { issueKeys: ['OI-2'] });
  const before = calls.length;
  await connect('conn-3');
  const again = await g.syncCluster(watched, { issueKeys: ['OI-2'] });
  assert.equal(again.accepted, 45);
  assert.ok(calls.length > before + 2);
});

test('a document read back gives its isolates and the investigations it is linked to', async () => {
  reset();
  await connect();
  const copy = await g.readBack('PDS000000001.3');
  assert.deepEqual(copy.runs, ['SRR1000000', 'GCA_000123.1']);
  assert.deepEqual(copy.investigations, ['OI-2']);
  assert.equal(copy.updatedAt, '2026-12-18T11:11:40.000Z');
  assert.equal(copy.isolates, 2, 'the count in the document name, for documents too large to come back whole');
  assert.deepEqual(await g.readBack('missing'), { connected: true, found: false });
});

// A1, 21 Dec 2026: Memory read back only the ten newest versions, so an older row said
// "Not in graph yet" although the graph held it.
const record = (n) => Array.from({ length: n }, (_, i) => ({
  kind: i ? 'change' : 'baseline', version: `PDS000000001.${i + 1}`, release: `PDG000000002.${i + 1}`,
  at: `2026-11-${String(1 + (i % 28)).padStart(2, '0')}T10:00:00.000Z`, added: [], removed: [], tasks: [],
}));

test('Memory reads back every version in the record, a few at a time', async () => {
  reset();
  await connect();
  const history = record(30);
  history.push({ ...history[29], at: '2026-12-01T10:00:00.000Z' });
  await kvs.set('history:OI-2', history);
  const m = await g.memory('OI-2');
  assert.equal(m.entries.length, 31);
  assert.equal(Object.keys(m.copies).length, 30, 'every distinct version, the oldest included');
  assert.ok(Object.values(m.copies).every((c) => c.found), 'each one found in the graph');
  assert.equal(m.copies['PDS000000001.1'].found, true);
  assert.equal(reads.length, 30, 'a version seen twice is read once');
  assert.equal(reads[0], 'PDS000000001.30', 'newest first');
  assert.ok(mostAtOnce > 1 && mostAtOnce <= 8, `in parallel, at most eight at a time (saw ${mostAtOnce})`);
});

test('a version Memory had no time to read says so, and is never called missing', async () => {
  reset();
  await connect();
  await kvs.set('history:OI-2', record(3));
  const m = await g.memory('OI-2', { deadline: Date.now() - 1 });
  assert.equal(reads.length, 0);
  assert.deepEqual(Object.values(m.copies).map((c) => c.asked), [false, false, false]);
  assert.ok(Object.values(m.copies).every((c) => c.found === undefined));
});

test('without a connection Memory reads nothing back', async () => {
  reset();
  await kvs.set('history:OI-2', record(3));
  const m = await g.memory('OI-2');
  assert.equal(m.connected, false);
  assert.deepEqual(m.copies, {});
  assert.equal(reads.length, 0);
});
