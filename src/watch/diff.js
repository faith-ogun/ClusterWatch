// What changed in a watched cluster between two versions, measured against the
// investigation's own index isolates. NCBI clusters are single-linkage at 50 SNPs, so
// "the cluster grew" can mean little; growth is counted within `withinSnps` of an index isolate.

import { treeDistances } from '../ncbi/newick.js';

const runOf = (m) => m.Run || m.asm_acc || m.biosample_acc || m.target_acc;

export function sourceOf(m) {
  if (m.isolation_source) return m.isolation_source;
  if (m.epi_type) return m.epi_type;
  return null;
}

// cluster: the output of readClusterArchive. indexRuns: run accessions (ERR/SRR) of the index isolates.
export function annotate(cluster, indexRuns) {
  const t = cluster.newick ? treeDistances(cluster.newick) : null;
  const index = cluster.members.filter((m) => indexRuns.includes(runOf(m)));
  return cluster.members.map((m) => {
    let nearest = null;
    if (t) {
      for (const ix of index) {
        const d = t.dist(m.target_acc, ix.target_acc);
        if (d != null && (nearest == null || d < nearest.snps)) nearest = { run: runOf(ix), snps: d };
      }
    }
    return { ...m, run: runOf(m), nearestIndex: nearest, isIndex: indexRuns.includes(runOf(m)) };
  });
}

// prev may be null (first sighting). Both are annotated member lists.
export function diffVersions({ prev, next, withinSnps = 5 }) {
  const before = new Set((prev || []).map((m) => m.target_acc));
  const added = next.filter((m) => !before.has(m.target_acc));
  const countriesBefore = new Set((prev || []).map((m) => m.country).filter(Boolean));
  const nonClinicalBefore = (prev || []).some((m) => m.epi_type && m.epi_type !== 'clinical');

  const near = added.filter((m) => m.nearestIndex && m.nearestIndex.snps <= withinSnps);
  const newCountries = [...new Set(added.map((m) => m.country).filter((c) => c && !countriesBefore.has(c)))];
  const firstNonClinical = !nonClinicalBefore ? added.filter((m) => m.epi_type && m.epi_type !== 'clinical') : [];
  const closest = added.reduce((best, m) => (m.nearestIndex && !m.isIndex && (best == null || m.nearestIndex.snps < best.nearestIndex.snps) ? m : best), null);
  const missingMetadata = added.filter((m) => !m.collection_date || !sourceOf(m));

  const byCountry = {};
  for (const m of added) byCountry[m.country || 'not stated'] = (byCountry[m.country || 'not stated'] || 0) + 1;

  return {
    added: added.length,
    addedWithin: near.length,
    withinSnps,
    byCountry,
    newCountries,
    firstNonClinical: firstNonClinical.map((m) => ({ run: m.run, source: sourceOf(m), country: m.country })),
    closest: closest ? { run: closest.run, country: closest.country, snps: closest.nearestIndex.snps, index: closest.nearestIndex.run } : null,
    missingMetadata: missingMetadata.map((m) => ({ run: m.run, country: m.country, centre: m.sra_center, noDate: !m.collection_date, noSource: !sourceOf(m) })),
    isolates: added.map((m) => ({
      run: m.run, target: m.target_acc, added: m.target_creation_date, country: m.country, collected: m.collection_date || null,
      source: sourceOf(m), type: m.epi_type || null, centre: m.sra_center || null, snpsToIndex: m.nearestIndex ? m.nearestIndex.snps : null,
    })),
    total: next.length,
  };
}

// Country names that take "the" in running text, and their possessive.
const WITH_THE = new Set(['Netherlands', 'United Kingdom', 'USA', 'United States', 'Czech Republic', 'Philippines', 'United Arab Emirates', 'Dominican Republic', 'Gambia', 'Bahamas', 'Maldives']);
export const countryName = (c) => (WITH_THE.has(c) ? `the ${c}` : c);
const possessive = (c) => { const n = countryName(c); return n.endsWith('s') ? `${n}'` : `${n}'s`; };

// Turns a diff into the tasks Cluster Watch raises on the investigation. Each has a kind, a
// one-line summary and a suggested owner role; due dates are set by the caller's policy.
export function tasksFor(diff, { investigationClosed = false } = {}) {
  const tasks = [];
  if (diff.added === 0) return tasks;
  if (investigationClosed) {
    tasks.push({ kind: 'reopened', role: 'lead', summary: `Closed investigation's cluster gained ${diff.added} isolate${diff.added > 1 ? 's' : ''}: decide whether to reopen` });
  }
  for (const c of diff.newCountries) {
    const n = diff.byCountry[c];
    tasks.push({ kind: 'new-country', role: 'liaison', country: c, summary: `${n > 1 ? `First ${n} isolates` : 'First isolate'} from ${countryName(c)}: contact ${possessive(c)} national focal point` });
  }
  for (const f of diff.firstNonClinical) {
    tasks.push({ kind: 'first-non-clinical', role: 'food', summary: `First non-clinical isolate (${f.source || 'type not stated'}, ${f.country || 'country not stated'}): share with the food safety lead` });
  }
  if (diff.addedWithin > 0) {
    tasks.push({ kind: 'growth', role: 'epi', summary: `${diff.addedWithin} new isolate${diff.addedWithin > 1 ? 's' : ''} within ${diff.withinSnps} SNPs of an index isolate: review for the line list` });
  }
  const noDate = diff.missingMetadata.filter((m) => m.noDate);
  if (noDate.length) {
    const centres = [...new Set(noDate.map((m) => m.centre).filter(Boolean))];
    tasks.push({ kind: 'metadata', role: 'lab', summary: `${noDate.length} new record${noDate.length > 1 ? 's' : ''} without a collection date${centres.length ? ` (${centres.join(', ')})` : ''}: ask the submitting lab` });
  }
  return tasks;
}
