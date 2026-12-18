// Any pathogen, not only Salmonella. NCBI publishes its results one organism group to a folder,
// so a watch names its group; the form offers the groups NCBI lists, the hourly check walks each
// group's releases on its own, and a watch saved before groups were a choice stays Salmonella.

import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { fakeKvs } from './fakes.js';

const LISTING = `<html><body>
<a href="/pathogen/">Parent</a>
<a href="Acinetobacter/">Acinetobacter/</a>
<a href="BioProject_Hierarchy/">BioProject_Hierarchy/</a>
<a href="Escherichia_coli_Shigella/">Escherichia_coli_Shigella/</a>
<a href="Listeria/">Listeria/</a>
<a href="Salmonella/">Salmonella/</a>
</body></html>`;

let listingFails = false;
const fetched = [];
const fetchFn = async (url) => {
  fetched.push(String(url));
  if (listingFails) return { ok: false, status: 503, text: async () => 'busy' };
  return { ok: true, text: async () => LISTING };
};

test('the organism groups come from NCBI\'s own listing, without its BioProject index', async () => {
  const { listGroups } = await import('../src/ncbi/ftp.js');
  assert.deepEqual(await listGroups(fetchFn), ['Acinetobacter', 'Escherichia_coli_Shigella', 'Listeria', 'Salmonella']);
});

const kvs = fakeKvs();
mock.module('@forge/kvs', { namedExports: { kvs, WhereConditions: { beginsWith: (p) => p } } });
mock.module('@forge/api', { defaultExport: { asApp: () => ({}) }, namedExports: { route: String.raw, fetch: fetchFn } });
const data = await import('../src/panel/data.js');

test('the list is read once a day and falls back to the built-in groups when NCBI is down', async () => {
  fetched.length = 0;
  const first = await data.organismGroups();
  assert.equal(first.from, 'ncbi');
  assert.ok(first.groups.includes('Listeria'));
  assert.equal(fetched.length, 1);

  const second = await data.organismGroups();
  assert.equal(second.from, 'cache');
  assert.equal(fetched.length, 1, 'the cached list is used');

  await kvs.delete('ncbi:groups');
  listingFails = true;
  const down = await data.organismGroups();
  listingFails = false;
  assert.equal(down.from, 'built-in');
  assert.deepEqual(down.groups, data.COMMON_GROUPS);
  assert.ok(down.groups.includes('Salmonella'));
});

test('a watch on a group NCBI does not publish is refused before anything is saved', async () => {
  const bad = await data.saveWatch('OI-9', { group: 'Dragon pox', pds: 'PDS000000001', indexRuns: ['SRR1000000'], n: 2 });
  assert.equal(bad.ok, false);
  assert.match(bad.error, /does not publish an organism group called Dragon_pox/);
  assert.equal(await kvs.get('watch:OI-9'), undefined);
});

test('a watch saved before the group was a choice is Salmonella', () => {
  assert.equal(data.groupOf({ pds: 'PDS000253857', indexRuns: [], n: 2 }), 'Salmonella');
  assert.equal(data.groupOf({ pds: 'PDS000000001', group: 'Listeria' }), 'Listeria');
});

// ---------------------------------------------------------------- the hourly check, group by group

const walked = [];
const checked = [];
mock.module(new URL('../src/panel/data.js', import.meta.url).href, {
  namedExports: {
    GROUP: 'Salmonella',
    groupOf: (w) => (w && w.group) || 'Salmonella',
    allWatches: async () => [
      { issueKey: 'OI-2', watch: { pds: 'PDS000253857', group: 'Salmonella', indexRuns: ['SRR1'], n: 2 } },
      { issueKey: 'OI-20', watch: { pds: 'PDS000111111', group: 'Listeria', indexRuns: ['SRR2'], n: 5 } },
      { issueKey: 'OI-21', watch: { pds: 'PDS000222222', group: 'Listeria', indexRuns: ['SRR3'], n: 5 } },
    ],
    getSeen: async (k) => ({ 'OI-2': { release: 'PDG000000002.4340' }, 'OI-20': { release: 'PDG000000001.5038' }, 'OI-21': { release: 'PDG000000001.5030' } }[k]),
    loadCluster: async (pds, { group }) => ({ base: pds, version: `${pds}.1`, release: 'r', group, members: [], newick: null }),
  },
});
mock.module(new URL('../src/watch/releases.js', import.meta.url).href, {
  namedExports: {
    changesSince: async (f, group, opts) => {
      walked.push({ group, ...opts });
      return { latest: 'x', walked: [], lastProcessed: opts.lastSeen, changed: [] };
    },
  },
});
mock.module(new URL('../src/watch/check.js', import.meta.url).href, {
  namedExports: { checkInvestigation: async (k, opts) => { checked.push({ k, group: opts.cluster.group }); return { issueKey: k, added: 0 }; } },
});
const { hourly } = await import('../src/engine.js');

test('each organism group is walked on its own, from the oldest release its investigations saw', async () => {
  const results = await hourly();
  assert.deepEqual(results.map((r) => r.issueKey), ['OI-2', 'OI-20', 'OI-21']);
  assert.deepEqual(checked, [
    { k: 'OI-2', group: 'Salmonella' },
    { k: 'OI-20', group: 'Listeria' },
    { k: 'OI-21', group: 'Listeria' },
  ], 'every cluster is read from its own group\'s folder');
  assert.deepEqual(walked.map((w) => [w.group, w.lastSeen, w.watched.length]), [
    ['Salmonella', 'PDG000000002.4340', 1],
    ['Listeria', 'PDG000000001.5030', 2],
  ], 'the Listeria walk starts at the older of its two investigations');
});
