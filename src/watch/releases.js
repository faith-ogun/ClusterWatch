// Finds which watched clusters changed in the NCBI releases published since the last check.
// NCBI publishes a release most days and keeps one a day for 30 days, then one a week for six
// months, one a month for six months and one a year, so a check that missed a day, or a week,
// still sees every change it kept: this walks each release newer than the last one seen and reads
// its list of new isolates (about 40 KB), never the 850 MB metadata file. Further back than the
// daily window the kept releases no longer form a chain, which is the limit of the catch-up.

import { listReleases, readNewIsolates } from '../ncbi/ftp.js';

const base = (acc) => (acc ? acc.split('.')[0] : null);
const num = (pdg) => Number(pdg.split('.')[1]);

// watched: base PDS accessions, e.g. ['PDS000253857', 'PDS000031160'].
// lastSeen: the last release processed (e.g. 'PDG000000002.4327'), or null on the first run.
// Returns the releases walked and, per watched cluster that changed, its newest version and the
// release that holds it, with the new isolates' target accessions.
export async function changesSince(fetchFn, group, { watched, lastSeen, maxReleases = 60 }) {
  const all = await listReleases(fetchFn, group);
  const latest = all[all.length - 1];
  // Only the recent, daily-retained releases carry new-isolate lists that chain together.
  let todo = lastSeen ? all.filter((r) => num(r) > num(lastSeen)) : [latest];
  if (todo.length > maxReleases) todo = todo.slice(-maxReleases);
  const want = new Set(watched);
  const changed = {};
  const walked = [];
  for (const pdg of todo) {
    let rows;
    try {
      rows = await readNewIsolates(fetchFn, group, pdg, false);
    } catch (e) {
      walked.push({ pdg, error: String(e.message || e) });
      continue; // a release still being published; the next check picks it up
    }
    walked.push({ pdg, newIsolates: rows.length });
    for (const r of rows) {
      const b = base(r.PDS_acc);
      if (!b || !want.has(b)) continue;
      const c = (changed[b] ||= { pds: r.PDS_acc, release: pdg, targets: [] });
      if (Number(r.PDS_acc.split('.')[1]) >= Number(c.pds.split('.')[1])) {
        c.pds = r.PDS_acc;
        c.release = pdg;
      }
      c.targets.push({ target: r.target_acc, release: pdg, minSame: r.min_dist_same, minOpp: r.min_dist_opp });
    }
  }
  // Stop the bookmark before the first release that could not be read, so it is retried next time.
  let lastProcessed = lastSeen;
  for (const w of walked) {
    if (w.error) break;
    lastProcessed = w.pdg;
  }
  return { latest, walked, lastProcessed, changed: Object.values(changed) };
}
