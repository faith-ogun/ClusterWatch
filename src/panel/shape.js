// Pure shaping for the Jira panel, kept free of Forge imports so it can be tested on this Mac
// against real NCBI archives. compact() is what the key-value store holds per member;
// shapePanel() turns a stored cluster and a watch into what the panel draws.

import { annotate, sourceOf } from '../watch/diff.js';

const day = (s) => (s ? String(s).slice(0, 10) : null);
// NCBI writes the serovar of a Salmonella isolate as "Salmonella Typhimurium" and other groups
// write their own; the genus is already shown beside it, so it is dropped from the serotype.
const serotypeOf = (m) => {
  const hit = /serotype=([^",]+)/.exec(m.computed_types || '');
  if (hit) return hit[1];
  return m.serovar ? String(m.serovar).replace(/^[A-Z][a-z]+\s+(?=[A-Z0-9])/, '') : null;
};

// Short keys keep the largest cluster (621 members) well under the store's 240 KiB per value.
export function compact(m) {
  return {
    r: m.Run || null, t: m.target_acc, a: m.asm_acc || null, b: m.biosample_acc || null,
    c: m.country || null, ad: day(m.target_creation_date), cd: m.collection_date || null,
    y: m.epi_type || null, s: sourceOf(m), z: m.sra_center || null, v: serotypeOf(m),
  };
}
export const expand = (c) => ({
  Run: c.r, target_acc: c.t, asm_acc: c.a, biosample_acc: c.b, country: c.c,
  target_creation_date: c.ad, collection_date: c.cd, epi_type: c.y, source: c.s, sra_center: c.z, serotype: c.v,
});


export function shapePanel(watch, cluster) {
  const annotated = annotate({ members: cluster.members.map(expand), newick: cluster.newick }, watch.indexRuns);
  const serotypes = {};
  for (const m of annotated) if (m.serotype) serotypes[m.serotype] = (serotypes[m.serotype] || 0) + 1;
  const serotype = Object.entries(serotypes).sort((x, y) => y[1] - x[1])[0]?.[0] || null;
  return {
    version: cluster.version, release: cluster.release, fetchedAt: cluster.fetchedAt,
    clustersPublished: cluster.clustersPublished, serotype, group: cluster.group,
    members: annotated.map((m) => ({
      run: m.run, target: m.target_acc, country: m.country, added: m.target_creation_date,
      collected: m.collection_date, type: m.epi_type, source: m.source, centre: m.sra_center,
      snps: m.nearestIndex ? m.nearestIndex.snps : null, nearest: m.nearestIndex ? m.nearestIndex.run : null, isIndex: m.isIndex,
    })),
  };
}
