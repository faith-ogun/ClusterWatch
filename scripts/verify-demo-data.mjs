// Recomputes the demo numbers from NCBI's public FTP, so every figure in the pitch can be checked.
// Usage: node scripts/verify-demo-data.mjs   (downloads about 4.4 MB in all)

import { readClusterArchive } from '../src/ncbi/archive.js';
import { treeDistances } from '../src/ncbi/newick.js';
import { annotate, diffVersions, tasksFor } from '../src/watch/diff.js';
import { fetchArchive, latestRelease, readDescriptor, readNewIsolates } from '../src/ncbi/ftp.js';

const G = 'Salmonella';
const latest = await latestRelease(fetch, G);
console.log('Latest release', JSON.stringify(await readDescriptor(fetch, G, latest)));
console.log('New isolates in it:', (await readNewIsolates(fetch, G, latest)).length);

const load = async (pdg, pds) => readClusterArchive(await fetchArchive(fetch, G, pdg, pds));

// A. Bovismorbificans: the retained snapshots, replayed through the diff.
const index = ['SRR36996647', 'ERR16669653'];
const snapshots = [
  ['PDG000000002.3901', 'PDS000253857.1'],
  ['PDG000000002.3944', 'PDS000253857.4'],
  ['PDG000000002.4001', 'PDS000253857.8'],
  ['PDG000000002.4044', 'PDS000253857.15'],
];
let prev = null;
for (const [pdg, pds] of snapshots) {
  const next = annotate(await load(pdg, pds), index);
  const d = diffVersions({ prev, next, withinSnps: 5 });
  console.log(`\n${pds} (${pdg}): +${d.added}, total ${d.total}`, JSON.stringify(d.byCountry));
  for (const t of tasksFor(d)) console.log('  task:', t.summary);
  prev = next;
}

const now = await load(latest, 'PDS000253857.24').catch(() => null);
if (now) {
  const t = treeDistances(now.newick);
  const run = (r) => now.members.find((m) => m.Run === r);
  const ie = run('ERR16669653');
  console.log('\nPDS000253857.24 members', now.members.length,
    '| ERR16669653 added', ie.target_creation_date,
    '| SNPs to SRR36996647', t.dist(ie.target_acc, run('SRR36996647').target_acc),
    '| SNPs to SRR37043188', t.dist(ie.target_acc, run('SRR37043188').target_acc));
} else {
  console.log('\nPDS000253857.24 is no longer in the latest release: the cluster has moved on; find its current version.');
}
