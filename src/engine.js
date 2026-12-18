// The hourly check across every watched investigation. Watches are taken one organism group at a
// time: for each group the engine reads the list of NCBI releases published since the oldest
// release any of its investigations has seen, so a check that was missed, or two releases in one
// hour, still raises the tasks for every isolate that passed through the cluster. Each cluster is
// read once per run, however many investigations watch it, and one investigation's failure does
// not stop the others.

import { fetch } from '@forge/api';
import { allWatches, getSeen, groupOf, loadCluster } from './panel/data.js';
import { changesSince } from './watch/releases.js';
import { checkInvestigation } from './watch/check.js';

export { allWatches };

const releaseNumber = (pdg) => (pdg ? Number(String(pdg).split('.')[1]) : null);

// The releases published since the oldest one this group's investigations have seen, and the
// isolates each one added to a watched cluster. Returns null when NCBI cannot be asked: the check
// then runs on the current version alone, as it always has.
export async function walkGroup(group, { watched, lastSeen }) {
  try {
    return await changesSince(fetch, group, { watched, lastSeen });
  } catch (e) {
    console.log(JSON.stringify({ check: 'release walk failed', group, lastSeen, error: String(e.message || e) }));
    return null;
  }
}

// The isolates a walk recorded for one cluster in releases newer than the one this investigation
// last saw. The check reads the releases that hold isolates the current version no longer has.
export function missedFor(walk, pds, seenRelease) {
  if (!walk) return null;
  const changed = (walk.changed || []).find((c) => c.pds.split('.')[0] === pds);
  if (!changed) return [];
  const after = releaseNumber(seenRelease);
  return changed.targets.filter((t) => after == null || releaseNumber(t.release) > after);
}

export async function hourly() {
  const watches = await allWatches();
  const byGroup = {};
  for (const w of watches) (byGroup[groupOf(w.watch)] ||= []).push(w);
  const results = [];
  const walks = [];

  for (const [group, list] of Object.entries(byGroup)) {
    const watched = [...new Set(list.map((w) => w.watch.pds))];
    const seens = {};
    for (const { issueKey } of list) seens[issueKey] = await getSeen(issueKey);
    const releases = Object.values(seens).map((s) => s && s.release).filter(Boolean);
    const lastSeen = releases.length === list.length
      ? releases.sort((a, b) => releaseNumber(a) - releaseNumber(b))[0]
      : null;
    const walk = await walkGroup(group, { watched, lastSeen });
    if (walk) walks.push({ group, from: lastSeen, walked: walk.walked.length, latest: walk.latest });

    const clusters = {};
    for (const { issueKey, watch } of list) {
      try {
        if (!(watch.pds in clusters)) {
          // Kept as a value, failure included, so a retired cluster reaches checkInvestigation,
          // which tells the team on the investigation instead of failing again every hour.
          try {
            clusters[watch.pds] = { cluster: await loadCluster(watch.pds, { group }) };
          } catch (e) {
            clusters[watch.pds] = { error: e };
          }
        }
        const got = clusters[watch.pds];
        const seen = seens[issueKey];
        results.push(await checkInvestigation(issueKey, {
          cluster: got.cluster,
          clusterError: got.error,
          missed: missedFor(walk, watch.pds, seen && seen.release),
        }));
      } catch (e) {
        results.push({ issueKey, error: String(e.message || e) });
      }
    }
  }

  console.log(JSON.stringify({ check: 'hourly', at: new Date().toISOString(), walks, results: results.map((r) => ({ ...r, raised: r.raised && r.raised.map((x) => x.key) })) }));
  return results;
}
