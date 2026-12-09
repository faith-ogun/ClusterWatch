// The hourly check across every watched investigation. Each cluster is read once per run, however
// many investigations watch it, and one investigation's failure does not stop the others.

import { allWatches, loadCluster } from './panel/data.js';
import { checkInvestigation } from './watch/check.js';

export { allWatches };

export async function hourly() {
  const watches = await allWatches();
  const clusters = {};
  const results = [];
  for (const { issueKey, watch } of watches) {
    try {
      clusters[watch.pds] ||= await loadCluster(watch.pds);
      results.push(await checkInvestigation(issueKey, { cluster: clusters[watch.pds] }));
    } catch (e) {
      results.push({ issueKey, error: String(e.message || e) });
    }
  }
  console.log(JSON.stringify({ check: 'hourly', at: new Date().toISOString(), results: results.map((r) => ({ ...r, raised: r.raised && r.raised.map((x) => x.key) })) }));
  return results;
}
